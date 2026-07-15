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
 * ids are used directly for both providers (design.md D2): DeepSeek's
 * Anthropic-compatible endpoint maps `claude-sonnet*`/`claude-haiku*` names
 * to `deepseek-v4-flash` and `claude-opus*` to `deepseek-v4-pro` server-side,
 * so this package never needs its own model-name translation table.
 */
const DEFAULT_MODEL = "claude-sonnet-4-5";

/** Resolves the default model provider from `MODEL_PROVIDER` (default: `deepseek`, per current key availability). */
export function resolveModelProvider(): ModelProvider {
  const raw = (process.env.MODEL_PROVIDER ?? "deepseek").trim().toLowerCase();
  if (raw === "anthropic" || raw === "deepseek") {
    return raw;
  }
  throw new Error(`Unsupported MODEL_PROVIDER "${raw}" (expected "anthropic" or "deepseek").`);
}

/** Resolves the default Claude model id, overridable via `MODEL_NAME`. */
export function resolveModelName(): string {
  return process.env.MODEL_NAME?.trim() || DEFAULT_MODEL;
}
