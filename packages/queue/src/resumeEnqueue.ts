/**
 * Producer side of an agent-run *resume* (R3, 2026-07-15, design.md "R3:
 * Ask-user support"): enqueues a follow-up BullMQ job for a run this same
 * queue already processed once and left `status: "waiting_for_input"`
 * after the agent called `AskUserQuestion` (see `apps/worker/src/agent.ts`'s
 * `canUseTool`).
 *
 * Reuses the *same* `agent_runs` row -- no new row is inserted here, unlike
 * `createAndEnqueueAgentRun` -- so `run_events.seq` stays one unbroken
 * timeline across the pause (design.md "Why not a new `agent_runs` row per
 * resume"). Only the BullMQ job id is fresh: the original job (jobId =
 * `runId`) already completed, and reusing that same id for a new job could
 * collide with (or silently no-op against) BullMQ's own completed-job
 * bookkeeping for it.
 */
import { and, eq } from "drizzle-orm";
import type { Queue } from "bullmq";
import { agentRuns, getDb } from "@atoms/db";
import type { AgentRunJobData, AskUserAnswerPayload } from "@atoms/shared";

import { getAgentRunQueue } from "./enqueue";

export type EnqueueAgentRunResumeResult =
  | { success: true }
  | { success: false; error: string };

/**
 * Atomically claims a `waiting_for_input` run for resume, then enqueues a
 * resume job carrying the user's answer. Returns a discriminated result
 * rather than throwing for the expected "not waiting" case (a stale/
 * duplicate submission, e.g. a double-click), so the API route can surface
 * a clean 409/400 instead of a generic 500.
 *
 * Check-agent fix (2026-07-15): the original implementation did a plain
 * `SELECT` (`status === "waiting_for_input"`) followed by `queue.add`, with
 * nothing in between that changed the row's status -- `agent_runs.status`
 * only actually flips once a worker picks up the job and
 * `processAgentRun` gets around to its own `updateRun(..., { status:
 * "running" })` call, which happens *after* several `await`s. Two
 * concurrent submissions (double-click, or the same answer submitted from
 * two open tabs) could therefore both read `"waiting_for_input"` before
 * either write happened, and both would enqueue a resume job for the same
 * run -- worker `concurrency: 1` (see `apps/worker/src/runWorker.ts`)
 * prevents them from literally running at the same time, but the second
 * job would still get queued, would still eventually be picked up, and
 * `processAgentRun`'s own guard would reject it with a thrown error (an
 * uncaught BullMQ job failure) at that point -- confusing, and only
 * because this producer-side check didn't actually stop it from being
 * queued in the first place.
 *
 * Fixed here by making the check-and-claim a single atomic Postgres
 * statement: `UPDATE ... WHERE status = 'waiting_for_input'` can only ever
 * match (and flip) the row for one concurrent caller; the other's
 * `.returning()` comes back empty and it fails cleanly, before anything is
 * ever enqueued. The claim flips status straight to `"running"` (rather
 * than leaving it at `"waiting_for_input"` for `processAgentRun` to flip
 * later) since that is the status this row would be in for the entire
 * duration of the resumed run anyway.
 */
export async function enqueueAgentRunResume(
  runId: string,
  answer: AskUserAnswerPayload,
): Promise<EnqueueAgentRunResumeResult> {
  const db = getDb();

  const claimed = await db
    .update(agentRuns)
    .set({ status: "running" })
    .where(and(eq(agentRuns.id, runId), eq(agentRuns.status, "waiting_for_input")))
    .returning({ id: agentRuns.id });

  if (claimed.length === 0) {
    // Distinguish "doesn't exist" from "exists but already claimed/resumed
    // by someone else" for a clearer error message -- the atomic UPDATE
    // above can't itself tell these apart (0 rows either way).
    const run = await db.query.agentRuns.findFirst({ where: eq(agentRuns.id, runId) });
    if (!run) {
      return { success: false, error: "Run not found" };
    }
    return { success: false, error: `Run is not waiting for input (status: "${run.status}")` };
  }

  const queue: Queue<AgentRunJobData> = getAgentRunQueue();
  // Fresh, collision-proof job id (see doc comment above) -- `randomUUID()`
  // rather than e.g. `${runId}:resume` so a *second* resume of the same run
  // (a follow-up `AskUserQuestion` later in the same conversation) never
  // collides with the first resume's job id either.
  await queue.add(
    "process",
    { runId, resumeAnswer: answer },
    { jobId: `${runId}:resume:${crypto.randomUUID()}` },
  );

  return { success: true };
}
