/**
 * Producer side of the agent-run queue (implement.md M3, moved here from
 * `apps/worker` in M4 so `apps/web` can call it directly -- see
 * `redis.ts`'s doc comment for why). Inserts the `agent_runs` row
 * (status="queued") and enqueues the BullMQ job in one call, so the
 * database row (not the job payload) is always the durable record of a
 * run's existence -- see `AgentRunJobData`'s doc comment in `@atoms/shared`.
 *
 * Both `apps/worker`'s smoke test and `apps/web`'s "send message" API route
 * (M4) call `createAndEnqueueAgentRun` whenever a chat message should
 * trigger a run.
 */
import { Queue } from "bullmq";
import { agentRuns, getDb, type AgentRun } from "@atoms/db";
import { AGENT_RUN_QUEUE_NAME, type AgentRunJobData, type ModelProvider } from "@atoms/shared";

import { resolveModelName, resolveModelProvider } from "./modelDefaults";
import { createBullMqConnection } from "./redis";

let cachedQueue: Queue<AgentRunJobData> | undefined;

/** Lazily creates (and caches) the BullMQ queue producer connection. */
export function getAgentRunQueue(): Queue<AgentRunJobData> {
  if (!cachedQueue) {
    cachedQueue = new Queue<AgentRunJobData>(AGENT_RUN_QUEUE_NAME, {
      connection: createBullMqConnection(),
      defaultJobOptions: {
        // A failed agent run should surface as `status: "failed"`, not
        // silently retry and spend more model/sandbox budget -- retries are
        // a user-initiated new run (new message), not a queue-level concern.
        attempts: 1,
        removeOnComplete: { age: 24 * 60 * 60 },
        removeOnFail: { age: 7 * 24 * 60 * 60 },
      },
    });
  }
  return cachedQueue;
}

export type CreateAndEnqueueAgentRunOptions = {
  projectId: string;
  triggerMessageId: string;
  /** Defaults to `resolveModelProvider()` (env `MODEL_PROVIDER`). */
  provider?: ModelProvider;
  /** Defaults to `resolveModelName()` (env `MODEL_NAME`). */
  model?: string;
};

/** Inserts the `agent_runs` row and enqueues its BullMQ job. */
export async function createAndEnqueueAgentRun(options: CreateAndEnqueueAgentRunOptions): Promise<AgentRun> {
  const db = getDb();
  const provider = options.provider ?? resolveModelProvider();
  const model = options.model ?? resolveModelName(provider);

  const [run] = await db
    .insert(agentRuns)
    .values({
      projectId: options.projectId,
      triggerMessageId: options.triggerMessageId,
      status: "queued",
      provider,
      model,
    })
    .returning();

  if (!run) {
    throw new Error("Failed to insert agent_runs row");
  }

  const queue = getAgentRunQueue();
  await queue.add("process", { runId: run.id }, { jobId: run.id });

  return run;
}
