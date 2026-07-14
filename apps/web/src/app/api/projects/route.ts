import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createProject, listProjectsForOwner } from "@/lib/projects";
import { createProjectInputSchema } from "@/lib/validation";

export async function GET(): Promise<NextResponse> {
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

  const projects = await listProjectsForOwner(user.id);
  return NextResponse.json({ success: true, projects });
}

export async function POST(request: Request): Promise<NextResponse> {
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

  const body: unknown = await request.json().catch(() => undefined);
  const parseResult = createProjectInputSchema.safeParse(body);
  if (!parseResult.success) {
    return NextResponse.json(
      {
        success: false,
        error: parseResult.error.issues[0]?.message ?? "Invalid input",
      },
      { status: 400 },
    );
  }

  const result = await createProject(user.id, parseResult.data.name);
  if (!result.success) {
    return NextResponse.json(
      { success: false, error: result.error },
      { status: 500 },
    );
  }

  return NextResponse.json(
    { success: true, project: result.project },
    { status: 201 },
  );
}
