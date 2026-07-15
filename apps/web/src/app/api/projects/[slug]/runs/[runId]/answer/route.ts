import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { agentRuns, getDb } from "@atoms/db";
import { enqueueAgentRunResume } from "@atoms/queue";
import { validateAskUserAnswer } from "@/lib/ask-user-answers";
import { getProjectBySlugForOwner } from "@/lib/projects";
import { answerQuestionInputSchema } from "@/lib/validation";
import { createClient } from "@/lib/supabase/server";

type RouteContext = {
  params: Promise<{ slug: string; runId: string }>;
};

/**
 * Submits the user's answer to a paused (`status: "waiting_for_input"`)
 * run's `AskUserQuestion` call (R3, 2026-07-15, design.md "New API route").
 * Mirrors the auth/ownership pattern in
 * `apps/web/src/app/api/projects/[slug]/deployments/route.ts`: validates
 * the run belongs to the caller's project, that it's actually waiting, and
 * that the submitted answer matches the persisted question's option set,
 * then enqueues a resume job (same `agent_runs` row, no new run).
 */
export async function POST(request: Request, context: RouteContext): Promise<NextResponse> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }

  const { slug, runId } = await context.params;
  const project = await getProjectBySlugForOwner(slug, user.id);
  if (!project) {
    return NextResponse.json({ success: false, error: "Project not found" }, { status: 404 });
  }

  const db = getDb();
  const run = await db.query.agentRuns.findFirst({ where: eq(agentRuns.id, runId) });
  if (!run || run.projectId !== project.id) {
    return NextResponse.json({ success: false, error: "Run not found" }, { status: 404 });
  }
  if (run.status !== "waiting_for_input") {
    return NextResponse.json(
      { success: false, error: `Run is not waiting for input (status: "${run.status}")` },
      { status: 409 },
    );
  }

  const body: unknown = await request.json().catch(() => undefined);
  const parseResult = answerQuestionInputSchema.safeParse(body);
  if (!parseResult.success) {
    return NextResponse.json(
      { success: false, error: parseResult.error.issues[0]?.message ?? "Invalid input" },
      { status: 400 },
    );
  }

  const validation = await validateAskUserAnswer(runId, parseResult.data.answers);
  if (!validation.success) {
    return NextResponse.json({ success: false, error: validation.error }, { status: 400 });
  }

  const result = await enqueueAgentRunResume(runId, validation.answer);
  if (!result.success) {
    return NextResponse.json({ success: false, error: result.error }, { status: 409 });
  }

  return NextResponse.json({ success: true }, { status: 202 });
}
