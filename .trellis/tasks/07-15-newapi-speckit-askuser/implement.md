# implement.md — NewAPI provider + spec-kit-lite flow + ask-user

## Implementation Checklist

### Phase 1 — R1: NewAPI provider (do first: quick, independent, unlocks local testing)

- [ ] `packages/shared/src/types.ts`: add `"newapi"` to `ModelProvider`.
- [ ] `apps/worker/src/config.ts`: `parseModelProvider` accepts `"newapi"`;
      `resolveProviderEnv` gets a `newapi` branch (`NEWAPI_BASE_URL` default
      `https://ai-hub.best`, `NEWAPI_API_KEY` required, same clear-other-providers
      pattern as `deepseek`).
- [ ] `packages/queue/src/modelDefaults.ts`: `resolveModelProvider` accepts
      `"newapi"`; `resolveModelName`/default model gets a provider-aware branch
      so `newapi` defaults to `NEWAPI_MODEL` (default `"gpt-5.4"`) instead of
      the `claude-sonnet-4-5` alias the other two providers share.
- [ ] `.env.example`: document the three new env vars + experimental-provider note.
- [ ] Review gate: run `pnpm --filter @atoms/worker smoke` with
      `MODEL_PROVIDER=newapi` set locally — a real end-to-end agent run, not
      just a protocol probe. Confirm project files actually get written and
      the preview comes up.

### Phase 2 — R3: Ask-user support (Approach A)

Ordered so each step is independently testable before the next depends on it.

- [ ] Drizzle migration: `agent_run_status` += `"waiting_for_input"`;
      `run_event_type` += `"ask_user_question"`, `"ask_user_answer"`;
      `agent_runs.sdk_session_id text` (nullable).
- [ ] `agent.ts`: flip `persistSession: false` → `true`; set a fixed
      `CLAUDE_CONFIG_DIR` under a persistent local path (document the
      single-worker-instance assumption inline, per design.md).
- [ ] `agent.ts`: enable `tools: ["AskUserQuestion"]` (additive to the existing
      MCP server, not the full built-in preset).
- [ ] Spike/discovery step: run once with verbose logging on every SDK stream
      message to capture the actual `dialogKind` string `request_user_dialog`
      uses for AskUserQuestion — do not guess it ahead of time.
- [ ] `agent.ts`: wire `onUserDialog` + `supportedDialogKinds` (the discovered
      kind); add `onAskUserQuestion` callback param to `runAgentQuery`, mirroring
      the existing `onExposePort` pattern.
- [ ] `runAgentQuery`: thread an optional `resume: sessionId` + a pre-supplied
      answer (for the resumed-run path) into `Options`.
- [ ] `processRun.ts`: on `onAskUserQuestion` (fresh run) — persist
      `ask_user_question` run_event, set `agent_runs.status =
      "waiting_for_input"` + `sdk_session_id`, return early (new non-terminal
      exit path; existing done/failed control flow needs a small refactor to
      allow a third outcome).
- [ ] `packages/queue`: new `enqueueAgentRunResume(runId, answer)` — validates
      current status is `waiting_for_input`, enqueues a resume job (same
      `agent_runs` row, no new row).
- [ ] `processRun.ts`: resume entry path — loads `sdk_session_id`, passes
      `resume` + the answer into `runAgentQuery`, `onUserDialog` on this run
      answers the still-pending dialog from `pending_user_dialog_requests`
      immediately, persists `ask_user_answer` run_event, sets status back to
      `running`.
- [ ] New API route `POST /api/projects/[slug]/runs/[runId]/answer`: auth +
      ownership check (mirror `deployments/route.ts`), validates run is
      `waiting_for_input` and the answer matches the persisted question's
      option set, calls `enqueueAgentRunResume`.
- [ ] Workbench: `use-message-run-steps.ts` renders `ask_user_question` events
      as clickable option chips (reuse `AskUserQuestionInput`'s
      header/options/description/preview fields); selecting an option POSTs to
      the new route and polls for the resumed run's next events (mirror
      `use-deployment.ts`'s polling pattern).
- [ ] Review gate: manual end-to-end run that provokes an ask-user question,
      confirm `run_events.seq` continues unbroken across the resume (proof
      it's the same session, not a restart), confirm the agent's post-answer
      behavior actually reflects the chosen option.

### Phase 3 — R2: Spec-kit-lite self-classification flow

- [ ] `apps/worker/src/systemPrompt.ts`: add the classification + SPEC/PLAN/
      TASKS instruction block (see design.md for exact wording basis).
- [ ] `apps/worker/src/config.ts`: raise `DEFAULT_MAX_TURNS` 50 → 80,
      `DEFAULT_RUN_TIMEOUT_MS` 10m → 20m (env overrides already exist, just
      changing the defaults).
- [ ] Manual verification: a "create a new todo app" style request produces
      `SPEC.md`/`PLAN.md`/`TASKS.md` in the Code tab; a "change the button
      color" style request on an existing project does not, and completes at
      roughly the same speed as before this change.
- [ ] Update `.trellis/spec/sandbox` or `apps/worker`-relevant spec doc with
      this convention if it's non-obvious enough to bite a future session (per
      this repo's own `trellis-update-spec` convention already used for
      `sandboxLifecycle.ts`/`e2b-operations.md`).

## Validation

- `pnpm lint`, `pnpm typecheck` (root scripts, run across all workspaces).
- `pnpm --filter @atoms/worker smoke` — existing M3 smoke test, re-run after
  Phase 1 (with `MODEL_PROVIDER=newapi`) and again after Phase 2/3 (default
  provider) to confirm no regression.
- New unit tests: `resolveProviderEnv`'s `newapi` branch (credential clearing
  behavior, matching existing `deepseek` test coverage if any exists);
  `agent_run_status`/`run_event_type` enum migration applies cleanly to a dev
  DB.
- Manual browser verification (workbench) for both R2 and R3 per their review
  gates above — these are UX/agent-behavior changes that automated tests can't
  fully cover.

## Review Gates

1. After Phase 1: confirm real agent run works end-to-end on `newapi` before
   touching anything else (cheapest, most isolated change — if this doesn't
   pan out, R2/R3 still stand on their own with the existing providers).
2. After Phase 2: confirm the full ask/resume round trip before adding Phase 3
   on top (Phase 3's classification prompt could itself trigger more
   ask-user questions during Moderate/Complex flows, so R3 should be solid
   first).
3. Before `task.py start` → implementation: user has reviewed prd.md/design.md/
   this file and confirmed the phase ordering and the `persistSession: true` /
   raised-budget trade-offs are acceptable.
