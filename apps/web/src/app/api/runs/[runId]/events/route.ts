import { eq } from "drizzle-orm";
import { agentRuns, getDb, projects } from "@atoms/db";
import { createSubscriberConnection } from "@atoms/queue";
import { runEventsChannel, type RunEventMessage } from "@atoms/shared";
import { createClient } from "@/lib/supabase/server";

type RouteContext = {
  params: Promise<{ runId: string }>;
};

// Streaming SSE response: never statically optimize/cache this route.
export const dynamic = "force-dynamic";

const TERMINAL_STATUSES = new Set(["done", "failed", "cancelled"]);
const HEARTBEAT_INTERVAL_MS = 15_000;

function encodeEvent(event: RunEventMessage): string {
  // `id: <seq>` lets the browser's native `EventSource` auto-reconnect logic
  // send `Last-Event-ID` on a dropped connection, so a reconnect naturally
  // resumes from where it left off using the same "replay from Postgres,
  // then subscribe" logic below (implement.md M4).
  return `id: ${event.seq}\ndata: ${JSON.stringify(event)}\n\n`;
}

/**
 * Streams a single agent run's `run_events` to the browser (design.md D1/D4,
 * implement.md M4). On connect (or reconnect), first replays every stored
 * `run_events` row after the client's last-seen `seq` (from `Last-Event-ID`,
 * defaulting to 0 on a fresh connection) straight from Postgres -- the
 * durable source of truth -- then subscribes to the run's Redis pub/sub
 * channel for anything published after that. A run_events row is only ever
 * forwarded once seq comparison guarantees no gap and no duplicate even
 * across the replay -> subscribe -> catch-up handoff.
 */
export async function GET(request: Request, context: RouteContext): Promise<Response> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return new Response("Unauthorized", { status: 401 });
  }

  const { runId } = await context.params;
  const db = getDb();

  const run = await db.query.agentRuns.findFirst({ where: eq(agentRuns.id, runId) });
  if (!run) {
    return new Response("Run not found", { status: 404 });
  }
  const project = await db.query.projects.findFirst({ where: eq(projects.id, run.projectId) });
  if (!project || project.ownerId !== user.id) {
    return new Response("Not found", { status: 404 });
  }

  const lastEventIdHeader = request.headers.get("last-event-id");
  const parsedLastEventId = lastEventIdHeader ? Number.parseInt(lastEventIdHeader, 10) : 0;
  const startSeq = Number.isFinite(parsedLastEventId) && parsedLastEventId >= 0 ? parsedLastEventId : 0;

  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let lastSeq = startSeq;
      let closed = false;
      // Held in a single mutable object (rather than separate `let`
      // bindings) since each is only ever assigned once in this function's
      // control flow -- `eslint`'s `prefer-const` rightly flags standalone
      // `let`s like that, but neither can be a `const` on its own given they
      // start unset and are conditionally never assigned (e.g. an already-
      // terminal run never subscribes).
      const resources: {
        subscriber?: ReturnType<typeof createSubscriberConnection>;
        heartbeat?: ReturnType<typeof setInterval>;
      } = {};

      function finish(): void {
        if (closed) {
          return;
        }
        closed = true;
        if (resources.heartbeat) {
          clearInterval(resources.heartbeat);
        }
        if (resources.subscriber) {
          resources.subscriber.disconnect();
        }
        try {
          controller.close();
        } catch {
          // Already closed (e.g. client disconnected first); nothing to do.
        }
      }

      // Only ever emits an event once, in seq order, regardless of whether
      // it came from the Postgres replay/catch-up queries or the live
      // pub/sub subscription below -- both call this same (synchronous)
      // function, so there is no await between the seq comparison and the
      // update that could let a duplicate slip through.
      function emit(event: RunEventMessage): void {
        if (closed || event.seq <= lastSeq) {
          return;
        }
        lastSeq = event.seq;
        controller.enqueue(encoder.encode(encodeEvent(event)));
        if (event.type === "done") {
          finish();
        }
      }

      async function loadEventsAfter(seq: number): Promise<RunEventMessage[]> {
        const rows = await db.query.runEvents.findMany({
          where: (table, { and, eq: eqOp, gt: gtOp }) => and(eqOp(table.runId, runId), gtOp(table.seq, seq)),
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

      request.signal.addEventListener("abort", finish);

      // 1. Replay stored history.
      for (const event of await loadEventsAfter(lastSeq)) {
        emit(event);
      }
      if (closed) {
        return;
      }

      // 2. If the run has already reached a terminal status, there is
      // nothing further to stream -- close immediately rather than
      // subscribing to a channel nothing will ever publish to again.
      const currentRun = await db.query.agentRuns.findFirst({ where: eq(agentRuns.id, runId) });
      if (currentRun && TERMINAL_STATUSES.has(currentRun.status)) {
        finish();
        return;
      }

      // 3. Subscribe for live events.
      const subscriber = createSubscriberConnection();
      resources.subscriber = subscriber;
      subscriber.on("message", (_channel: string, message: string) => {
        try {
          const parsed = JSON.parse(message) as RunEventMessage;
          emit(parsed);
        } catch (error) {
          console.error(`[sse] failed to parse run event message for run ${runId}:`, error);
        }
      });
      await subscriber.subscribe(runEventsChannel(runId));
      if (closed) {
        return;
      }

      // 4. Catch up on anything written between steps 1 and 3.
      for (const event of await loadEventsAfter(lastSeq)) {
        emit(event);
      }
      if (closed) {
        return;
      }

      resources.heartbeat = setInterval(() => {
        if (!closed) {
          controller.enqueue(encoder.encode(": heartbeat\n\n"));
        }
      }, HEARTBEAT_INTERVAL_MS);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
