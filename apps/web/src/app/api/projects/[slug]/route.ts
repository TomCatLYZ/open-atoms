import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { deleteProjectBySlugForOwner, getProjectBySlugForOwner } from "@/lib/projects";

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

  return NextResponse.json({ success: true, project });
}

export async function DELETE(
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
  const result = await deleteProjectBySlugForOwner(slug, user.id);
  if (!result.success) {
    return NextResponse.json(
      { success: false, error: result.error },
      { status: 404 },
    );
  }

  return NextResponse.json({ success: true });
}
