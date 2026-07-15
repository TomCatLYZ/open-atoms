/**
 * @atoms/worker runtime configuration: model provider selection (design.md
 * D2), the Claude Agent SDK model id, per-run hard limits, and the Redis
 * connection string used for both the BullMQ queue and the run-events
 * pub/sub channel (design.md D1).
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

/** Default per-run hard limits (design.md Rollout: "单 run 最大步数/超时硬限制"). */
export const DEFAULT_MAX_TURNS = 50;
export const DEFAULT_RUN_TIMEOUT_MS = 10 * 60 * 1000;

function parsePositiveInt(raw: string | undefined): number | undefined {
  if (!raw) {
    return undefined;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

/** Max conversational turns (see `Options.maxTurns`) before a run is stopped. */
export function resolveMaxTurns(): number {
  return parsePositiveInt(process.env.AGENT_MAX_TURNS) ?? DEFAULT_MAX_TURNS;
}

/** Wall-clock budget for a single run before it is aborted as timed out. */
export function resolveRunTimeoutMs(): number {
  return parsePositiveInt(process.env.AGENT_RUN_TIMEOUT_MS) ?? DEFAULT_RUN_TIMEOUT_MS;
}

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

/** Validates a raw string (e.g. the `agent_runs.provider` text column) as a `ModelProvider`. */
export function parseModelProvider(value: string): ModelProvider {
  if (value === "anthropic" || value === "deepseek") {
    return value;
  }
  throw new Error(`Invalid model provider "${value}" (expected "anthropic" or "deepseek").`);
}

/** Environment variables to pass as the Claude Agent SDK subprocess's entire env. */
export type ProviderEnv = Record<string, string | undefined>;

/**
 * Resolves the env vars that steer the Claude Agent SDK's subprocess at a
 * given provider (design.md D2). Takes the provider explicitly (recorded on
 * the `agent_runs` row at enqueue time) rather than re-reading
 * `MODEL_PROVIDER` here, so a run always replays with the provider it was
 * created for even if the environment's default changes later.
 *
 * `Options.env` REPLACES the subprocess environment entirely rather than
 * merging with it, so callers must spread `process.env` themselves (see
 * `sdk.d.ts` `Options.env` docs) -- done here.
 *
 * DeepSeek uses `ANTHROPIC_AUTH_TOKEN` rather than `ANTHROPIC_API_KEY` per
 * the PRD's confirmed decision (2026-07-14): it carries the bearer token to
 * the Anthropic-compatible endpoint without tripping the CLI's
 * official-Anthropic-key format validation that `ANTHROPIC_API_KEY` applies.
 */
export function resolveProviderEnv(provider: ModelProvider): ProviderEnv {
  const env: ProviderEnv = { ...process.env };
  // Always start from a clean slate for the provider-specific auth vars --
  // whichever provider is NOT selected must not leak stale/foreign
  // credentials into the subprocess.
  delete env.ANTHROPIC_API_KEY;
  delete env.ANTHROPIC_BASE_URL;
  delete env.ANTHROPIC_AUTH_TOKEN;

  if (provider === "deepseek") {
    const apiKey = process.env.DEEPSEEK_API_KEY;
    if (!apiKey) {
      throw new Error(
        "DEEPSEEK_API_KEY is not set. Copy .env.example to .env and configure a DeepSeek API key before running @atoms/worker with MODEL_PROVIDER=deepseek.",
      );
    }
    env.ANTHROPIC_BASE_URL = "https://api.deepseek.com/anthropic";
    env.ANTHROPIC_AUTH_TOKEN = apiKey;
    return env;
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error(
      "ANTHROPIC_API_KEY is not set. Copy .env.example to .env and configure an Anthropic API key before running @atoms/worker with MODEL_PROVIDER=anthropic.",
    );
  }
  env.ANTHROPIC_API_KEY = apiKey;
  return env;
}

/** Resolves the Redis connection string shared by the BullMQ queue and run-event pub/sub. */
export function resolveRedisUrl(): string {
  return process.env.REDIS_URL?.trim() || "redis://localhost:6379";
}
