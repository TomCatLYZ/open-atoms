# Ask-user support — Claude Agent SDK capability research

## Current state (confirmed earlier this session)

- `apps/worker/src/tools.ts` registers exactly 5 custom MCP tools
  (`read_file`/`write_file`/`list_directory`/`run_command`/`expose_port`) and
  `agent.ts` passes `Options.tools: []`, disabling **every** SDK built-in tool.
- `messages.content` (`packages/db/src/schema.ts`) is a plain `text` column — no
  structured "question/options" shape.
- `systemPrompt.ts` has zero instructions about asking the user anything; the
  agent is told to just make the change and self-repair.
- So today, "asking the user" can only happen as plain prose in the assistant's
  final chat reply, and only resumes on the user's *next* independent chat
  message/run.

## The SDK already ships a built-in `AskUserQuestion` tool

Inspected the installed `@anthropic-ai/claude-agent-sdk@0.3.209` type defs
(`sdk-tools.d.ts`, `sdk.d.ts`) directly rather than assuming from memory:

- `AskUserQuestionInput`/`AskUserQuestionOutput`: 1-4 questions, each with a
  `header` (chip label), 2-4 `options` (`label`/`description`/optional `preview`).
  This is the *exact same shape* as the `AskUserQuestion` tool available in this
  Claude Code session.
- `Options.toolConfig.askUserQuestion.previewFormat: 'markdown' | 'html'` — `'html'`
  exists specifically for "web-based SDK consumers" (i.e. exactly this product).
- `Options.askUserQuestionTimeout: '60s'|'5m'|'10m'|'never'` (session-level,
  default `'never'`) — auto-continues with whatever's selected so far if the user
  doesn't answer in time.

## How a non-interactive host is expected to answer it

The tool call surfaces to the SDK consumer as a `request_user_dialog` **control
request** (`UserDialogRequest { dialogKind, payload, toolUseID? }`), handled via a
new `Options.onUserDialog` callback (`OnUserDialog`) that must be paired with
`Options.supportedDialogKinds` (the CLI fails closed — a dialog kind not declared
there is never emitted at all). The callback returns a `UserDialogResult`:
`{behavior:'completed', result} | {behavior:'cancelled'}`.

Critically, the SDK is explicitly designed to support **not answering
immediately**: `ControlResponse`/`ControlErrorResponse` carry
`pending_user_dialog_requests` on the `initialize` response, described as letting
"a client joining an already-initialized session ... re-arm in-flight dialogs."
Combined with the documented resumable session id (`resume: sessionId` in
`Options`), this is a first-class "ask, disconnect, come back later, resume and
answer" flow — not something we'd be hacking around.

## Why "block the callback until the human answers" (naive approach) doesn't work here

`apps/worker/src/runWorker.ts` runs the agent-run BullMQ queue at
**`concurrency: 1`** — one run, for any project, at a time, globally. If
`onUserDialog` just `await`s a DB-polling promise until the user answers (which
could be minutes to indefinitely, given default `askUserQuestionTimeout: 'never'`),
every other user's run — any project — queues behind it. That's a hard blocker,
not a nice-to-have concern, given the current worker architecture.

## Feasible architecture (given the above)

1. Enable *only* `AskUserQuestion` from the built-in set (`Options.tools:
   ['AskUserQuestion']` alongside the existing custom MCP server — the `tools`
   field's `string[]` form does not require the full `preset: 'claude_code'` set,
   so `Bash`/`Read`/`Write`/etc. stay off).
2. `onUserDialog` fires → persist the question/options as a new `run_events` type
   (e.g. `ask_user_question`) and flip `agent_runs.status` to a new terminal-ish
   state (e.g. `waiting_for_input`) instead of blocking — then let the run end
   (abandon the in-flight control request; no answer sent back).
3. Persist the SDK's resumable `session_id` onto `agent_runs` (new column) at run
   start, so it's available later.
4. New API route for the user to submit an answer, which enqueues a *new*
   agent-run job carrying `resume: <sessionId>` instead of a fresh session.
5. That resumed run's `onUserDialog`, on `initialize`, sees the dialog in
   `pending_user_dialog_requests` and immediately answers it with the stored
   response — the agent continues the *same* conversation (full prior context,
   files, reasoning intact), not a cold restart.
6. `AGENT_RUN_TIMEOUT_MS`'s wall clock should not include time spent
   `waiting_for_input` — that's human think time, not compute.

This is real, multi-part infra (DB migration for the new status + column + event
type, a new API route, resume plumbing, a workbench UI to render/answer the
question) — not a one-line change. See PRD Open Questions for the scope call this
implies.

## Cheaper alternative (status quo, formalized)

Skip the SDK tool entirely; just instruct `systemPrompt.ts` to end its turn with a
clear question in the final chat reply when genuinely blocked, instead of guessing.
Zero schema/infra changes — this already works mechanically today, it's just never
instructed to happen. Loses: no structured options UI, no true mid-task pause (the
next user reply starts an independent run, though it does still get full prior
chat history fed in as context per `processRun.ts`'s existing `priorMessages`
lookup — not a total memory wipe, just no continuation of the *same* SDK session).
