/**
 * Processes a single publish/deploy job end-to-end (implement.md M5,
 * design.md D5): builds the project inside its sandbox (`pnpm build`, with
 * `APP_BASE` set to the `/apps/{slug}/` sub-path convention, design.md D6),
 * uploads every file in the resulting `dist/` to the `deployments` Storage
 * bucket, and drives the `deployments.status` state machine
 * (pending -> deploying -> published/failed).
 *
 * Reuses the same project-scoped sandbox lifecycle as agent runs
 * (`sandboxLifecycle.ts`): a publish tries to resume the project's already-
 * running sandbox first (fast path, no cold start / re-seed needed), falling
 * back to creating a fresh one restored from the project's latest snapshot
 * -- exactly like `processRun.ts` -- only when no sandbox is currently
 * tracked. Either way, the sandbox used for the build is left tracked/alive
 * afterward (not destroyed): it's the same shared per-project resource an
 * agent run would reuse next, not a special one-off "build sandbox".
 */
import { eq } from "drizzle-orm";
import { deployments, getDb, projects } from "@atoms/db";
import { guessStaticContentType, staticCacheControlSeconds, type DeploymentStatus } from "@atoms/shared";
import {
  createSandbox,
  execInSandbox,
  PROJECT_DIR,
  resolveTemplateSourceDir,
  restoreSnapshotIntoSandbox,
  seedSandboxDirectory,
  shellQuotePath,
  uploadDeploymentFile,
  type SandboxHandle,
} from "@atoms/sandbox";
import { readFile } from "node:fs/promises";

import { downloadSandboxDirectory } from "./deployBuild";
import { buildGeneratedAppSupabaseEnv, loadProjectSupabaseConnection, writeGeneratedAppSupabaseEnvFile } from "./projectSupabase";
import { markProjectSandboxUsed, resolveSandboxIdleTimeoutMs, tryResumeProjectSandbox } from "./sandboxLifecycle";

/** `pnpm install` precondition timeout, same budget as `processRun.ts`'s. */
const INSTALL_TIMEOUT_MS = 5 * 60_000;
/** `pnpm build` is typically fast for the small MVP template, but give it real headroom. */
const BUILD_TIMEOUT_MS = 5 * 60_000;

const DIST_DIR = `${PROJECT_DIR}/dist`;

type DeploymentPatch = Partial<{
  status: DeploymentStatus;
  error: string | null;
  publishedAt: Date;
}>;

async function updateDeployment(deploymentId: string, patch: DeploymentPatch): Promise<void> {
  const db = getDb();
  await db.update(deployments).set(patch).where(eq(deployments.id, deploymentId));
}

/**
 * Processes the deployment identified by `deploymentId`. Never throws for
 * build-level failures (install/build errors, missing base path, upload
 * errors) -- those are captured as `status: "failed"` with a human-readable
 * `error` on the `deployments` row. Only infrastructure problems (missing DB
 * rows) propagate, matching `processAgentRun`'s contract.
 */
export async function processDeployment(deploymentId: string): Promise<void> {
  const db = getDb();

  const deployment = await db.query.deployments.findFirst({ where: eq(deployments.id, deploymentId) });
  if (!deployment) {
    throw new Error(`deployments row not found: ${deploymentId}`);
  }

  const project = await db.query.projects.findFirst({ where: eq(projects.id, deployment.projectId) });
  if (!project) {
    throw new Error(`projects row not found (project ${deployment.projectId}) for deployment ${deploymentId}`);
  }
  const projectSupabaseConnection = await loadProjectSupabaseConnection(project.id);

  await updateDeployment(deploymentId, { status: "deploying", error: null });

  let sandboxHandle: SandboxHandle | undefined;
  try {
    const resumedHandle = await tryResumeProjectSandbox(project);
    sandboxHandle =
      resumedHandle ??
      (await createSandbox({
        metadata: { projectId: project.id, deploymentId },
        timeoutMs: resolveSandboxIdleTimeoutMs(),
      }));

    // Track immediately, same rationale as `processRun.ts`: if something
    // throws below, this sandbox is still trackable/reusable/reclaimable
    // rather than silently leaked.
    await markProjectSandboxUsed(project.id, sandboxHandle.sandboxId);

    if (!resumedHandle) {
      const restore = await restoreSnapshotIntoSandbox(sandboxHandle, project.id);
      if (!restore.restored) {
        await seedSandboxDirectory(sandboxHandle, resolveTemplateSourceDir(), PROJECT_DIR);
      }
    }
    await writeGeneratedAppSupabaseEnvFile(sandboxHandle, projectSupabaseConnection);

    const install = await execInSandbox(sandboxHandle, "pnpm install --prefer-offline", {
      cwd: PROJECT_DIR,
      timeoutMs: INSTALL_TIMEOUT_MS,
    });
    if (install.exitCode !== 0) {
      throw new Error(`pnpm install failed before build:\n${install.stderr || install.stdout}`);
    }

    // Base path convention (design.md D5/D6): the template's vite.config.ts
    // reads `APP_BASE` for its `base` option. Never hardcode "/" here -- the
    // app must be servable from `/apps/{slug}/`, not the domain root.
    const appBase = `/apps/${project.slug}/`;
    const build = await execInSandbox(sandboxHandle, "pnpm build", {
      cwd: PROJECT_DIR,
      envs: { APP_BASE: appBase, ...buildGeneratedAppSupabaseEnv(projectSupabaseConnection) },
      timeoutMs: BUILD_TIMEOUT_MS,
    });
    if (build.exitCode !== 0) {
      throw new Error(`pnpm build failed:\n${build.stderr || build.stdout}`);
    }

    // Sanity-check the base path was actually baked into the build output
    // (implement.md M5 requirement): a template regression that hardcodes
    // `base: "/"` would otherwise silently publish an app whose assets 404
    // once served under `/apps/{slug}/`.
    const baseCheck = await execInSandbox(
      sandboxHandle,
      `grep -F ${shellQuotePath(appBase)} ${DIST_DIR}/index.html`,
    );
    if (baseCheck.exitCode !== 0) {
      throw new Error(
        `Build output does not reference the expected base path "${appBase}" in dist/index.html -- ` +
          "check that vite.config.ts's base configuration was not modified.",
      );
    }

    const output = await downloadSandboxDirectory(sandboxHandle, DIST_DIR);
    try {
      if (output.files.length === 0) {
        throw new Error("Build output directory (dist/) is empty after `pnpm build`");
      }
      for (const file of output.files) {
        const data = await readFile(file.absolutePath);
        await uploadDeploymentFile(deployment.storagePrefix, file.relativePath, data, {
          contentType: guessStaticContentType(file.relativePath),
          cacheControlSeconds: staticCacheControlSeconds(file.relativePath),
        });
      }
    } finally {
      await output.cleanup();
    }

    // Refresh the idle-timeout clock now that the build actually finished
    // using the sandbox, same as `processRun.ts` does after an agent run.
    await markProjectSandboxUsed(project.id, sandboxHandle.sandboxId).catch((error: unknown) => {
      console.error(`[worker] failed to refresh sandbox idle timestamp for project ${project.id} after deploy:`, error);
    });

    await updateDeployment(deploymentId, { status: "published", publishedAt: new Date(), error: null });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[worker] deployment ${deploymentId} (project ${project.slug}) failed:`, message);
    await updateDeployment(deploymentId, { status: "failed", error: message });
    // Deliberately no sandbox destruction here either (same rationale as
    // `processRun.ts`): the sandbox is tracked per-project and reused by the
    // next run/publish, or eventually reclaimed once genuinely idle.
  }
}
