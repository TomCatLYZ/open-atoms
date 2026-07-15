# design.md — NewAPI provider + spec-kit-lite flow + ask-user

## R1: NewAPI/GPT provider

### Touch points

- `packages/shared/src/types.ts:30` — `ModelProvider = "anthropic" | "deepseek"` → add `"newapi"`.
- `apps/worker/src/config.ts` `resolveProviderEnv` — add a `newapi` branch, mirroring `deepseek`:
  ```ts
  if (provider === "newapi") {
    const apiKey = process.env.NEWAPI_API_KEY;
    if (!apiKey) throw new Error("NEWAPI_API_KEY is not set...");
    env.ANTHROPIC_BASE_URL = process.env.NEWAPI_BASE_URL?.trim() || "https://ai-hub.best";
    env.ANTHROPIC_AUTH_TOKEN = apiKey;
    return env;
  }
  ```
- `apps/worker/src/config.ts` `parseModelProvider` — accept `"newapi"`.
- `packages/queue/src/modelDefaults.ts` `resolveModelProvider` — accept `"newapi"` from `MODEL_PROVIDER`.
- New model-name default: since `DEFAULT_MODEL = "claude-sonnet-4-5"` is currently
  shared across anthropic/deepseek (both accept Anthropic-style ids), `newapi`
  needs its *own* default because ai-hub.best expects a real `gpt-*` id, not a
  `claude-*` alias. Add `NEWAPI_MODEL` env override (default `"gpt-5.4"`), read
  in the same place `MODEL_NAME` is read today — `resolveModelName()` needs a
  provider-aware branch (it currently doesn't take `provider` as an argument;
  smallest change is to add an optional `provider` param and branch the default
  only, keeping the `MODEL_NAME` env override as the universal escape hatch).
- `.env.example` — document `NEWAPI_BASE_URL` / `NEWAPI_API_KEY` / `NEWAPI_MODEL`,
  mirroring the existing `DEEPSEEK_API_KEY` docs block, plus a one-line note that
  this provider is experimental/unverified for multi-turn tool use (per
  `research/newapi-provider.md`).

### Verification

`pnpm --filter @atoms/worker smoke` (existing M3 smoke script: one real agent run
end-to-end) run with `MODEL_PROVIDER=newapi` in `.env` is the acceptance test —
reuses existing infra, no new test harness needed.

---

## R2: Spec-kit-lite self-classification flow

### Key correction vs. the PRD's initial framing

The PRD's ADR said budget should be "dynamically adjusted based on the
classification result." On closer look this overstates what's needed:
`Options.maxTurns`/the wall-clock abort are **ceilings**, not targets — a run
that finishes in 6 turns still takes 6 turns even if `maxTurns` is 80. Raising
the ceiling costs nothing for a trivial request; it only matters for the
genuinely complex ones that need the room. So the actual mechanism is simpler
than "dynamic": **raise the fixed ceiling once** (`DEFAULT_MAX_TURNS` 50 → 80,
`DEFAULT_RUN_TIMEOUT_MS` 10m → 20m in `apps/worker/src/config.ts`), and let the
agent's own self-classification affect only its *own behavior* (whether it
writes `SPEC.md`/`PLAN.md`/`TASKS.md` before touching code), not any
per-classification code path in the worker. This avoids inventing a
classification→budget plumbing mechanism that doesn't otherwise exist anywhere
in this codebase.

### `systemPrompt.ts` change

Add a new section, modeled on this repo's own `.claude/skills/trellis-brainstorm`
complexity table, near the top of `buildSystemPrompt`:

```
## Before writing any code
First, privately classify this request:
- Trivial/Simple (a small, well-understood change to existing code — copy tweak,
  style change, one obvious bug fix): skip straight to making the change.
- Moderate/Complex (a new feature, a new page/flow, anything with more than one
  reasonable design, or the project has no code yet): first write three files
  into the project root — SPEC.md (what/why, user-facing behavior, acceptance
  criteria — no implementation detail), PLAN.md (tech approach, file-level
  breakdown), TASKS.md (an ordered checklist) — then execute TASKS.md, checking
  items off as you go. Do not ask the user which tier this is; decide yourself
  from the request.
```

No new tool, no new run_event type, no new DB column — SPEC/PLAN/TASKS.md are
written via the existing `write_file` tool exactly like any other project file,
so they're captured by the existing end-of-run snapshot and show up in the
workbench Code tab automatically (`apps/web/src/lib/snapshot-files.ts` already
lists any file under the project dir).

### Verification

Manual: send "做一个待办事项应用" (should trigger Moderate/Complex → SPEC/PLAN/TASKS
appear in Code tab) vs. "把按钮颜色改成红色" on an existing project (should skip
straight to the edit, no SPEC/PLAN/TASKS churn). No new automated test framework
needed; this is a prompt-engineering change, not a code-path branch the worker
itself takes.

---

## R3: Ask-user support (Approach A)

### Data flow (new run vs. resumed run)

```
Run N (fresh):
  agent calls AskUserQuestion
    → onUserDialog fires (dialogKind + payload with questions/options)
    → persist run_events{type:"ask_user_question", payload}
    → agent_runs.status = "waiting_for_input", sdk_session_id = <from init>
    → onUserDialog returns nothing meaningful yet (see "abandoning" below) —
      the run ends here; BullMQ job resolves normally (not failed/retried)

  [ time passes; user reads the question in the workbench, picks options ]

  User submits answer via new API route
    → new agent_runs row? NO — same row, just enqueue a *resume* job
      referencing the same run's sdk_session_id + the answer payload
    → BullMQ job N' processes: query({ options: { resume: sdk_session_id, ... } })
    → on this session's `initialize`, the CLI reports the AskUserQuestion dialog
      is still in `pending_user_dialog_requests`
    → onUserDialog (same callback, now holding the stored answer in closure/args)
      immediately answers it with {behavior:"completed", result: <answer>}
    → agent continues the *same* conversation from where it left off
    → run proceeds to done/failed/another ask_user_question, normally
```

### Why not a new `agent_runs` row per resume

A resume is a continuation of the *same* run, not a new one — reusing the row
keeps `run_events.seq` a single ordered timeline for the whole task instead of
splitting it across rows the UI would need to stitch back together. `agent_runs`
gets a new nullable `sdk_session_id text` column instead.

### Schema changes (drizzle migration)

- `agent_run_status` enum: add `"waiting_for_input"`.
- `run_event_type` enum: add `"ask_user_question"` (the question payload) and
  `"ask_user_answer"` (what the user actually submitted, recorded when the
  resume job starts — keeps a full audit trail in `run_events` symmetric with
  how `tool_use`/`tool_result` already pair up).
- `agent_runs.sdk_session_id text` (nullable) — the SDK's resumable session id,
  set the first time it's known (on `init`, every run, not just ask-user ones —
  cheap to always capture, useful for future debugging/resume-adjacent features).

### `agent.ts` changes

- `persistSession: false` → **must become `true`** for resume to work at all —
  the SDK docs are explicit: `persistSession:false` means "cannot be resumed
  later." This reverses the existing comment's stated rationale ("don't persist
  a local CLI session transcript the worker process wouldn't reliably have
  access to across restarts"). **Known limitation to record, not silently
  paper over**: this only works safely because this product currently runs a
  single worker process/instance (`concurrency: 1`, no horizontal scaling) —
  the transcript lives in `~/.claude/projects/` (or `CLAUDE_CONFIG_DIR` if set)
  on that one host. Recommend setting `CLAUDE_CONFIG_DIR` to a fixed path under
  a persistent volume so the transcript survives a worker process restart
  (`tsx watch` picks up code changes and restarts locally; same host, same
  disk, so this is fine for local dev). Multi-instance/production HA (where the
  resume job might land on a *different* worker host than the one that ran the
  original session) is explicitly **out of scope** — noted in prd.md.
- `tools: []` → `tools: ["AskUserQuestion"]` — additive to the existing custom
  MCP server, NOT the full `{type:'preset', preset:'claude_code'}` set (Bash/
  Read/Write/Edit stay off; only this one built-in tool turns on).
- Add `onUserDialog` + `supportedDialogKinds`. The exact `dialogKind` string for
  AskUserQuestion isn't spelled out in the type defs (only the payload/result
  shapes are) — **first implementation step is to run once with logging on
  every `request_user_dialog` frame to capture the real `dialogKind` value**,
  rather than guessing a string.
- Add `onExposePort`-style plumbing but for dialogs: `runAgentQuery` needs a new
  `onAskUserQuestion` callback param (mirrors the existing `onExposePort`
  pattern in `tools.ts`) so `processRun.ts` can persist the run_event + flip run
  status without `agent.ts` reaching into DB/Redis directly (keeps the existing
  separation of concerns: `agent.ts` drives the SDK, `processRun.ts` owns
  persistence).
- `resume` option: only set when `processRun.ts` is handling a resume job (new
  optional param threaded through `runAgentQuery`'s options).

### `processRun.ts` changes

- New entry path: `processAgentRun(runId, publisher, opts?: { resumeAnswer?:
  {toolUseId, answer} })` (or a sibling function `resumeAgentRun`) — needs the
  stored `sdk_session_id` from the `agent_runs` row when resuming.
- When `onAskUserQuestion` fires during a *fresh* run: persist
  `ask_user_question` run_event, set status `waiting_for_input`, **and return
  early from `processAgentRun`** without marking the run `done`/`failed` — this
  is a third, non-terminal-but-not-actively-running outcome the existing
  `updateRun` state machine doesn't have today, needs a small refactor of the
  function's control flow (currently a single try/catch that always ends in
  done/failed).
- `AGENT_RUN_TIMEOUT_MS`'s `abortController`-driven timeout must not start
  ticking during `waiting_for_input` — since the run process has *already
  exited* by the time the user answers (not blocked in-memory), this falls out
  naturally: the timeout was scoped to the original `query()` call's lifetime,
  which already ended. The resumed run gets its own fresh timeout budget.

### New API route

`POST /api/projects/[slug]/runs/[runId]/answer` (mirrors the existing
`/api/projects/[slug]/deployments` pattern): validates the run belongs to the
caller's project and is `status: "waiting_for_input"`, validates the answer
shape against the persisted question's `options`, then enqueues the resume job
(new `createAndEnqueueAgentRun`-sibling in `packages/queue`, e.g.
`enqueueAgentRunResume(runId, answer)`).

### Workbench UI

- `use-message-run-steps.ts` (already renders the `run_events` timeline, per the
  step-timeline work from `690948d`/`cd4a693` in git history) needs a new case
  for `ask_user_question` events: render the question/options as clickable
  chips (reusing the `AskUserQuestionInput` shape's `header`/`options[].label`/
  `description`/`preview` fields directly — no new design needed, mirror what
  this very tool renders).
- Selecting an option POSTs to the new answer route; on success, poll (existing
  pattern, see `use-deployment.ts`) until the resumed run's next event arrives.

### Verification

Manual: craft a request that plausibly makes the agent want to ask something
ambiguous ("加个用户系统" without specifying auth method), confirm: `run_events`
gets an `ask_user_question` row, `agent_runs.status` flips to
`waiting_for_input`, workbench renders clickable options, submitting resumes
the *same* session (verify via `run_events.seq` continuing unbroken, not
restarting from 1), and the agent's next turns reference the answer correctly
(e.g. actually implements the chosen auth method, doesn't re-ask).

## Rollout / Rollback

- All three changes are additive (new enum values, new column, new env vars,
  new route) — no existing behavior for `anthropic`/`deepseek` providers or
  existing run flow changes if `MODEL_PROVIDER` stays as-is and the agent never
  calls `AskUserQuestion`.
- Rollback: each of R1/R2/R3 can be reverted independently (they touch disjoint
  files except `agent.ts`/`config.ts`, where the diffs are additive branches).
- Risk concentration: `persistSession: true` is the one change that alters
  existing-path behavior (every run now writes a local transcript, not just
  ask-user ones) — worth a quick disk-usage sanity check after rollout given
  this runs unconditionally for every run, not just ones that end up asking a
  question.
