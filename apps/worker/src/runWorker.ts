/**
 * BullMQ worker consumer (implement.md M3): pulls agent-run jobs off the
 * queue and drives them via `processAgentRun`.
 */
import { Worker, type Job } from "bullmq";
import { and, eq, notInArray } from "drizzle-orm";
import { agentRuns, getDb } from "@atoms/db";
import { createBullMqConnection, createPublisherConnection } from "@atoms/queue";
import { AGENT_RUN_QUEUE_NAME, type AgentRunJobData } from "@atoms/shared";
import type IORedis from "ioredis";

import { processAgentRun } from "./processRun";

/** Statuses `processAgentRun` itself never leaves a run in once it's done handling it. */
const TERMINAL_STATUSES = ["done", "failed", "cancelled"] as const;

export type StartedWorker = {
  worker: Worker<AgentRunJobData>;
  publisher: IORedis;
  close: () => Promise<void>;
};

/** Starts the BullMQ worker that consumes the agent-run queue. Runs one job at a time (see `concurrency`). */
export function startAgentRunWorker(options: { concurrency?: number } = {}): StartedWorker {
  const publisher = createPublisherConnection();

  const worker = new Worker<AgentRunJobData>(
    AGENT_RUN_QUEUE_NAME,
    async (job: Job<AgentRunJobData>) => {
      await processAgentRun(job.data.runId, publisher, job.data.resumeAnswer);
    },
    {
      connection: createBullMqConnection(),
      concurrency: options.concurrency ?? 1,
    },
  );

  worker.on("failed", (job, error) => {
    const runId = job?.data.runId;
    console.error(`[worker] job ${job?.id ?? "?"} (run ${runId ?? "?"}) failed:`, error);
    if (!runId) {
      return;
    }
    // Safety net (found during this check's own real-run verification, an
    // unrelated transient Postgres connect timeout): `processAgentRun`
    // normally catches its own failures and records `status: "failed"` on
    // the `agent_runs` row itself, but an error thrown before its own
    // try/catch even starts (e.g. the very first DB read to load the run)
    // escapes uncaught. `defaultJobOptions.attempts: 1` (`@atoms/queue`
    // `enqueue.ts`) means BullMQ will never retry such a job, so without
    // this the run would stay `queued`/`running` forever with nothing to
    // tell the UI it is dead. Best-effort, and only touches rows still in a
    // non-terminal status so it never clobbers an outcome `processAgentRun`
    // already recorded itself.
    const db = getDb();
    const message = error instanceof Error ? error.message : String(error);
    db.update(agentRuns)
      .set({ status: "failed", error: message, finishedAt: new Date() })
      .where(and(eq(agentRuns.id, runId), notInArray(agentRuns.status, [...TERMINAL_STATUSES])))
      .catch((updateError: unknown) => {
        console.error(`[worker] failed to mark run ${runId} as failed after an uncaught error:`, updateError);
      });
  });
  worker.on("error", (error) => {
    console.error("[worker] BullMQ worker error:", error);
  });

  return {
    worker,
    publisher,
    close: async () => {
      await worker.close();
      publisher.disconnect();
    },
  };
}
