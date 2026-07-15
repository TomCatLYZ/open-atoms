import { getDb } from "@atoms/db";
import type { RunEventMessage } from "@atoms/shared";

/**
 * Loads a run's `run_events` rows in `seq` ascending order, mapped to the
 * wire `RunEventMessage` shape used by the SSE route and by historical
 * run-step lookups (design.md §4, implement.md M1).
 *
 * - `afterSeq` omitted: returns *all* events for the run (used by the
 *   historical "message -> run -> events" read path, implement.md M6).
 * - `afterSeq` provided: returns only events with `seq > afterSeq` (used by
 *   the SSE route's replay/catch-up queries, matching the previous local
 *   `loadEventsAfter` closure's behavior exactly -- including when
 *   `afterSeq` is `0`, which still filters via `gt`, not "all events").
 */
export async function getRunEvents(runId: string, afterSeq?: number): Promise<RunEventMessage[]> {
  const db = getDb();
  const rows = await db.query.runEvents.findMany({
    where:
      afterSeq === undefined
        ? (table, { eq: eqOp }) => eqOp(table.runId, runId)
        : (table, { and, eq: eqOp, gt: gtOp }) => and(eqOp(table.runId, runId), gtOp(table.seq, afterSeq)),
    orderBy: (table, { asc }) => [asc(table.seq)],
  });
  return rows.map((row) => ({
    runId,
    seq: row.seq,
    type: row.type,
    payload: row.payload as Record<string, unknown>,
    createdAt: row.createdAt.toISOString(),
  }));
}
