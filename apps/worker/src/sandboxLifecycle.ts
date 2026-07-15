/**
 * Project-scoped sandbox lifecycle (check-agent fix, 2026-07-15).
 *
 * Fixes a real bug found during the M4 self-check: `processRun.ts` used to
 * unconditionally destroy a run's sandbox in its `finally` block, so
 * `agent_runs.preview_url` pointed at a dead E2B host within seconds of a run
 * finishing. That directly contradicts design.md D3 ("沙箱是临时的:每次
 * agent 运行(或工作台会话)按需创建/恢复,空闲超时自动销毁" -- sandboxes
 * should be created/**resumed**, and only destroyed after being genuinely
 * *idle*, not the instant a single run ends) and breaks the prd.md
 * acceptance criteria that require a usable, interactive preview after a run
 * completes and across follow-up messages ("继续输入'把主题改成深色',预览
 * 随之更新").
 *
 * Fix: sandboxes are now tracked per-*project* (`projects.active_sandbox_id`
 * / `projects.sandbox_last_used_at`, see `packages/db/src/schema.ts`)
 * instead of per-run. Consecutive runs for the same project try to resume
 * the same sandbox (`tryResumeProjectSandbox`) instead of always creating a
 * fresh one. A sandbox is only ever destroyed by `cleanupIdleProjectSandboxes`,
 * once nothing has touched it for `resolveSandboxIdleTimeoutMs()`.
 */
import { and, eq, isNotNull, lt } from "drizzle-orm";
import { getDb, projects, type Project } from "@atoms/db";
import { destroySandbox, isSandboxRunning, resumeSandbox, type SandboxHandle } from "@atoms/sandbox";

/**
 * How long a project's sandbox may sit untouched by any run before this
 * worker proactively destroys it (design.md D3 "空闲超时自动销毁"). Chosen to
 * comfortably span the gap between a user reading a generated app and typing
 * their next follow-up message, without keeping every project's sandbox
 * (real E2B cost) alive indefinitely. Deliberately simple rather than a
 * separate scheduled job/cron process: `cleanupIdleProjectSandboxes` is
 * called as a best-effort step at the top of every `processAgentRun`
 * (see `processRun.ts`), which is sufficient to bound sandbox lifetime at
 * this MVP's traffic scale -- and any sandbox this worker never revisits is
 * still bounded by E2B's own per-sandbox timeout (see `createSandbox`
 * callers passing `timeoutMs`), so a fully idle worker never leaks E2B
 * resources forever even if no further run ever triggers a cleanup pass.
 */
export const DEFAULT_SANDBOX_IDLE_TIMEOUT_MS = 30 * 60 * 1000;

/** `SANDBOX_IDLE_TIMEOUT_MS` env override, mirroring the pattern used by `config.ts`'s other tunables. */
export function resolveSandboxIdleTimeoutMs(): number {
  const raw = process.env.SANDBOX_IDLE_TIMEOUT_MS;
  if (!raw) {
    return DEFAULT_SANDBOX_IDLE_TIMEOUT_MS;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_SANDBOX_IDLE_TIMEOUT_MS;
}

/**
 * Attempts to resume a project's previously-tracked sandbox. Returns
 * `undefined` (never throws) if there is no tracked sandbox, or if
 * resuming/checking it fails for any reason (destroyed, past its own E2B
 * timeout, transient API error) -- callers must fall back to creating a
 * fresh sandbox + restoring the project's latest snapshot in that case,
 * exactly like a project's very first run.
 */
export async function tryResumeProjectSandbox(project: Pick<Project, "id" | "activeSandboxId">): Promise<SandboxHandle | undefined> {
  const sandboxId = project.activeSandboxId;
  if (!sandboxId) {
    return undefined;
  }
  try {
    const handle = await resumeSandbox(sandboxId, { timeoutMs: resolveSandboxIdleTimeoutMs() });
    const running = await isSandboxRunning(handle);
    if (!running) {
      return undefined;
    }
    return handle;
  } catch (error) {
    console.warn(
      `[worker] failed to resume sandbox ${sandboxId} for project ${project.id}, creating a fresh sandbox instead:`,
      error,
    );
    return undefined;
  }
}

/**
 * Marks `sandboxId` as project `projectId`'s current active sandbox and
 * refreshes `sandbox_last_used_at` to now. Called both immediately after a
 * sandbox is resumed/created (so a crash mid-run still leaves the sandbox
 * trackable/reusable rather than silently leaked) and again after the run
 * finishes (so the idle-timeout clock restarts from the moment it was last
 * actually used).
 */
export async function markProjectSandboxUsed(projectId: string, sandboxId: string): Promise<void> {
  const db = getDb();
  await db
    .update(projects)
    .set({ activeSandboxId: sandboxId, sandboxLastUsedAt: new Date() })
    .where(eq(projects.id, projectId));
}

/**
 * Destroys and un-tracks any project sandbox that has been idle longer than
 * `resolveSandboxIdleTimeoutMs()`. Best-effort: a project row is always
 * cleared even if destroying the underlying sandbox fails (e.g. it was
 * already reaped by E2B's own timeout), since the goal is to keep our own
 * bookkeeping accurate, not to guarantee the remote sandbox is gone.
 */
export async function cleanupIdleProjectSandboxes(): Promise<void> {
  const db = getDb();
  const cutoff = new Date(Date.now() - resolveSandboxIdleTimeoutMs());

  const idleProjects = await db.query.projects.findMany({
    where: and(isNotNull(projects.activeSandboxId), lt(projects.sandboxLastUsedAt, cutoff)),
  });

  for (const project of idleProjects) {
    const sandboxId = project.activeSandboxId;
    if (!sandboxId) {
      continue;
    }
    try {
      const handle = await resumeSandbox(sandboxId);
      await destroySandbox(handle);
    } catch (error) {
      console.warn(
        `[worker] failed to destroy idle sandbox ${sandboxId} for project ${project.id} (it may already be gone):`,
        error,
      );
    } finally {
      await db
        .update(projects)
        .set({ activeSandboxId: null, sandboxLastUsedAt: null })
        .where(eq(projects.id, project.id));
    }
  }
}
