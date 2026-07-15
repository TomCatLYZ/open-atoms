import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getProjectBySlugForOwner } from "@/lib/projects";
import { getProjectFileTree } from "@/lib/snapshot-files";

type RouteContext = {
  params: Promise<{ slug: string }>;
};

/** Read-only project file tree from the latest snapshot (implement.md M4 "代码视图"). */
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

  const tree = await getProjectFileTree(project.id);
  return NextResponse.json({ success: true, ...tree });
}
