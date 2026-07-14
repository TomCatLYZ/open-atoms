import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { listProjectsForOwner } from "@/lib/projects";
import { CreateProjectDialog } from "@/modules/projects/components/create-project-dialog";
import { ProjectList } from "@/modules/projects/components/project-list";

export const metadata = {
  title: "Projects - Atoms",
};

export default async function ProjectsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const projects = await listProjectsForOwner(user.id);

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">Projects</h1>
        <CreateProjectDialog />
      </div>
      <ProjectList projects={projects} />
    </div>
  );
}
