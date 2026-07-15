/**
 * @atoms/worker runtime configuration: per-run hard limits and provider
 * *credential* resolution (design.md D2) for a run that is actually being
 * processed. Default model provider/name selection for a *new* run lives in
 * `@atoms/queue` (`modelDefaults.ts`, implement.md M4) instead, since
 * `apps/web`'s producer needs those same defaults without pulling in this
 * package's worker-only dependencies (Claude Agent SDK, `@atoms/sandbox`).
 */
import type { ModelProvider } from "@atoms/shared";

/**
 * Default per-run hard limits (design.md Rollout: "单 run 最大步数/超时硬限制").
 *
 * These are *ceilings*, not targets (design.md R2, 2026-07-15): a simple
 * request still finishes in a handful of turns/minutes regardless of how high
 * the ceiling is, so raising it costs nothing for the common case. It only
 * matters for genuinely Moderate/Complex requests (see `systemPrompt.ts`'s
 * self-classification section), which now write SPEC.md/PLAN.md/TASKS.md and
 * then execute the checklist -- all within the same run -- and need enough
 * headroom to do that specify-plan-tasks-execute sequence without hitting the
 * old, lower limits partway through. Raised 50 -> 80 turns and 10min -> 20min
 * accordingly; env overrides (`AGENT_MAX_TURNS`/`AGENT_RUN_TIMEOUT_MS`) still
 * take precedence over these defaults either way.
 */
export const DEFAULT_MAX_TURNS = 80;
export const DEFAULT_RUN_TIMEOUT_MS = 20 * 60 * 1000;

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

/** Validates a raw string (e.g. the `agent_runs.provider` text column) as a `ModelProvider`. */
export function parseModelProvider(value: string): ModelProvider {
  if (value === "anthropic" || value === "deepseek" || value === "newapi") {
    return value;
  }
  throw new Error(`Invalid model provider "${value}" (expected "anthropic", "deepseek", or "newapi").`);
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
 *
 * `newapi` (2026-07-15, experimental) follows the exact same pattern for a
 * user-supplied NewAPI gateway (e.g. ai-hub.best): GPT models routed through
 * that gateway's `/v1/messages` (Anthropic-protocol) endpoint have been
 * manually verified for single-turn text + a single tool_use call only --
 * multi-turn tool use, parallel tool calls, prompt caching, and streaming
 * events over a full agent run are unverified (see
 * `research/newapi-provider.md`). Not a production-grade provider.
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

  if (provider === "newapi") {
    const apiKey = process.env.NEWAPI_API_KEY;
    if (!apiKey) {
      throw new Error(
        "NEWAPI_API_KEY is not set. Copy .env.example to .env and configure a NewAPI gateway API key before running @atoms/worker with MODEL_PROVIDER=newapi.",
      );
    }
    env.ANTHROPIC_BASE_URL = process.env.NEWAPI_BASE_URL?.trim() || "https://ai-hub.best";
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
