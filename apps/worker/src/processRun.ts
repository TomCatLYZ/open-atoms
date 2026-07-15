/**
 * Processes a single agent run end-to-end (implement.md M3): loads the
 * `agent_runs`/`projects`/`messages` rows, drives the run state machine
 * (queued -> running -> done/failed), manages the run's sandbox lifecycle
 * (design.md D3), and records `run_events` + token/duration accounting.
 */
import { and, eq, lt } from "drizzle-orm";
import { agentRuns, getDb, messages, projects } from "@atoms/db";
import type { AgentRunStatus } from "@atoms/shared";
import {
  captureSandboxSnapshot,
  createSandbox,
  destroySandbox,
  execInSandbox,
  PROJECT_DIR,
  resolveTemplateSourceDir,
  restoreSnapshotIntoSandbox,
  seedSandboxDirectory,
  type SandboxHandle,
} from "@atoms/sandbox";
import type IORedis from "ioredis";

import { runAgentQuery } from "./agent";
import { parseModelProvider, resolveMaxTurns, resolveProviderEnv, resolveRunTimeoutMs } from "./config";
import { buildRunPrompt } from "./prompt";
import { createRunEventRecorder } from "./runEvents";
import { buildSystemPrompt } from "./systemPrompt";
import { buildSandboxMcpServer } from "./tools";

/** `pnpm install` is a one-shot precondition, not agent-controlled -- bound it independently of the agent's own run_command timeout. */
const INSTALL_TIMEOUT_MS = 5 * 60_000;

type AgentRunPatch = Partial<{
  status: AgentRunStatus;
  inputTokens: number;
  outputTokens: number;
  durationMs: number;
  sandboxMs: number;
  error: string | null;
  finishedAt: Date;
}>;

async function updateRun(runId: string, patch: AgentRunPatch): Promise<void> {
  const db = getDb();
  await db.update(agentRuns).set(patch).where(eq(agentRuns.id, runId));
}

/**
 * Processes the agent run identified by `runId`. Never throws for
 * run-level failures (build errors, agent errors, timeouts) -- those are
 * captured as `status: "failed"` on the `agent_runs` row. Only
 * infrastructure problems (missing DB rows, a thrown error escaping every
 * inner try/catch) propagate, so the BullMQ job can be retried/inspected.
 */
export async function processAgentRun(runId: string, publisher: IORedis): Promise<void> {
  const db = getDb();
  const recorder = createRunEventRecorder(runId, publisher);

  const run = await db.query.agentRuns.findFirst({ where: eq(agentRuns.id, runId) });
  if (!run) {
    throw new Error(`agent_runs row not found: ${runId}`);
  }

  const project = await db.query.projects.findFirst({ where: eq(projects.id, run.projectId) });
  if (!project) {
    throw new Error(`projects row not found (project ${run.projectId}) for run ${runId}`);
  }

  const triggerMessage = run.triggerMessageId
    ? await db.query.messages.findFirst({ where: eq(messages.id, run.triggerMessageId) })
    : undefined;
  if (!triggerMessage) {
    throw new Error(`trigger message not found for run ${runId} (trigger_message_id: ${run.triggerMessageId})`);
  }

  const priorMessages = await db.query.messages.findMany({
    where: and(eq(messages.projectId, project.id), lt(messages.createdAt, triggerMessage.createdAt)),
    orderBy: (table, { asc }) => [asc(table.createdAt)],
  });

  await updateRun(runId, { status: "running" });

  let sandboxHandle: SandboxHandle | undefined;
  const sandboxStartedAt = Date.now();
  let sandboxMs = 0;

  try {
    sandboxHandle = await createSandbox({ metadata: { projectId: project.id, runId } });

    const restore = await restoreSnapshotIntoSandbox(sandboxHandle, project.id);
    if (!restore.restored) {
      await seedSandboxDirectory(sandboxHandle, resolveTemplateSourceDir(), PROJECT_DIR);
    }

    const install = await execInSandbox(sandboxHandle, "pnpm install --prefer-offline", {
      cwd: PROJECT_DIR,
      timeoutMs: INSTALL_TIMEOUT_MS,
    });
    const installFailure = install.exitCode !== 0 ? install.stderr || install.stdout : undefined;
    if (installFailure) {
      await recorder.record("error", { message: "pnpm install failed before the agent started", stderr: installFailure });
    }

    const mcpServer = buildSandboxMcpServer({
      handle: sandboxHandle,
      onToolCall: async (name, input, result) => {
        await recorder.record("tool_use", { name, input });
        await recorder.record("tool_result", { name, isError: result.isError, summary: result.summary });
      },
    });

    const abortController = new AbortController();
    const timeoutHandle = setTimeout(() => abortController.abort(), resolveRunTimeoutMs());

    let queryResult;
    try {
      queryResult = await runAgentQuery({
        prompt: buildRunPrompt({ history: priorMessages, instruction: triggerMessage.content, installFailure }),
        systemPrompt: buildSystemPrompt(project),
        model: run.model,
        env: resolveProviderEnv(parseModelProvider(run.provider)),
        mcpServer,
        maxTurns: resolveMaxTurns(),
        abortController,
        recorder,
      });
    } finally {
      clearTimeout(timeoutHandle);
    }

    // Best-effort: persist whatever progress the agent made even if the
    // query itself errored/timed out, so the next run doesn't start from
    // scratch. A capture failure is logged but must not mask the run's
    // actual outcome below.
    try {
      const capture = await captureSandboxSnapshot(sandboxHandle, project.id);
      await db
        .update(projects)
        .set({ snapshotKey: capture.storageKey, status: "active", updatedAt: new Date() })
        .where(eq(projects.id, project.id));
    } catch (captureError) {
      console.error(`[worker] failed to capture snapshot for project ${project.id} (run ${runId}):`, captureError);
    }

    sandboxMs = Date.now() - sandboxStartedAt;

    if (queryResult.isError) {
      const errorSummary = queryResult.errorSummary ?? "agent run ended without completing (aborted or timed out)";
      await recorder.record("error", { message: errorSummary });
      // Record the terminal `done` run_event BEFORE flipping `agent_runs.status`
      // to a terminal value. Consumers (the SSE endpoint, a "poll status then
      // read events" client) may react to the status transition by reading
      // `run_events` immediately; if the status write lands first, they can
      // observe a terminal status with the `done` event row still missing.
      await recorder.record("done", { status: "failed" });
      await updateRun(runId, {
        status: "failed",
        inputTokens: queryResult.inputTokens,
        outputTokens: queryResult.outputTokens,
        durationMs: queryResult.durationMs,
        sandboxMs,
        error: errorSummary,
        finishedAt: new Date(),
      });
      return;
    }

    if (queryResult.resultText) {
      await db.insert(messages).values({
        projectId: project.id,
        role: "assistant",
        content: queryResult.resultText,
      });
    }

    // See the comment above the failure branch: record the terminal event
    // before the status flip, not after.
    await recorder.record("done", { status: "done", summary: queryResult.resultText });
    await updateRun(runId, {
      status: "done",
      inputTokens: queryResult.inputTokens,
      outputTokens: queryResult.outputTokens,
      durationMs: queryResult.durationMs,
      sandboxMs,
      error: null,
      finishedAt: new Date(),
    });
  } catch (error) {
    sandboxMs = sandboxMs || Date.now() - sandboxStartedAt;
    const message = error instanceof Error ? error.message : String(error);
    await recorder.record("error", { message });
    await recorder.record("done", { status: "failed" });
    await updateRun(runId, { status: "failed", sandboxMs, error: message, finishedAt: new Date() });
  } finally {
    if (sandboxHandle) {
      const handle = sandboxHandle;
      await destroySandbox(handle).catch((destroyError: unknown) => {
        console.error(`[worker] failed to destroy sandbox for run ${runId}:`, destroyError);
      });
    }
  }
}
