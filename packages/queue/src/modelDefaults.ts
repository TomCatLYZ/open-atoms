/**
 * Default model provider/name resolution for a *new* agent run (design.md
 * D2). Split out from `apps/worker/src/config.ts` (implement.md M4) because
 * both the queue producer (`createAndEnqueueAgentRun`, called from
 * `apps/web` when a user sends a message) and the queue consumer
 * (`apps/worker`, which re-validates the `agent_runs.provider` column value
 * before resolving the actual provider *credentials*) need to agree on these
 * defaults. The provider-credential resolution itself
 * (`resolveProviderEnv`/`parseModelProvider` in `apps/worker/src/config.ts`)
 * stays worker-only: it reads secret API keys and only matters once a run is
 * actually being processed.
 */
import type { ModelProvider } from "@atoms/shared";

/**
 * Default Claude model id passed to the Claude Agent SDK. Anthropic-style
 * ids are used directly for both `anthropic`/`deepseek` (design.md D2):
 * DeepSeek's Anthropic-compatible endpoint maps `claude-sonnet*`/
 * `claude-haiku*` names to `deepseek-v4-flash` and `claude-opus*` to
 * `deepseek-v4-pro` server-side, so this package never needs its own
 * model-name translation table for those two.
 */
const DEFAULT_MODEL = "claude-sonnet-4-5";

/**
 * Default model id for the `newapi` provider (2026-07-15, experimental): the
 * ai-hub.best gateway expects a real `gpt-*` id, not a `claude-*` alias, so it
 * needs its own default distinct from `DEFAULT_MODEL` above. Overridable via
 * `NEWAPI_MODEL`.
 */
const DEFAULT_NEWAPI_MODEL = "gpt-5.4";

/** Resolves the default model provider from `MODEL_PROVIDER` (default: `deepseek`, per current key availability). */
export function resolveModelProvider(): ModelProvider {
  const raw = (process.env.MODEL_PROVIDER ?? "deepseek").trim().toLowerCase();
  if (raw === "anthropic" || raw === "deepseek" || raw === "newapi") {
    return raw;
  }
  throw new Error(`Unsupported MODEL_PROVIDER "${raw}" (expected "anthropic", "deepseek", or "newapi").`);
}

/**
 * Resolves the default Claude model id, overridable via `MODEL_NAME` (which
 * always wins regardless of provider). Without `MODEL_NAME` set, the default
 * is provider-aware: `newapi` falls back to `NEWAPI_MODEL` (default
 * `"gpt-5.4"`) instead of the shared `claude-sonnet-4-5` alias `anthropic`/
 * `deepseek` use.
 */
export function resolveModelName(provider?: ModelProvider): string {
  const override = process.env.MODEL_NAME?.trim();
  if (override) {
    return override;
  }
  if (provider === "newapi") {
    return process.env.NEWAPI_MODEL?.trim() || DEFAULT_NEWAPI_MODEL;
  }
  return DEFAULT_MODEL;
}
