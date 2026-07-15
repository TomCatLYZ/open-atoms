/**
 * BullMQ worker consumer for the deploy/publish queue (implement.md M5):
 * pulls deploy jobs off the queue and drives them via `processDeployment`.
 * Mirrors `runWorker.ts`'s agent-run consumer -- kept as a second `Worker`
 * instance in the same `apps/worker` process (started alongside the agent-run
 * worker in `index.ts`) rather than a separate process, per implement.md M5's
 * instruction to reuse the existing BullMQ/worker infrastructure.
 */
import { Worker, type Job } from "bullmq";
import { and, eq, notInArray } from "drizzle-orm";
import { deployments, getDb } from "@atoms/db";
import { createBullMqConnection } from "@atoms/queue";
import { DEPLOY_QUEUE_NAME, type DeployJobData } from "@atoms/shared";

import { processDeployment } from "./processDeploy";

/** Statuses `processDeployment` itself never leaves a deployment in once it's done handling it. */
const TERMINAL_STATUSES = ["published", "failed"] as const;

export type StartedDeployWorker = {
  worker: Worker<DeployJobData>;
  close: () => Promise<void>;
};

/** Starts the BullMQ worker that consumes the deploy queue. Runs one build at a time (see `concurrency`). */
export function startDeployWorker(options: { concurrency?: number } = {}): StartedDeployWorker {
  const worker = new Worker<DeployJobData>(
    DEPLOY_QUEUE_NAME,
    async (job: Job<DeployJobData>) => {
      await processDeployment(job.data.deploymentId);
    },
    {
      connection: createBullMqConnection(),
      concurrency: options.concurrency ?? 1,
    },
  );

  worker.on("failed", (job, error) => {
    const deploymentId = job?.data.deploymentId;
    console.error(`[worker] deploy job ${job?.id ?? "?"} (deployment ${deploymentId ?? "?"}) failed:`, error);
    if (!deploymentId) {
      return;
    }
    // Same safety net as `runWorker.ts`'s: `processDeployment` normally
    // catches its own failures and records `status: "failed"` itself, but an
    // error escaping before its own try/catch starts (e.g. the first DB
    // read) would otherwise leave the row stuck non-terminal forever, since
    // `attempts: 1` means BullMQ never retries it.
    const db = getDb();
    const message = error instanceof Error ? error.message : String(error);
    db.update(deployments)
      .set({ status: "failed", error: message })
      .where(and(eq(deployments.id, deploymentId), notInArray(deployments.status, [...TERMINAL_STATUSES])))
      .catch((updateError: unknown) => {
        console.error(`[worker] failed to mark deployment ${deploymentId} as failed after an uncaught error:`, updateError);
      });
  });
  worker.on("error", (error) => {
    console.error("[worker] BullMQ deploy worker error:", error);
  });

  return {
    worker,
    close: async () => {
      await worker.close();
    },
  };
}
