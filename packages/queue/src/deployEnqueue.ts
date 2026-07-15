/**
 * Producer side of the deploy/publish queue (implement.md M5, design.md D5).
 * Mirrors `enqueue.ts`'s agent-run producer: inserts the `deployments` row
 * (status="pending", next version for the project) and enqueues the BullMQ
 * job in one call, so the database row is always the durable record of a
 * publish's existence.
 *
 * `apps/web`'s "publish" API route calls `createAndEnqueueDeployment`
 * directly (same reasoning as `createAndEnqueueAgentRun`: `apps/web` depends
 * on this lightweight package rather than the much heavier `apps/worker`).
 */
import { Queue } from "bullmq";
import { deployments, getDb, type Deployment } from "@atoms/db";
import { DEPLOY_QUEUE_NAME, isPostgresUniqueViolation, type DeployJobData } from "@atoms/shared";

import { createBullMqConnection } from "./redis";

let cachedQueue: Queue<DeployJobData> | undefined;

/** Lazily creates (and caches) the BullMQ queue producer connection. */
export function getDeployQueue(): Queue<DeployJobData> {
  if (!cachedQueue) {
    cachedQueue = new Queue<DeployJobData>(DEPLOY_QUEUE_NAME, {
      connection: createBullMqConnection(),
      defaultJobOptions: {
        // Same rationale as the agent-run queue: a failed publish should
        // surface as `status: "failed"`, not silently retry and spend more
        // sandbox budget -- retrying is a user-initiated new "Publish" click.
        attempts: 1,
        removeOnComplete: { age: 24 * 60 * 60 },
        removeOnFail: { age: 7 * 24 * 60 * 60 },
      },
    });
  }
  return cachedQueue;
}

const MAX_VERSION_ATTEMPTS = 5;

/**
 * Inserts the next `deployments` row for a project (version = latest + 1)
 * and enqueues its BullMQ build job. Retries with the next version on a
 * unique_violation race against a concurrent publish, same pattern as
 * `apps/web/src/lib/projects.ts`'s slug-uniqueness retry loop.
 */
export async function createAndEnqueueDeployment(projectId: string): Promise<Deployment> {
  const db = getDb();

  for (let attempt = 0; attempt < MAX_VERSION_ATTEMPTS; attempt++) {
    const latest = await db.query.deployments.findFirst({
      where: (table, { eq }) => eq(table.projectId, projectId),
      orderBy: (table, { desc }) => [desc(table.version)],
    });
    const version = (latest?.version ?? 0) + 1;
    // Path-safety: version is a locally-computed positive integer, never
    // user input, so this is safe to use directly as a Storage object path
    // segment (see `@atoms/sandbox`'s `deployments.ts`).
    const storagePrefix = `${projectId}/${version}`;

    try {
      const [deployment] = await db
        .insert(deployments)
        .values({ projectId, version, storagePrefix, status: "pending" })
        .returning();

      if (!deployment) {
        throw new Error("Failed to insert deployments row");
      }

      const queue = getDeployQueue();
      await queue.add("process", { deploymentId: deployment.id }, { jobId: deployment.id });

      return deployment;
    } catch (error) {
      if (!isPostgresUniqueViolation(error)) {
        throw error;
      }
      // Lost a race against a concurrent publish claiming the same version;
      // retry with the next one. (check-agent fix, 2026-07-15: this branch
      // used to be unreachable -- see `@atoms/shared`'s `dbErrors.ts` doc
      // comment for why the old inline `isUniqueViolation` never actually
      // matched a Drizzle-wrapped error.)
    }
  }

  throw new Error("Could not allocate a unique deployment version, please try again");
}
