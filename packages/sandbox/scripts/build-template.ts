#!/usr/bin/env tsx
/**
 * Builds the custom E2B sandbox template (node20 + pnpm, `templates/vite-react`
 * dependencies pre-warmed). Run once per E2B team/environment, and again
 * whenever `templates/vite-react`'s dependencies change:
 *
 *   pnpm --filter @atoms/sandbox build-template
 *
 * Requires `E2B_API_KEY` (see repo root `.env`). Does NOT require Docker or
 * the `e2b` CLI -- the build runs entirely on E2B's remote build service.
 */
import { config } from "dotenv";

// This script runs in plain Node (via tsx), not through Vite/Next.js, so
// environment variables must be loaded explicitly (see .trellis spec
// backend/environment.md - "Pitfall 2: drizzle-kit Runs in Node", same
// applies here). Path is relative to this package's root (`pnpm --filter`
// runs scripts with cwd = the package directory).
config({ path: "../../.env" });

const { buildSandboxTemplate } = await import("../src/template");
const { DEFAULT_TEMPLATE_NAME } = await import("../src/config");

async function main(): Promise<void> {
  console.log(`Building sandbox template "${DEFAULT_TEMPLATE_NAME}" from templates/vite-react...`);
  const buildInfo = await buildSandboxTemplate();
  console.log(`Template built: ${JSON.stringify(buildInfo, null, 2)}`);
}

main().catch((error: unknown) => {
  console.error("Template build failed:", error);
  process.exitCode = 1;
});
