import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getProjectBySlugForOwner } from "@/lib/projects";
import { getProjectFileContent } from "@/lib/snapshot-files";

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
