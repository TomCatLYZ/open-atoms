# Claude Agent SDK integration (`apps/worker`)

## Convention: adding a new model provider

**What**: `resolveProviderEnv(provider)` in `apps/worker/src/config.ts` is the
single place that maps a `ModelProvider` (`packages/shared/src/types.ts`) to the
env vars fed into the Claude Agent SDK subprocess. Every provider follows the
same shape: require its API key env var, set `ANTHROPIC_BASE_URL` to the
provider's Anthropic-Messages-API-compatible endpoint, set
`ANTHROPIC_AUTH_TOKEN` (never `ANTHROPIC_API_KEY` for a non-Anthropic provider —
`ANTHROPIC_API_KEY` trips the CLI's official-Anthropic-key format validation).
`packages/queue/src/modelDefaults.ts` mirrors the same provider literal for
default-model resolution (`resolveModelName(provider)`), since a translating
gateway (e.g. a NewAPI-style relay) may need a real vendor model id
(`gpt-5.4`) rather than a `claude-*` alias.

**Why**: This is only viable at all because the target endpoint speaks the
Anthropic Messages API wire format (`/v1/messages`, `tool_use`/`tool_result`
content blocks, `stop_reason`) — not because the underlying model is
Claude-branded. Verified concretely for one such gateway (ai-hub.best, a
NewAPI/one-api-style relay): its `/v1/messages` route transparently translates
to/from an OpenAI-backed model server-side, including tool-calling — confirmed
with a real multi-tool-call agent run (`MODEL_PROVIDER=newapi`), not just a
single-turn probe. **Per-gateway verification is required before trusting this
pattern for a new provider** — a different gateway might only proxy genuine
Claude channels 1:1 under the same route and reject other model ids outright
(also observed: the same token/gateway combination had zero available Claude
channels while working fine for its own `gpt-*` models — "speaks the protocol"
and "has a channel for the model you asked for" are independent facts).

**Known unverified risk for any such translating-gateway provider**: prompt
caching (`cache_control` breakpoints), parallel tool calls, and multi-turn
tool_result fidelity over a long (tens-of-turns) real agent run — a single
verified run is evidence the mechanism *can* work, not a stability guarantee.
Treat any such provider as experimental until it's been the default for a
meaningful stretch of real usage.

## Scenario: `AskUserQuestion` pause/resume (R3, 2026-07-15)

### 1. Scope / Trigger

Infra integration + cross-layer contract (DB schema, queue, API route, worker SDK
options). Any future feature that needs the agent to pause mid-run and wait for
a real human answer must follow this contract, not re-derive it — the SDK's
documented `onUserDialog`/`request_user_dialog` mechanism does **not** work for
this, despite looking like the obvious fit from the type definitions alone.

### 2. Signatures

```ts
// apps/worker/src/agent.ts
function runAgentQuery(options: {
  // ...existing fields...
  resume?: string;
  onSessionInit?: (sessionId: string) => Promise<void> | void;
  onAskUserQuestion?: (event: AskUserQuestionEvent) => Promise<void> | void;
}): Promise<RunAgentQueryResult & { pausedForUserInput?: AskUserQuestionEvent }>;

// apps/worker/src/processRun.ts
function processAgentRun(runId: string, publisher: IORedis, resumeAnswer?: AskUserAnswerPayload): Promise<void>;

// packages/queue/src/resumeEnqueue.ts
function enqueueAgentRunResume(runId: string, answer: AskUserAnswerPayload): Promise<{success: boolean; error?: string}>;

// apps/web/src/app/api/projects/[slug]/runs/[runId]/answer/route.ts
POST /api/projects/{slug}/runs/{runId}/answer  { answers: Record<string, string> } -> 202 | 400 | 404 | 409
```

### 3. Contracts

- `agent_run_status` enum includes `"waiting_for_input"` (between `"running"`
  and `"done"` conceptually, though not a linear state machine — a run can
  cycle `running -> waiting_for_input -> running -> ... -> done/failed`,
  possibly through more than one `AskUserQuestion` in the same conversation).
- `run_event_type` includes `"ask_user_question"` (payload:
  `AskUserQuestionPayload = { toolUseId: string, questions: AskUserQuestion[] }`)
  and `"ask_user_answer"` (payload: `AskUserAnswerPayload = { toolUseId: string,
  answers: Record<string /* question text */, string /* chosen label(s), comma-joined for multiSelect */> }`).
- `agent_runs.sdk_session_id` (nullable text): the SDK's resumable session id,
  captured on **every** run (not just ones that pause) via `onSessionInit` —
  cheap to always record, and required before a run can later be resumed.
- A resume **reuses the same `agent_runs` row** — never insert a new row for a
  resume. `run_events.seq` is one unbroken sequence across the pause (enforced
  by `createRunEventRecorder` looking up the row's current max `seq` instead of
  always starting at 0).

### 4. Validation & Error Matrix

| Condition | Behavior |
|---|---|
| Answer submitted for a question that was never asked (wrong question text) | 400, rejected by `validateAskUserAnswer` |
| Answer submitted with an option label that wasn't offered | 400, rejected by `validateAskUserAnswer` (checked per-label for `multiSelect`) |
| Two concurrent answer submissions for the same run (double-click / two tabs) | Exactly one succeeds; the other gets 409 from the atomic `UPDATE ... WHERE status = 'waiting_for_input'` claim in `enqueueAgentRunResume` — see the "Don't" pattern below for the race this replaced |
| Resume job processed against a run that already reached `done`/`failed`/`cancelled` | `processAgentRun` throws (stale/duplicate job) — the *enqueue*-side atomic claim is the real guard; this is a backstop |
| `run.sdkSessionId` missing when a resume is attempted | Would fail at the SDK layer (`resume: undefined` behaves as a fresh session) — in practice can't happen since `onSessionInit` fires on every run before any `AskUserQuestion` call is possible |

### 5. Good/Base/Bad Cases

- **Good**: `agent.ts`'s `canUseTool` denies `AskUserQuestion` and calls
  `abortController.abort()` immediately after persisting the question via
  `onAskUserQuestion` — the abort is synchronous with the deny, so the SDK
  subprocess doesn't sit idle waiting for an answer that will never come on
  this call.
- **Base**: a plain "small tweak" run that never calls `AskUserQuestion` is
  completely unaffected — `canUseTool`'s fast path (`toolName !== "AskUserQuestion"`)
  just allows every other tool call exactly as `bypassPermissions` used to.
- **Bad** (the mechanism design.md originally assumed, verified NOT to work):
  wiring `Options.onUserDialog` + `Options.supportedDialogKinds` and expecting
  it to fire for `AskUserQuestion`. It doesn't — see the Wrong/Correct pair
  below.

### 6. Tests Required

- `apps/web/src/lib/ask-user-answers.test.ts` — unit coverage for
  `validateAskUserAnswer`'s option-tampering rejection (this is the one
  security-relevant piece of this feature; don't skip testing it just because
  `apps/worker`/`packages/queue` have no test infra — `apps/web` already has
  vitest).
- No unit test harness exists for `apps/worker`/`packages/queue` today — this
  feature's core pause/resume mechanics are covered only by manual end-to-end
  verification (see Debugging Lessons below for the exact scripted approach).
  If `apps/worker` ever gains a test harness, the priority coverage gap is the
  `agent_run_status` state machine (`running -> waiting_for_input -> running -> done`)
  and the atomic resume claim's concurrency behavior.

### 7. Wrong vs Correct

**Wrong**
```ts
// Assuming the SDK's documented dialog-request protocol answers AskUserQuestion
const queryOptions: Options = {
  tools: ["AskUserQuestion"],
  onUserDialog: async (request) => {
    // This callback is NEVER INVOKED for AskUserQuestion through the plain
    // query() API, regardless of supportedDialogKinds. Verified empirically
    // (real live model call) after confirming via static analysis of the
    // bundled CLI that the tool's dialog kind is the string
    // "permission_ask_user_question" — the string exists, but request_user_dialog
    // is never actually sent for it here. It appears reserved for a different
    // internal consumer (adjacent strings suggest a remote/mobile bridge
    // session), not this SDK's local `query()` caller.
    return { behavior: "completed", result: { ... } };
  },
  supportedDialogKinds: ["permission_ask_user_question"],
};
```

**Correct**
```ts
// AskUserQuestion goes through the ordinary canUseTool control-request path,
// like any other tool call -- there is no separate "pending dialog" state to
// answer later through a different channel.
const canUseTool: CanUseTool = async (toolName, input, callOptions) => {
  if (toolName !== "AskUserQuestion") {
    return { behavior: "allow", updatedInput: input };
  }
  // No synchronous answer is ever available (the real human is on this
  // product's own UI, not attached to this worker process) -- persist the
  // question and abort. The *resume* half of the flow supplies the answer as
  // a brand-new prompt string on a later `query({ options: { resume: sessionId } })`
  // call, NOT by answering this same tool_use.
  await onAskUserQuestion?.({ toolUseId: callOptions.toolUseID ?? "", questions, sessionId });
  abortController.abort();
  return { behavior: "deny", message: "Paused: waiting for the user to answer via the product UI." };
};
```
Also required alongside this: `permissionMode: "bypassPermissions"` (this
worker's previous setting) must be removed — it **silently strips
`AskUserQuestion` from the model's tool list entirely** (a headless
"no human, no dialog possible" mode removes the tool rather than
auto-answering it), so `AskUserQuestion` would never even be callable with
`bypassPermissions` still set.

---

## Design Decision: `persistSession: true` (reverses a prior decision)

**Context**: Resuming a session (`Options.resume`) requires the SDK/CLI to have
a written transcript to resume from. `persistSession: false` was the original
choice (M3/M4) specifically to avoid the worker depending on local disk state
across restarts — `messages` (Postgres) + the sandbox snapshot (object storage)
were meant to be the sole sources of truth.

**Decision**: Flipped to `persistSession: true`, with `CLAUDE_CONFIG_DIR` set to
a fixed path (`apps/worker/.claude-sessions/`, gitignored) so the transcript
location is deterministic rather than falling back to `~/.claude/projects/`.

**Consequences**: This only works because the worker runs as a single
process/instance today (`concurrency: 1`, see `runWorker.ts`) — a resume job
must land on the *same host* that ran the original session's `query()` call.
A future horizontally-scaled worker deployment would need a shared/replicated
session store instead (out of scope for this feature; would need its own
design work if/when the worker scales beyond one instance). `tsx watch`'s
restart-on-change during local dev is fine since it's still the same host/disk.

---

## Debugging Lessons

- **Symptom**: Design doc assumed a documented SDK mechanism (`onUserDialog`)
  would answer a built-in tool call; it silently never fired in a real test.
- **Root cause**: `request_user_dialog`/`onUserDialog` is real, but scoped to a
  different consumer (evidence: adjacent internal strings like
  `tengu_repl_bridge_dialog_kinds_declared` found via static analysis of the
  bundled CLI point at a remote/mobile-bridge session type, not a plain local
  `query()` caller). The SDK's public type definitions don't state this
  limitation anywhere — it's only discoverable by actually running a live test
  against the real tool call and observing that the callback never fires.
- **Fix**: Route `AskUserQuestion` through `canUseTool` instead (see Wrong vs
  Correct above).
- **Verification**: Do not trust type definitions or doc comments alone for
  which control-request channel answers a given built-in tool — write a
  minimal throwaway script that actually provokes the tool call against a live
  model and observe which callback fires. (This is what the discovery spike for
  this feature did; keep doing this for any future built-in-tool integration.)
- **How this was verified end-to-end** (repeatable recipe for future
  regressions): a scratch script under `apps/worker/scripts/` (deleted after
  use) that (1) inserts a project + a message instructing the agent to call
  `AskUserQuestion` with a specific, checkable question, (2) waits for
  `agent_runs.status === "waiting_for_input"`, (3) reads the persisted
  `ask_user_question` run_event and picks an option, (4) calls
  `validateAskUserAnswer` + `enqueueAgentRunResume` directly (bypassing HTTP),
  (5) waits for a terminal status, and (6) asserts `run_events.seq` is
  unbroken across the pause and that the agent's resulting file output
  actually reflects the chosen answer (not just "the run finished"). Also
  re-run this with two concurrent `enqueueAgentRunResume` calls
  (`Promise.all`) to confirm exactly one succeeds — this is the regression
  test for the atomic-claim race fix below.

## Design Decision: atomic claim for resume (race fix)

**Context**: A naive "check status, then enqueue" producer for the resume job
has a TOCTOU gap — `agent_runs.status` only actually flips once a worker picks
up the job, which happens well after the producer's own read. Two concurrent
submissions (double-click, two open tabs) could both read `"waiting_for_input"`
and both enqueue a resume job for the same run.

**Decision**: `enqueueAgentRunResume` claims the run with a single atomic
statement — `UPDATE agent_runs SET status = 'running' WHERE id = $1 AND status
= 'waiting_for_input' RETURNING id` — before enqueuing anything. Only one
concurrent caller's `UPDATE` can match; the other gets zero rows back and
fails cleanly with no job ever queued.

**Consequences**: `processAgentRun`'s own resume-path guard can no longer
check for `status === "waiting_for_input"` on entry (the enqueue-side claim
already flipped it to `"running"` before the job exists) — it instead only
rejects when the run has reached a genuinely terminal status
(`done`/`failed`/`cancelled`), which is the actually-meaningful staleness
signal now that the enqueue side owns the atomic claim.
