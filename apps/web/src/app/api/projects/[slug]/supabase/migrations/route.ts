import { NextResponse } from "next/server";
import {
  applyProjectSupabaseMigration,
  listProjectSupabaseMigrations,
} from "@atoms/db";
import { createClient } from "@/lib/supabase/server";
import { getProjectBySlugForOwner } from "@/lib/projects";

type RouteContext = {
  params: Promise<{ slug: string }>;
};

async function getOwnedProject(context: RouteContext): Promise<
  | { success: true; projectId: string }
  | { success: false; response: NextResponse }
> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return {
      success: false,
      response: NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 }),
    };
  }

  const { slug } = await context.params;
  const project = await getProjectBySlugForOwner(slug, user.id);
  if (!project) {
    return {
      success: false,
      response: NextResponse.json({ success: false, error: "Project not found" }, { status: 404 }),
    };
  }

  return { success: true, projectId: project.id };
}

export async function GET(
  _request: Request,
  context: RouteContext,
): Promise<NextResponse> {
  const owned = await getOwnedProject(context);
  if (owned.success === false) {
    return owned.response;
  }

  const migrations = await listProjectSupabaseMigrations(owned.projectId);
  return NextResponse.json({ success: true, migrations });
}

export async function POST(
  request: Request,
  context: RouteContext,
): Promise<NextResponse> {
  const owned = await getOwnedProject(context);
  if (owned.success === false) {
    return owned.response;
  }

  const body = (await request.json().catch(() => undefined)) as
    | { migrationId?: unknown }
    | undefined;
  const migrationId = typeof body?.migrationId === "string" ? body.migrationId : "";
  if (!migrationId) {
    return NextResponse.json(
      { success: false, error: "Migration id is required" },
      { status: 400 },
    );
  }

  const result = await applyProjectSupabaseMigration(owned.projectId, migrationId);
  if (result.success === false) {
    return NextResponse.json(
      { success: false, error: result.error, migration: result.migration },
      { status: 400 },
    );
  }

  return NextResponse.json({ success: true, migration: result.migration });
}
