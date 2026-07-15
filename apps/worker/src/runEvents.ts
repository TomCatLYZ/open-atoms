/**
 * Persists `run_events` rows (implement.md M3: "run_events 落库") and
 * mirrors each one onto the run's Redis pub/sub channel (design.md D1) so a
 * future SSE endpoint (M4) can relay live progress without polling Postgres.
 *
 * Postgres is the durable source of truth; a failed pub/sub publish is
 * logged and swallowed rather than failing the run.
 */
import { getDb, runEvents as runEventsTable } from "@atoms/db";
import { runEventsChannel, type RunEventMessage, type RunEventType } from "@atoms/shared";
import type IORedis from "ioredis";

export type RunEventRecorder = {
  /** Persists and publishes the next `run_events` row for this run, in call order. */
  record: (type: RunEventType, payload: Record<string, unknown>) => Promise<void>;
};

/** Creates a recorder that assigns strictly increasing `seq` values for a single run. */
export function createRunEventRecorder(runId: string, publisher: IORedis): RunEventRecorder {
  const db = getDb();
  let seq = 0;

  return {
    async record(type, payload) {
      // Assigned synchronously (before the first `await` below) so
      // concurrent callers -- e.g. two sandbox tool calls awaited out of
      // call order -- still get seq values matching invocation order, even
      // though their inserts may land in Postgres in a different order.
      seq += 1;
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
