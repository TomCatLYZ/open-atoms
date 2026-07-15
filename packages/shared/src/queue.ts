// Shared BullMQ queue/event wire types for agent runs (implement.md M3).
//
// Kept dependency-free (no `bullmq`/`ioredis` imports here) so both
// `apps/worker` (the queue consumer) and, later, `apps/web` (the producer --
// enqueues a run whenever a user sends a chat message, M4) can depend on
// `@atoms/shared` without pulling in a Redis client just for these
// constants/types.

import type { RunEventType } from "./types";

/** BullMQ queue name agent runs are enqueued on. */
export const AGENT_RUN_QUEUE_NAME = "agent-runs";

/**
 * Job payload enqueued for each agent run. Deliberately minimal: the worker
 * looks up the full `agent_runs`/`projects`/`messages` rows by id rather than
 * carrying denormalized data through the queue, so the database row (not the
 * job payload) is always the source of truth for a run's state.
 */
export type AgentRunJobData = {
  /** `agent_runs.id` of the (already-inserted, status="queued") run to process. */
  runId: string;
};

/**
 * Redis pub/sub channel a single run's `run_events` are published to as they
 * are persisted, for the SSE endpoint (M4) to relay to the browser without
 * polling Postgres. Mirrors (but is not a substitute for) the durable
 * `run_events` table row -- consumers that need history/replay should read
 * from Postgres; this channel is only a live-tail convenience.
 */
export function runEventsChannel(runId: string): string {
  return `atoms:run:${runId}:events`;
}

/** Message shape published on `runEventsChannel(runId)`. */
export type RunEventMessage = {
  runId: string;
  seq: number;
  type: RunEventType;
  payload: Record<string, unknown>;
  createdAt: string;
};
