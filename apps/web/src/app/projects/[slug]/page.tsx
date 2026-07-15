import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getProjectBySlugForOwner } from "@/lib/projects";
import { getLatestAgentRunForProject, listMessagesForProject } from "@/lib/workbench";
import { WorkbenchShell } from "@/modules/workbench/components/workbench-shell";

type ProjectWorkbenchPageProps = {
  params: Promise<{ slug: string }>;
};

export default async function ProjectWorkbenchPage({
  params,
}: ProjectWorkbenchPageProps) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const { slug } = await params;
  const project = await getProjectBySlugForOwner(slug, user.id);
  if (!project) {
    notFound();
  }

  const [initialMessages, initialRun] = await Promise.all([
    listMessagesForProject(project.id),
    getLatestAgentRunForProject(project.id),
  ]);

  return (
    <WorkbenchShell
      project={project}
      initialMessages={initialMessages}
      initialRun={initialRun}
    />
  );
}
