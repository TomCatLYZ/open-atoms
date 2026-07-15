import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getProjectBySlugForOwner } from "@/lib/projects";
import { insertUserMessage, listMessagesForProject } from "@/lib/workbench";
import { sendMessageInputSchema } from "@/lib/validation";
import { createAndEnqueueAgentRun } from "@atoms/queue";

type RouteContext = {
  params: Promise<{ slug: string }>;
};

export async function GET(
  _request: Request,
  context: RouteContext,
): Promise<NextResponse> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json(
      { success: false, error: "Unauthorized" },
      { status: 401 },
    );
  }

  const { slug } = await context.params;
  const project = await getProjectBySlugForOwner(slug, user.id);
  if (!project) {
    return NextResponse.json(
      { success: false, error: "Project not found" },
      { status: 404 },
    );
  }

  const messages = await listMessagesForProject(project.id);
  return NextResponse.json({ success: true, messages });
}

/**
 * Sends a new chat message and enqueues an agent run for it (implement.md
 * M4). Reuses `@atoms/queue`'s `createAndEnqueueAgentRun` -- the same
 * producer entry point `apps/worker`'s own smoke test uses -- rather than
 * re-implementing the "insert `agent_runs` row, enqueue the BullMQ job"
 * sequence here.
 */
export async function POST(
  request: Request,
  context: RouteContext,
): Promise<NextResponse> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json(
      { success: false, error: "Unauthorized" },
      { status: 401 },
    );
  }

  const { slug } = await context.params;
  const project = await getProjectBySlugForOwner(slug, user.id);
  if (!project) {
    return NextResponse.json(
      { success: false, error: "Project not found" },
      { status: 404 },
    );
  }

  const body: unknown = await request.json().catch(() => undefined);
  const parseResult = sendMessageInputSchema.safeParse(body);
  if (!parseResult.success) {
    return NextResponse.json(
      {
        success: false,
        error: parseResult.error.issues[0]?.message ?? "Invalid input",
      },
      { status: 400 },
    );
  }

  const message = await insertUserMessage(project.id, parseResult.data.content);
  const run = await createAndEnqueueAgentRun({
    projectId: project.id,
    triggerMessageId: message.id,
  });

  return NextResponse.json({ success: true, message, run }, { status: 201 });
}
