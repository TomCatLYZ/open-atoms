# NewAPI (ai-hub.best) provider integration — research

## Existing provider pattern (already in repo)

`apps/worker/src/config.ts` `resolveProviderEnv(provider)` is the single place that
maps a `ModelProvider` (`"anthropic" | "deepseek"`, `packages/shared`) to the env
vars fed into the Claude Agent SDK's subprocess:

```ts
env.ANTHROPIC_BASE_URL = "https://api.deepseek.com/anthropic";
env.ANTHROPIC_AUTH_TOKEN = apiKey; // NOT ANTHROPIC_API_KEY -- avoids the CLI's
                                    // official-key format validation
```

Adding a third provider is a small, well-defined change: new `ModelProvider` literal,
new branch in `resolveProviderEnv`, new default model in
`packages/queue/src/modelDefaults.ts`.

## Live test against the user's NewAPI instance (2026-07-15)

Endpoint: `https://ai-hub.best`, token supplied by user (already flagged to them as
compromised/to-rotate since it was pasted in plaintext chat).

- `GET /v1/models` (OpenAI-style): token's group ("openai-plus") only has OpenAI
  channels — `gpt-5.2` / `gpt-5.4` / `gpt-5.4-mini` / `gpt-5.6` / etc. **No Claude
  models available under this token's group.**
- `POST /v1/messages` (Anthropic Messages API — what the Claude Agent SDK actually
  speaks) with a `claude-*` model name: `503 model_not_found`, `"该分组下模型无可用渠道"`.
  Confirms: protocol route exists, but no Claude channel is routed for this token.
- `POST /v1/messages` with `model: "gpt-5.4"`: **200, valid Anthropic-shaped
  response** (`type: message`, `content: [{type:"text",...}]`, `stop_reason:
  "end_turn"`). `usage.billing_usage` shows `"source":"oai_chat","semantic":"openai"`
  — confirms the gateway is translating Anthropic-protocol requests into an OpenAI
  chat-completions call server-side and translating the response back.
- Same test **with a `tools` definition**: model correctly returned a proper
  `tool_use` content block (`{"type":"tool_use","name":"get_weather","input":{...}}`)
  with `stop_reason: "tool_use"` — i.e. tool-calling round-trips correctly through
  the translation layer, at least for a single turn.
- `gpt-5.2` failed with a *different* error: `"The 'gpt-5.2' model is not supported
  when using Codex with a ChatGPT account"` — gateway-internal channel-routing
  quirk, not a protocol issue. Confirms per-model verification is needed; results
  don't generalize across the whole model catalog.

## What was NOT tested (real risk before treating this as production-ready)

- Multi-turn tool_result round trips (only a single tool_use turn was tested).
- Parallel/multiple tool calls in one turn.
- Prompt caching (`cache_control` breakpoints) — Claude Code's harness relies on
  this for cost; unclear if the gateway honors/no-ops/breaks on it.
- Streaming (SSE) event shape fidelity across a long multi-tool-call agent run
  (`apps/worker`'s actual usage pattern: tens of tool calls per run).
- Extended thinking blocks.

## Conclusion

Feasible as an experimental third provider, gated behind the same env-var pattern
DeepSeek already uses. Recommend treating it explicitly as unverified/experimental
until run through a real multi-turn agent run (which M1 of this task provides).
