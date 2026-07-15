/**
 * BullMQ worker consumer (implement.md M3): pulls agent-run jobs off the
 * queue and drives them via `processAgentRun`.
 */
import { Worker, type Job } from "bullmq";
import { AGENT_RUN_QUEUE_NAME, type AgentRunJobData } from "@atoms/shared";
import type IORedis from "ioredis";

import { processAgentRun } from "./processRun";
import { createBullMqConnection, createPublisherConnection } from "./redis";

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
      await processAgentRun(job.data.runId, publisher);
    },
    {
      connection: createBullMqConnection(),
      concurrency: options.concurrency ?? 1,
    },
  );

  worker.on("failed", (job, error) => {
    console.error(`[worker] job ${job?.id ?? "?"} (run ${job?.data.runId ?? "?"}) failed:`, error);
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
