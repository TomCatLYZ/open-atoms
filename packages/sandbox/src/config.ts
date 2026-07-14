/**
 * @atoms/sandbox connection configuration.
 *
 * This is the single adapter surface for switching the underlying sandbox
 * provider between E2B's cloud (default) and a self-hosted, E2B-protocol
 * compatible deployment such as CubeSandbox (design.md D3): only `domain`
 * resolution lives here, everything else in this package talks to the
 * standard `e2b` SDK.
 */

/** Connection options accepted by the `e2b` SDK's `Sandbox.create`/`connect`. */
export type SandboxConnectionConfig = {
  apiKey: string;
  /** Base domain override (e.g. a self-hosted CubeSandbox deployment). */
  domain?: string;
};

/**
 * Normalizes `E2B_BASE_URL` into the bare domain/host the `e2b` SDK expects
 * for its `domain` connection option. Accepts either a full URL
 * (`https://sandbox.example.com`) or a bare host (`sandbox.example.com`).
 */
function normalizeDomain(rawBaseUrl: string): string {
  const trimmed = rawBaseUrl.trim();
  if (!trimmed) {
    return trimmed;
  }
  try {
    const url = new URL(trimmed.includes("://") ? trimmed : `https://${trimmed}`);
    return url.host;
  } catch {
    return trimmed;
  }
}

/**
 * Resolves E2B connection options from the environment.
 *
 * Reads `E2B_API_KEY` (required) and `E2B_BASE_URL` (optional). Setting
 * `E2B_BASE_URL` is the one switch needed to point this whole package at a
 * self-hosted CubeSandbox deployment instead of E2B's cloud.
 */
export function getSandboxConnectionConfig(): SandboxConnectionConfig {
  const apiKey = process.env.E2B_API_KEY;
  if (!apiKey) {
    throw new Error(
      "E2B_API_KEY is not set. Copy .env.example to .env and configure an E2B API key before using @atoms/sandbox.",
    );
  }
  const rawBaseUrl = process.env.E2B_BASE_URL;
  const domain = rawBaseUrl ? normalizeDomain(rawBaseUrl) : undefined;
  return { apiKey, domain: domain || undefined };
}

/**
 * Alias of the custom sandbox template built by `pnpm --filter @atoms/sandbox
 * build-template` (see `src/template.ts`). Pre-installs node20 + pnpm and
 * warms the pnpm content-addressable store with the `templates/vite-react`
 * dependency set to speed up project cold starts.
 */
export const DEFAULT_TEMPLATE_NAME = "atoms-vite-react-node20-pnpm";

/**
 * Resolves which sandbox template new sandboxes should boot from.
 *
 * Set `E2B_TEMPLATE` to override, e.g. `E2B_TEMPLATE=base` to fall back to
 * E2B's public default template in environments where the custom template
 * (see `src/template.ts`) has not been built yet.
 */
export function getSandboxTemplateName(): string {
  return process.env.E2B_TEMPLATE?.trim() || DEFAULT_TEMPLATE_NAME;
}

/**
 * Default OS user inside the sandbox for exec/file operations.
 *
 * Explicitly pinning this (rather than omitting `user` and relying on the
 * `e2b` SDK/envd's implicit default) matters: for the envd version shipped
 * in our custom template, omitting `user` resolves independently per call
 * site instead of consistently, which surfaced as a real bug during the M2
 * smoke test -- a file written via `files.write` (seed) then overwritten by
 * a `commands.run` shell `tar` (capture) could no longer be opened by a
 * later `files.write` (restore), failing with "permission denied". Always
 * passing the same explicit user keeps every operation's effective identity
 * (and file ownership) consistent. Matches the template's non-root account
 * (home directory `/home/user`, see `PROJECT_DIR` below).
 */
export const DEFAULT_SANDBOX_USER = "user";

/** Directory inside the sandbox where the active project's files live. */
export const PROJECT_DIR = "/home/user/project";

/** Port the generated app's dev server (`pnpm dev`) listens on. */
export const DEV_SERVER_PORT = 3000;

/**
 * Default sandbox idle timeout. Mirrors the PRD's per-run budget
 * (design.md Rollout: "单 run 最大步数/超时硬限制,默认 50 步 / 10 分钟").
 */
export const DEFAULT_SANDBOX_TIMEOUT_MS = 10 * 60 * 1000;
