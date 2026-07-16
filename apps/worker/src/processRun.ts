/**
 * Processes a single agent run end-to-end (implement.md M3): loads the
 * `agent_runs`/`projects`/`messages` rows, drives the run state machine
 * (queued -> running -> done/failed), manages the run's sandbox lifecycle
 * (design.md D3), and records `run_events` + token/duration accounting.
 */
import { and, desc, eq, isNotNull, lt, ne } from "drizzle-orm";
import { agentRuns, getDb, messages, projects, runEvents as runEventsTable } from "@atoms/db";
import type { AgentRunStatus, AskUserAnswerPayload, AskUserQuestionPayload } from "@atoms/shared";
import {
  captureSandboxSnapshot,
  createSandbox,
  execInSandbox,
  PROJECT_DIR,
  resolveTemplateSourceDir,
  restoreSnapshotIntoSandbox,
  seedSandboxDirectory,
  type SandboxHandle,
} from "@atoms/sandbox";
import type IORedis from "ioredis";

import { runAgentQuery, type AskUserQuestionEvent } from "./agent";
import { parseModelProvider, resolveMaxTurns, resolveProviderEnv, resolveRunTimeoutMs } from "./config";
import { buildResumeAnswerPrompt, buildRunPrompt } from "./prompt";
import {
  discoverAndRecordSupabaseMigrations,
  loadProjectSupabaseConnection,
  writeGeneratedAppSupabaseEnvFile,
} from "./projectSupabase";
import { createRunEventRecorder } from "./runEvents";
import {
  cleanupIdleProjectSandboxes,
  markProjectSandboxUsed,
  resolveSandboxIdleTimeoutMs,
  tryResumeProjectSandbox,
} from "./sandboxLifecycle";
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
  previewUrl: string | null;
  /** The SDK's resumable session id (R3, 2026-07-15) -- see `agent.ts`'s `onSessionInit`. */
  sdkSessionId: string | null;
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
 *
 * `resumeAnswer` (R3, 2026-07-15): when set, this call is a *resume* of a
 * run this same function previously left `status: "waiting_for_input"`
 * after the agent called `AskUserQuestion` -- see `agent.ts`'s
 * `canUseTool`. Reuses the same `agent_runs` row (design.md "Why not a new
 * `agent_runs` row per resume") rather than a fresh one, so `run_events.seq`
 * stays one unbroken timeline across the pause.
 */
export async function processAgentRun(
  runId: string,
  publisher: IORedis,
  resumeAnswer?: AskUserAnswerPayload,
): Promise<void> {
  const db = getDb();
  const recorder = createRunEventRecorder(runId, publisher);

  const run = await db.query.agentRuns.findFirst({ where: eq(agentRuns.id, runId) });
  if (!run) {
    throw new Error(`agent_runs row not found: ${runId}`);
  }

  const isResume = resumeAnswer !== undefined;
  // Check-agent fix (2026-07-15): this used to require `run.status ===
  // "waiting_for_input"` here, but `packages/queue/src/resumeEnqueue.ts`'s
  // own TOCTOU fix now atomically flips `status` to `"running"` as part of
  // *claiming* the resume, before the job is even enqueued -- so by the
  // time this function loads the row, a legitimate resume's status is
  // already `"running"`, not `"waiting_for_input"`. What this guard should
  // actually catch is a genuinely stale/duplicate job reaching a run that
  // has already terminally finished by some other path (defense in depth;
  // the atomic claim should make this unreachable in practice).
  if (isResume && (run.status === "done" || run.status === "failed" || run.status === "cancelled")) {
    throw new Error(
      `resume requested for run ${runId} but its status is already terminal ("${run.status}") -- stale/duplicate resume job?`,
    );
  }

  // Make first-run progress visible before the slower project lookup,
  // sandbox resume/create, and dependency installation stages. The normal
  // recorder path makes this durable for SSE replay as well as live clients.
  await recorder.record("thought", { text: "Preparing a secure workspace for this request.", thinking: true });

  const project = await db.query.projects.findFirst({ where: eq(projects.id, run.projectId) });
  if (!project) {
    throw new Error(`projects row not found (project ${run.projectId}) for run ${runId}`);
  }
  const projectSupabaseConnection = await loadProjectSupabaseConnection(project.id);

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

  // Only needed for the resume path (building the new user-turn prompt from
  // "what was asked" + "what the user answered", see `buildResumeAnswerPrompt`
  // -- the persisted `ask_user_question` row this same run wrote just before
  // it paused (`agent.ts`'s `onAskUserQuestion` callback below).
  const lastQuestionEvent = isResume
    ? await db.query.runEvents.findFirst({
        where: and(eq(runEventsTable.runId, runId), eq(runEventsTable.type, "ask_user_question")),
        orderBy: [desc(runEventsTable.seq)],
      })
    : undefined;
  if (isResume && !lastQuestionEvent) {
    throw new Error(`resume requested for run ${runId} but no "ask_user_question" run_event was found to answer`);
  }

  // Most recent *other* run for this project that actually captured a
  // preview URL, if any -- used below to decide whether this run should
  // start from it (real bug found during this fix's own verification: with
  // sandbox reuse, the agent sometimes judges Vite's HMR already reflects a
  // small change and skips calling `expose_port` again; without carrying
  // the URL forward, the UI would go blank even though the app is still
  // live at the old URL). Deliberately the most recent run *with* a
  // preview URL, not just the immediately preceding run -- several runs in
  // a row may each skip `expose_port`, and each should still be able to
  // fall back to the last URL that was genuinely confirmed working.
  const previousRunWithPreview = await db.query.agentRuns.findFirst({
    where: and(eq(agentRuns.projectId, project.id), ne(agentRuns.id, runId), isNotNull(agentRuns.previewUrl)),
    orderBy: (table, { desc }) => [desc(table.createdAt)],
  });

  // Best-effort: reclaim any project's sandbox (including this one, if it
  // happened to go idle before this run started) that has been idle too
  // long (design.md D3 "空闲超时自动销毁", see `sandboxLifecycle.ts`). Never
  // let a cleanup hiccup fail the run it happens to run alongside.
  await cleanupIdleProjectSandboxes().catch((error: unknown) => {
    console.error("[worker] idle sandbox cleanup pass failed:", error);
  });

  await updateRun(runId, { status: "running" });

  let sandboxHandle: SandboxHandle | undefined;
  const sandboxStartedAt = Date.now();
  let sandboxMs = 0;

  try {
    // Sandboxes are scoped to the *project*, not a single run (fix for the
    // M4 known limitation, design.md D3): try to resume the project's
    // existing sandbox first so consecutive runs reuse the same live dev
    // server/preview instead of always paying for a fresh cold start and
    // orphaning the previous run's preview URL.
    const resumedHandle = await tryResumeProjectSandbox(project);
    const resumedExistingSandbox = Boolean(resumedHandle);
    sandboxHandle =
      resumedHandle ??
      (await createSandbox({
        metadata: { projectId: project.id, runId },
        timeoutMs: resolveSandboxIdleTimeoutMs(),
      }));

    // Persist immediately, before doing anything else with the sandbox: if
    // something throws further down (agent crash, DB hiccup, etc.) this
    // sandbox is still tracked for the next run to try to resume, and for
    // `cleanupIdleProjectSandboxes` to eventually reclaim -- instead of
    // silently leaking an E2B sandbox nothing will ever destroy.
    await markProjectSandboxUsed(project.id, sandboxHandle.sandboxId);

    // Seed this run's starting `preview_url`: when we resumed the project's
    // existing sandbox, its dev server (and therefore the previous run's
    // preview URL) is likely still serving even before the agent does
    // anything this run, so carry it forward rather than blanking the UI
    // until/unless the agent calls `expose_port` again this run. A freshly
    // created sandbox has no working preview yet -- that URL is genuinely
    // dead, so start from null there.
    await updateRun(runId, {
      previewUrl: resumedExistingSandbox ? (previousRunWithPreview?.previewUrl ?? null) : null,
    });

    if (!resumedExistingSandbox) {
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
      onExposePort: async (_port, url) => {
        await updateRun(runId, { previewUrl: url });
      },
    });

    // Resume path (R3, 2026-07-15): persist the audit-trail `ask_user_answer`
    // row now, when the resume actually starts running (not when the API
    // route enqueued it, per implement.md), symmetric with how `ask_user_question`
    // is recorded the moment the pause happens below.
    if (isResume && resumeAnswer) {
      await recorder.record("ask_user_answer", { toolUseId: resumeAnswer.toolUseId, answers: resumeAnswer.answers });
    }

    const abortController = new AbortController();
    const timeoutHandle = setTimeout(() => abortController.abort(), resolveRunTimeoutMs());

    const prompt =
      isResume && resumeAnswer && lastQuestionEvent
        ? buildResumeAnswerPrompt(lastQuestionEvent.payload as AskUserQuestionPayload, resumeAnswer)
        : buildRunPrompt({ history: priorMessages, instruction: triggerMessage.content, installFailure });

    let queryResult;
    try {
      queryResult = await runAgentQuery({
        prompt,
        systemPrompt: buildSystemPrompt(project, {
          hasUserSupabaseConnection: Boolean(projectSupabaseConnection),
        }),
        model: run.model,
        env: resolveProviderEnv(parseModelProvider(run.provider)),
        mcpServer,
        maxTurns: resolveMaxTurns(),
        abortController,
        recorder,
        resume: isResume ? (run.sdkSessionId ?? undefined) : undefined,
        onSessionInit: async (sessionId) => {
          await updateRun(runId, { sdkSessionId: sessionId });
        },
        onAskUserQuestion: async (event: AskUserQuestionEvent) => {
          await recorder.record("ask_user_question", { toolUseId: event.toolUseId, questions: event.questions });
          await updateRun(runId, {
            status: "waiting_for_input",
            ...(event.sessionId ? { sdkSessionId: event.sessionId } : {}),
          });
        },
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
      await discoverAndRecordSupabaseMigrations(sandboxHandle, project.id);
    } catch (captureError) {
      console.error(`[worker] failed to capture snapshot for project ${project.id} (run ${runId}):`, captureError);
    }

    // Refresh the idle-timeout clock now that the run has actually finished
    // using the sandbox (see `sandboxLifecycle.ts`) -- this run's own work is
    // done, but the sandbox itself (and its live dev server/preview URL)
    // stays alive for reuse by the next run, or until it goes idle.
    await markProjectSandboxUsed(project.id, sandboxHandle.sandboxId).catch((error: unknown) => {
      console.error(`[worker] failed to refresh sandbox idle timestamp for project ${project.id}:`, error);
    });

    sandboxMs = Date.now() - sandboxStartedAt;

    if (queryResult.pausedForUserInput) {
      // Non-terminal outcome (R3, 2026-07-15): the `ask_user_question`
      // run_event and `agent_runs.status = "waiting_for_input"` were already
      // persisted synchronously inside `onAskUserQuestion` above, before the
      // query aborted -- this just records this call's own token/duration/
      // sandbox accounting without touching `status` again, and returns
      // without ever recording a `done` run_event (the run isn't done).
      await updateRun(runId, {
        inputTokens: queryResult.inputTokens,
        outputTokens: queryResult.outputTokens,
        durationMs: queryResult.durationMs,
        sandboxMs,
      });
      return;
    }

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
    // Deliberately no `finally`-block sandbox destruction here (fix for the
    // M4 known limitation, design.md D3): the sandbox is tracked per-project
    // via `markProjectSandboxUsed` above and reused by the next run, or
    // eventually reclaimed by `cleanupIdleProjectSandboxes` once genuinely
    // idle -- destroying it the instant a single run ends is exactly the bug
    // this fix addresses (it killed `agent_runs.preview_url` within seconds
    // of every run finishing).
  }
}
