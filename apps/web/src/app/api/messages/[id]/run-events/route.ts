import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { agentRuns, getDb, messages, projects } from "@atoms/db";
import { getRunEvents } from "@/lib/run-events";
import { createClient } from "@/lib/supabase/server";

type RouteContext = {
  params: Promise<{ id: string }>;
};

/**
 * Read-only "message -> run -> events" history lookup (design.md §4,
 * implement.md M6). Used by a historical chat message's step timeline to
 * lazily fetch its full event history the first time the user expands it
 * (rather than the message list eagerly carrying every run's events, see
 * `listMessagesForProject`'s much lighter `runId`/`runStatus` fields).
 *
 * A message triggers at most one run: `agent_runs.trigger_message_id` is
 * only ever set once, at the moment `createAndEnqueueAgentRun` inserts the
 * row for a freshly-created message (see `apps/web/src/app/api/projects/
 * [slug]/messages/route.ts`'s POST handler) -- no code path re-triggers a
 * run for an already-existing message, so `findFirst` here is safe, not
 * just a convenient shortcut.
 */
export async function GET(_request: Request, context: RouteContext): Promise<NextResponse> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  const db = getDb();

  const message = await db.query.messages.findFirst({ where: eq(messages.id, id) });
  if (!message) {
    return NextResponse.json({ success: false, error: "Message not found" }, { status: 404 });
  }

  // Ownership check mirrors `GET /api/runs/[runId]/events`: a message's
  // project must belong to the requesting user, otherwise this leaks
  // another user's run history.
  const project = await db.query.projects.findFirst({ where: eq(projects.id, message.projectId) });
  if (!project || project.ownerId !== user.id) {
    return NextResponse.json({ success: false, error: "Message not found" }, { status: 404 });
  }

  const run = await db.query.agentRuns.findFirst({ where: eq(agentRuns.triggerMessageId, id) });
  if (!run) {
    return NextResponse.json({ success: true, run: null, events: [] });
  }

  const events = await getRunEvents(run.id);
  return NextResponse.json({
    success: true,
    run: { id: run.id, status: run.status },
    events,
  });
}
