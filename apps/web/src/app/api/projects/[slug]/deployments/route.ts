import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getLatestDeploymentForProject } from "@/lib/deployments";
import { getProjectBySlugForOwner } from "@/lib/projects";
import { createAndEnqueueDeployment } from "@atoms/queue";

type RouteContext = {
  params: Promise<{ slug: string }>;
};

/** Returns the project's most recent deployment (any status), for the workbench's publish status UI to poll (implement.md M5). */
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

  const deployment = await getLatestDeploymentForProject(project.id);
  return NextResponse.json({ success: true, deployment });
}

/**
 * Triggers a new publish: enqueues a build job via `@atoms/queue`'s deploy
 * producer (implement.md M5), same pattern as sending a chat message enqueues
 * an agent run.
 */
export async function POST(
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

  const deployment = await createAndEnqueueDeployment(project.id);
  return NextResponse.json({ success: true, deployment }, { status: 201 });
}
