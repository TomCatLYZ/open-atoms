// Shared BullMQ queue/event wire types for agent runs (implement.md M3).
//
// Kept dependency-free (no `bullmq`/`ioredis` imports here) so both
// `apps/worker` (the queue consumer) and, later, `apps/web` (the producer --
// enqueues a run whenever a user sends a chat message, M4) can depend on
// `@atoms/shared` without pulling in a Redis client just for these
// constants/types.

import type { AskUserAnswerPayload } from "./askUser";
import type { RunEventType } from "./types";

/** BullMQ queue name agent runs are enqueued on. */
export const AGENT_RUN_QUEUE_NAME = "agent-runs";

/**
 * Job payload enqueued for each agent run. Deliberately minimal: the worker
 * looks up the full `agent_runs`/`projects`/`messages` rows by id rather than
 * carrying denormalized data through the queue, so the database row (not the
 * job payload) is always the source of truth for a run's state.
 *
 * `resumeAnswer` is the one exception (R3, 2026-07-15): when set, this job
 * is a *resume* of an existing `waiting_for_input` run (same `agent_runs`
 * row, a fresh BullMQ job id -- see `enqueueAgentRunResume`), carrying the
 * user's just-submitted answer so `processAgentRun` can persist the
 * `ask_user_answer` run_event and fold the answer into the resumed
 * conversation's next prompt. BullMQ persists job data durably in Redis
 * alongside the job itself, so this doesn't reintroduce a "job payload as
 * the only copy" risk the doc comment above warns about.
 */
export type AgentRunJobData = {
  /** `agent_runs.id` of the run to process (already `queued`, or already `waiting_for_input` for a resume job). */
  runId: string;
  resumeAnswer?: AskUserAnswerPayload;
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
