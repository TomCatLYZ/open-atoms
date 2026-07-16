import { NextResponse } from "next/server";
import { and, eq, inArray } from "drizzle-orm";
import { agentRuns, getDb, projects } from "@atoms/db";
import { createClient } from "@/lib/supabase/server";
import { getProjectBySlugForOwner } from "@/lib/projects";
import { getProjectFileContent, updateProjectFileContent } from "@/lib/snapshot-files";
import { updateProjectFileInputSchema } from "@/lib/validation";

type RouteContext = {
  params: Promise<{ slug: string }>;
};

/** Read-only single-file content from the latest snapshot (implement.md M4 "代码视图"). */
export async function GET(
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

  const path = new URL(request.url).searchParams.get("path");
  if (!path) {
    return NextResponse.json(
      { success: false, error: "Missing 'path' query parameter" },
      { status: 400 },
    );
  }

  const file = await getProjectFileContent(project.id, path);
  if (!file) {
    return NextResponse.json(
      { success: false, error: "File not found" },
      { status: 404 },
    );
  }

  return NextResponse.json({ success: true, ...file });
}

const ACTIVE_RUN_STATUSES = ["queued", "running", "waiting_for_input"] as const;

/** Saves one owner-controlled text file into the project's authoritative snapshot. */
export async function PUT(request: Request, context: RouteContext): Promise<NextResponse> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }

  const { slug } = await context.params;
  const project = await getProjectBySlugForOwner(slug, user.id);
  if (!project) {
    return NextResponse.json({ success: false, error: "Project not found" }, { status: 404 });
  }

  const body: unknown = await request.json().catch(() => undefined);
  const parsed = updateProjectFileInputSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: "Invalid file update" }, { status: 400 });
  }

  const db = getDb();
  const activeRun = await db.query.agentRuns.findFirst({
    where: and(eq(agentRuns.projectId, project.id), inArray(agentRuns.status, ACTIVE_RUN_STATUSES)),
  });
  if (activeRun) {
    return NextResponse.json(
      { success: false, error: "Wait for the current agent run to finish before saving code" },
      { status: 409 },
    );
  }

  const result = await updateProjectFileContent(project.id, parsed.data.path, parsed.data.content);
  if (!result.success) {
    const error = result.reason === "missing_snapshot"
      ? "No saved project code is available yet"
      : result.reason === "not_found"
        ? "File not found"
        : "This file cannot be edited";
    return NextResponse.json({ success: false, error }, { status: 400 });
  }

  // A snapshot write makes any reusable sandbox stale. Do not resume it for
  // a later run/publish or it could overwrite the owner's saved source.
  await db
    .update(projects)
    .set({ activeSandboxId: null, sandboxLastUsedAt: null, updatedAt: new Date() })
    .where(eq(projects.id, project.id));

  return NextResponse.json({ success: true });
}
