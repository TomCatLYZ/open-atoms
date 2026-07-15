#!/usr/bin/env tsx
/**
 * End-to-end smoke test for @atoms/worker (implement.md M3):
 *
 *   insert a project + user message -> enqueue an agent run -> start the
 *   real BullMQ worker -> the worker drives a real Claude Agent SDK session
 *   (against MODEL_PROVIDER, default DeepSeek) against a real E2B sandbox ->
 *   wait for the run to reach a terminal status -> verify agent_runs/
 *   run_events bookkeeping and that the requested file actually exists in
 *   the persisted project snapshot.
 *
 * This makes real calls against the model provider API, the E2B API, and
 * Supabase (Postgres + Storage), and will incur real usage. Run with:
 *
 *   pnpm --filter @atoms/worker smoke
 */
import { randomUUID } from "node:crypto";

import { config } from "dotenv";
import type { AgentRun } from "@atoms/db";

// Plain Node script (via tsx), not Next.js -- load the monorepo's shared
// root `.env` explicitly (see `packages/sandbox/scripts/smoke.ts`).
config({ path: "../../.env" });

const { agentRuns, getDb, messages, projects, runEvents } = await import("@atoms/db");
const { eq } = await import("drizzle-orm");
const {
  createSandbox,
  deleteSnapshot,
  destroySandbox,
  buildSnapshotStorageKey,
  PROJECT_DIR,
  readFileFromSandbox,
  restoreSnapshotIntoSandbox,
} = await import("@atoms/sandbox");
const { createAndEnqueueAgentRun } = await import("../src/enqueue");
const { startAgentRunWorker } = await import("../src/runWorker");

const RUN_COMPLETION_TIMEOUT_MS = 8 * 60_000;
const RUN_COMPLETION_POLL_INTERVAL_MS = 3_000;

const EXPECTED_FILE = "hello.txt";
const EXPECTED_CONTENT = "hello world";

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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForRunCompletion(runId: string): Promise<AgentRun> {
  const db = getDb();
  const deadline = Date.now() + RUN_COMPLETION_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const run = await db.query.agentRuns.findFirst({ where: eq(agentRuns.id, runId) });
    if (run && (run.status === "done" || run.status === "failed" || run.status === "cancelled")) {
      return run;
    }
    process.stdout.write(`  ...run status: ${run?.status ?? "not found"}\n`);
    await sleep(RUN_COMPLETION_POLL_INTERVAL_MS);
  }
  throw new Error(`Run ${runId} did not reach a terminal status within ${RUN_COMPLETION_TIMEOUT_MS}ms`);
}

async function main(): Promise<void> {
  const db = getDb();
  const smokeSlug = `worker-smoke-${Date.now()}`;
  console.log(`Smoke test project slug: ${smokeSlug}`);

  const started = startAgentRunWorker();

  let projectId: string | undefined;
  let runId: string | undefined;

  try {
    await runPhase("insert project + user message, enqueue run", async () => {
      const [project] = await db
        .insert(projects)
        .values({ ownerId: randomUUID(), name: "Worker smoke test", slug: smokeSlug, status: "active" })
        .returning();
      if (!project) {
        throw new Error("Failed to insert smoke test project");
      }
      projectId = project.id;

      const [message] = await db
        .insert(messages)
        .values({
          projectId: project.id,
          role: "user",
          content: `Create a file named \`${EXPECTED_FILE}\` in the project root containing exactly the text \`${EXPECTED_CONTENT}\` (no other changes).`,
        })
        .returning();
      if (!message) {
        throw new Error("Failed to insert smoke test message");
      }

      const run = await createAndEnqueueAgentRun({ projectId: project.id, triggerMessageId: message.id });
      runId = run.id;
      return `project ${project.id}, run ${run.id}, provider ${run.provider}, model ${run.model}`;
    });

    if (!projectId || !runId) {
      throw new Error("Setup phase failed; aborting remaining phases");
    }
    const currentProjectId = projectId;
    const currentRunId = runId;

    let completedRun: AgentRun | undefined;
    await runPhase("wait for run to reach a terminal status", async () => {
      completedRun = await waitForRunCompletion(currentRunId);
      return `status=${completedRun.status}`;
    });

    await runPhase("agent_runs status is done", async () => {
      if (!completedRun) {
        throw new Error("no completed run recorded");
      }
      if (completedRun.status !== "done") {
        throw new Error(`expected status "done", got "${completedRun.status}" (error: ${completedRun.error ?? "none"})`);
      }
    });

    await runPhase("agent_runs has token/duration accounting", async () => {
      if (!completedRun) {
        throw new Error("no completed run recorded");
      }
      const { inputTokens, outputTokens, durationMs, sandboxMs } = completedRun;
      if (!(inputTokens > 0)) throw new Error(`expected inputTokens > 0, got ${inputTokens}`);
      if (!(outputTokens > 0)) throw new Error(`expected outputTokens > 0, got ${outputTokens}`);
      if (!(durationMs !== null && durationMs > 0)) throw new Error(`expected durationMs > 0, got ${durationMs}`);
      if (!(sandboxMs !== null && sandboxMs > 0)) throw new Error(`expected sandboxMs > 0, got ${sandboxMs}`);
      return `inputTokens=${inputTokens}, outputTokens=${outputTokens}, durationMs=${durationMs}, sandboxMs=${sandboxMs}`;
    });

    await runPhase("run_events were recorded", async () => {
      const events = await db.query.runEvents.findMany({
        where: eq(runEvents.runId, currentRunId),
        orderBy: (table, { asc }) => [asc(table.seq)],
      });
      if (events.length === 0) {
        throw new Error("expected at least one run_events row");
      }
      const hasDoneEvent = events.some((event) => event.type === "done");
      if (!hasDoneEvent) {
        throw new Error("expected a \"done\" run_events row");
      }
      const typeCounts = events.reduce<Record<string, number>>((acc, event) => {
        acc[event.type] = (acc[event.type] ?? 0) + 1;
        return acc;
      }, {});
      return `${events.length} events (${Object.entries(typeCounts)
        .map(([type, count]) => `${type}=${count}`)
        .join(", ")})`;
    });

    await runPhase(`sandbox actually created ${EXPECTED_FILE}`, async () => {
      const handle = await createSandbox({ metadata: { purpose: "worker-smoke-test-verify" } });
      try {
        const restore = await restoreSnapshotIntoSandbox(handle, currentProjectId);
        if (!restore.restored) {
          throw new Error("expected a snapshot to have been captured for the project");
        }
        const content = await readFileFromSandbox(handle, `${PROJECT_DIR}/${EXPECTED_FILE}`);
        if (content.trim() !== EXPECTED_CONTENT) {
          throw new Error(`expected "${EXPECTED_FILE}" to contain "${EXPECTED_CONTENT}", got: ${JSON.stringify(content)}`);
        }
        return `content: ${JSON.stringify(content.trim())}`;
      } finally {
        await destroySandbox(handle);
      }
    });
  } finally {
    console.log("\n[teardown] closing worker...");
    await started.close();

    if (projectId) {
      console.log("[teardown] deleting smoke test snapshot + project row...");
      await deleteSnapshot(buildSnapshotStorageKey(projectId)).catch((error: unknown) => {
        console.error("  (non-fatal) failed to delete snapshot:", error);
      });
      // Cascades to messages/agent_runs/run_events (see packages/db/src/schema.ts onDelete rules).
      await db.delete(projects).where(eq(projects.id, projectId)).catch((error: unknown) => {
        console.error("  (non-fatal) failed to delete project row:", error);
      });
    }
  }

  console.log("\n=== Smoke test summary ===");
  for (const result of results) {
    console.log(`${result.ok ? "PASS" : "FAIL"}  ${result.name}${result.detail ? ` -- ${result.detail}` : ""}`);
  }

  if (results.some((result) => !result.ok)) {
    process.exitCode = 1;
  }
}

main()
  .catch((error: unknown) => {
    console.error("Smoke test crashed:", error);
    process.exitCode = 1;
  })
  .finally(() => {
    // Force-exit: open Postgres/Redis/BullMQ handles would otherwise keep
    // the process alive.
    process.exit(process.exitCode ?? 0);
  });
