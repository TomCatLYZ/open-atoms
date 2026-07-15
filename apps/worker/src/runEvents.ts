/**
 * Persists `run_events` rows (implement.md M3: "run_events 落库") and
 * mirrors each one onto the run's Redis pub/sub channel (design.md D1) so a
 * future SSE endpoint (M4) can relay live progress without polling Postgres.
 *
 * Postgres is the durable source of truth; a failed pub/sub publish is
 * logged and swallowed rather than failing the run.
 */
import { desc, eq } from "drizzle-orm";
import { getDb, runEvents as runEventsTable } from "@atoms/db";
import { runEventsChannel, type RunEventMessage, type RunEventType } from "@atoms/shared";
import type IORedis from "ioredis";

export type RunEventRecorder = {
  /** Persists and publishes the next `run_events` row for this run, in call order. */
  record: (type: RunEventType, payload: Record<string, unknown>) => Promise<void>;
};

/**
 * Creates a recorder that assigns strictly increasing `seq` values for a
 * single run.
 *
 * `processAgentRun` is invoked more than once per `agent_runs` row when a
 * run pauses on `AskUserQuestion` and is later resumed (R3, 2026-07-15,
 * design.md "Why not a new `agent_runs` row per resume") -- each invocation
 * calls this factory again, so `seq` cannot simply start at 0 every time
 * (it would collide with the earlier call's rows on `run_events`' unique
 * `(run_id, seq)` index). Instead, the starting value is looked up lazily,
 * once, from the highest `seq` already persisted for this `runId` -- 0 for
 * a genuinely fresh run, or wherever the paused run left off for a resume.
 * Lazy (not eagerly queried at factory-creation time) so a fresh run's very
 * first `record()` call doesn't pay for a query that will always return "no
 * rows" for the overwhelming majority of runs that never pause.
 */
export function createRunEventRecorder(runId: string, publisher: IORedis): RunEventRecorder {
  const db = getDb();
  let seq: number | undefined;
  // Cached so concurrent `record()` calls racing during initialization
  // share the same lookup (one query, not one per caller) and -- crucially
  // -- all resume from the same already-settled promise, whose
  // continuations run in call order (no further `await` between reading and
  // writing `seq` below), preserving the original ordering guarantee.
  let initPromise: Promise<number> | undefined;

  async function ensureSeqInitialized(): Promise<void> {
    if (seq !== undefined) {
      return;
    }
    if (!initPromise) {
      initPromise = db.query.runEvents
        .findFirst({
          where: eq(runEventsTable.runId, runId),
          orderBy: [desc(runEventsTable.seq)],
        })
        .then((lastEvent) => lastEvent?.seq ?? 0);
    }
    seq = await initPromise;
  }

  return {
    async record(type, payload) {
      await ensureSeqInitialized();
      // Assigned synchronously (before the first `await` below) so
      // concurrent callers -- e.g. two sandbox tool calls awaited out of
      // call order -- still get seq values matching invocation order, even
      // though their inserts may land in Postgres in a different order.
      seq = (seq ?? 0) + 1;
      const currentSeq = seq;

      await db.insert(runEventsTable).values({
        runId,
        seq: currentSeq,
        type,
        payload,
      });

      const message: RunEventMessage = {
        runId,
        seq: currentSeq,
        type,
        payload,
        createdAt: new Date().toISOString(),
      };
      try {
        await publisher.publish(runEventsChannel(runId), JSON.stringify(message));
      } catch (error) {
        console.error(`[worker] failed to publish run event (run ${runId}, seq ${currentSeq}):`, error);
      }
    },
  };
}
