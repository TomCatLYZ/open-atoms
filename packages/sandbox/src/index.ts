/**
 * @atoms/sandbox - E2B protocol sandbox adapter (placeholder).
 *
 * This package will wrap the E2B SDK to provide create/resume/exec/
 * readFile/writeFile/exposePort/destroy operations for agent runs, with the
 * base URL swappable to point at a self-hosted CubeSandbox deployment.
 *
 * Not implemented yet - scheduled for milestone M2 in
 * `.trellis/tasks/07-14-ai-app-builder-mvp/implement.md`.
 */

export type SandboxConfig = {
  apiKey: string;
  baseUrl?: string;
};

export function createSandboxConfig(): SandboxConfig {
  const apiKey = process.env.E2B_API_KEY;
  if (!apiKey) {
    throw new Error(
      "E2B_API_KEY is not set. @atoms/sandbox adapter is not implemented yet (see M2).",
    );
  }
  return {
    apiKey,
    baseUrl: process.env.E2B_BASE_URL,
  };
}
