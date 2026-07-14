#!/usr/bin/env tsx
/**
 * End-to-end smoke test for @atoms/sandbox (implement.md M2):
 *
 *   create sandbox -> seed `templates/vite-react` -> `pnpm dev` ->
 *   fetch the preview URL -> snapshot round-trip (capture + restore) ->
 *   destroy sandbox
 *
 * This makes real calls against the E2B API (and Supabase Storage, if
 * configured) and will incur real sandbox usage. Run with:
 *
 *   pnpm --filter @atoms/sandbox smoke
 */
import { config } from "dotenv";

// Plain Node script (via tsx), not Vite/Next.js -- load env vars explicitly.
// Path is relative to this package's root (pnpm --filter cwd).
config({ path: "../../.env" });

const {
  createSandbox,
  destroySandbox,
  execInSandbox,
  execInSandboxBackground,
  exposeSandboxPort,
} = await import("../src/client");
const { DEV_SERVER_PORT, getSandboxTemplateName, PROJECT_DIR } = await import("../src/config");
const { ensureSnapshotsBucketConfigured } = await import("../src/storage");
const { captureSandboxSnapshot, restoreSnapshotIntoSandbox, seedSandboxDirectory } = await import(
  "../src/snapshot"
);
const { resolveTemplateSourceDir } = await import("../src/template");

const SMOKE_PROJECT_ID = `smoke-test-${Date.now()}`;
const DEV_SERVER_READY_TIMEOUT_MS = 90_000;
const DEV_SERVER_POLL_INTERVAL_MS = 2_000;

type PhaseResult = { name: string; ok: boolean; detail?: string };

const results: PhaseResult[] = [];

async function runPhase(name: string, fn: () => Promise<string | void>): Promise<void> {
  process.stdout.write(`\n[phase] ${name}...\n`);
  try {
    const detail = (await fn()) ?? undefined;
    results.push({ name, ok: true, detail });
    process.stdout.write(`[phase] ${name}: OK${detail ? ` (${detail})` : ""}\n`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    results.push({ name, ok: false, detail: message });
    process.stdout.write(`[phase] ${name}: FAILED (${message})\n`);
  }
}

async function waitForDevServer(url: string): Promise<string> {
  const deadline = Date.now() + DEV_SERVER_READY_TIMEOUT_MS;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) {
        return await response.text();
      }
      lastError = new Error(`HTTP ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, DEV_SERVER_POLL_INTERVAL_MS));
  }
  const message = lastError instanceof Error ? lastError.message : String(lastError);
  throw new Error(`Dev server did not become ready within ${DEV_SERVER_READY_TIMEOUT_MS}ms: ${message}`);
}

async function main(): Promise<void> {
  console.log(`Sandbox template: ${getSandboxTemplateName()}`);
  console.log(`Smoke test project id: ${SMOKE_PROJECT_ID}`);

  // Soft-check: object storage is a separate M2 requirement from sandbox
  // connectivity, so a missing/misconfigured bucket is reported but doesn't
  // block the sandbox lifecycle phases below.
  await runPhase("supabase snapshots bucket configured", async () => {
    await ensureSnapshotsBucketConfigured();
  });

  const handle = await (async () => {
    console.log("\n[setup] creating sandbox...");
    const created = await createSandbox({ metadata: { purpose: "sandbox-smoke-test" } });
    console.log(`[setup] sandbox created: ${created.sandboxId}`);
    return created;
  })();

  let devServer: Awaited<ReturnType<typeof execInSandboxBackground>> | undefined;

  try {
    await runPhase("seed templates/vite-react into sandbox", async () => {
      await seedSandboxDirectory(handle, resolveTemplateSourceDir(), PROJECT_DIR);
      const listing = await execInSandbox(handle, `ls ${PROJECT_DIR}`);
      return listing.stdout.trim().replace(/\n/g, ", ");
    });

    await runPhase("pnpm install", async () => {
      const install = await execInSandbox(handle, "pnpm install --prefer-offline", {
        cwd: PROJECT_DIR,
        timeoutMs: 5 * 60_000,
      });
      if (install.exitCode !== 0) {
        throw new Error(`pnpm install exited with code ${install.exitCode}: ${install.stderr}`);
      }
      return "installed";
    });

    let previewUrl = "";
    await runPhase("pnpm dev + preview URL reachable", async () => {
      devServer = await execInSandboxBackground(handle, "pnpm dev", { cwd: PROJECT_DIR });
      previewUrl = exposeSandboxPort(handle, DEV_SERVER_PORT);
      const html = await waitForDevServer(previewUrl);
      if (!html.includes("<div id=\"root\">")) {
        throw new Error(`Unexpected dev server response (missing root div) from ${previewUrl}`);
      }
      return previewUrl;
    });

    await runPhase("snapshot capture + restore round-trip", async () => {
      const capture = await captureSandboxSnapshot(handle, SMOKE_PROJECT_ID);
      const restore = await restoreSnapshotIntoSandbox(handle, SMOKE_PROJECT_ID, `${PROJECT_DIR}-restored`);
      if (!restore.restored) {
        throw new Error("expected snapshot to exist immediately after capture");
      }
      const listing = await execInSandbox(handle, `ls ${PROJECT_DIR}-restored`);
      return `${capture.storageKey} (${capture.sizeBytes} bytes) -> restored: ${listing.stdout.trim().replace(/\n/g, ", ")}`;
    });
  } finally {
    if (devServer) {
      await devServer.kill().catch(() => undefined);
    }
    console.log("\n[teardown] destroying sandbox...");
    await destroySandbox(handle);
    console.log("[teardown] sandbox destroyed");
  }

  console.log("\n=== Smoke test summary ===");
  for (const result of results) {
    console.log(`${result.ok ? "PASS" : "FAIL"}  ${result.name}${result.detail ? ` -- ${result.detail}` : ""}`);
  }

  const requiredPhases = new Set([
    "seed templates/vite-react into sandbox",
    "pnpm install",
    "pnpm dev + preview URL reachable",
  ]);
  const requiredFailed = results.some((result) => requiredPhases.has(result.name) && !result.ok);
  if (requiredFailed) {
    process.exitCode = 1;
  }
}

main().catch((error: unknown) => {
  console.error("Smoke test crashed:", error);
  process.exitCode = 1;
});
