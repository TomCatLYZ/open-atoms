import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getProjectBySlugForOwner } from "@/lib/projects";
import { ChatPanel } from "@/modules/workbench/components/chat-panel";
import { WorkbenchView } from "@/modules/workbench/components/workbench-view";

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

  return (
    <div className="grid flex-1 grid-cols-1 divide-x md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
      <ChatPanel project={project} />
      <WorkbenchView project={project} />
    </div>
  );
}
