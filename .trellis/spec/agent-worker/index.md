# Agent Worker (Claude Agent SDK) Guidelines Index

> **Scope**: `apps/worker` in the `atoms` MVP project (`.trellis/tasks/07-14-ai-app-builder-mvp/`). Not part of the generic Cloudflare Workers template the rest of `.trellis/spec/` was seeded from — see [backend/index.md](../backend/index.md) for that stack-mismatch note, and [sandbox/index.md](../sandbox/index.md) for the related-but-distinct `packages/sandbox` scope (this directory is about the Claude Agent SDK session itself: `apps/worker/src/{agent,processRun,config,systemPrompt}.ts`, not the E2B sandbox it drives).

## Documentation Files

| File | Description | When to Read |
|---|---|---|
| [claude-agent-sdk.md](./claude-agent-sdk.md) | Model-provider swap convention, `AskUserQuestion` pause/resume mechanism (and why the SDK's documented `onUserDialog` doesn't work for it), `persistSession`/resume trade-offs | Any change touching `apps/worker/src/{agent,processRun,config}.ts`, adding a new model provider, or building on the ask-user pause/resume flow |

## Core Rules Summary

| Rule | Reference |
|---|---|
| A new model provider only needs `resolveProviderEnv`/`resolveModelName` branches if its endpoint speaks the Anthropic Messages API protocol — verify this per-gateway, not just per-vendor | [claude-agent-sdk.md § Convention: adding a new model provider](./claude-agent-sdk.md#convention-adding-a-new-model-provider) |
| `AskUserQuestion` is answered via `canUseTool` (deny + abort + resume-with-new-prompt), NOT `Options.onUserDialog`/`request_user_dialog` — the latter never fires for it despite looking like the documented mechanism | [claude-agent-sdk.md § Wrong vs Correct](./claude-agent-sdk.md#7-wrong-vs-correct) |
| `permissionMode: "bypassPermissions"` silently removes `AskUserQuestion` from the tool list entirely — don't combine it with wanting that tool available | [claude-agent-sdk.md](./claude-agent-sdk.md) |
| A resume reuses the same `agent_runs` row; never insert a new row per resume | [claude-agent-sdk.md § Contracts](./claude-agent-sdk.md#3-contracts) |
| Claiming a `waiting_for_input` run for resume must be one atomic `UPDATE ... WHERE status = ... RETURNING`, not a check-then-enqueue | [claude-agent-sdk.md § Design Decision: atomic claim for resume](./claude-agent-sdk.md#design-decision-atomic-claim-for-resume-race-fix) |
