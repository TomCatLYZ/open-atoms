import { NextResponse } from "next/server";
import {
  deleteProjectSupabaseConnection,
  getProjectSupabaseConnection,
  saveProjectSupabaseConnection,
  testSupabaseMigrationDatabaseUrl,
  toPublicProjectSupabaseConnection,
} from "@atoms/db";
import { createClient } from "@/lib/supabase/server";
import { getProjectBySlugForOwner } from "@/lib/projects";
import { saveProjectSupabaseConnectionInputSchema } from "@/lib/validation";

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

  const connection = await getProjectSupabaseConnection(owned.projectId);
  return NextResponse.json({
    success: true,
    connection: connection ? toPublicProjectSupabaseConnection(connection) : null,
  });
}

export async function PUT(
  request: Request,
  context: RouteContext,
): Promise<NextResponse> {
  const owned = await getOwnedProject(context);
  if (owned.success === false) {
    return owned.response;
  }

  const body: unknown = await request.json().catch(() => undefined);
  const parseResult = saveProjectSupabaseConnectionInputSchema.safeParse(body);
  if (!parseResult.success) {
    return NextResponse.json(
      {
        success: false,
        error: parseResult.error.issues[0]?.message ?? "Invalid Supabase connection",
      },
      { status: 400 },
    );
  }

  try {
    const existing = await getProjectSupabaseConnection(owned.projectId);
    if (!existing && !parseResult.data.migrationDatabaseUrl) {
      return NextResponse.json(
        { success: false, error: "Postgres connection string is required" },
        { status: 400 },
      );
    }
    if (!existing && !parseResult.data.anonKey) {
      return NextResponse.json(
        { success: false, error: "Supabase anon key is required" },
        { status: 400 },
      );
    }
    if (parseResult.data.migrationDatabaseUrl) {
      await testSupabaseMigrationDatabaseUrl(parseResult.data.migrationDatabaseUrl);
    }
    const connection = await saveProjectSupabaseConnection(owned.projectId, parseResult.data);
    return NextResponse.json({
      success: true,
      connection: toPublicProjectSupabaseConnection(connection),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json(
      { success: false, error: `Could not verify Supabase database connection: ${message}` },
      { status: 400 },
    );
  }
}

export async function DELETE(
  _request: Request,
  context: RouteContext,
): Promise<NextResponse> {
  const owned = await getOwnedProject(context);
  if (owned.success === false) {
    return owned.response;
  }

  await deleteProjectSupabaseConnection(owned.projectId);
  return NextResponse.json({ success: true });
}
