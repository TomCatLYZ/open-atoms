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
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-8 px-5 py-8 md:px-8 md:py-10">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b pb-6">
        <div>
          <p className="text-sm font-medium text-primary">Workspace</p>
          <h1 className="mt-1 text-3xl font-semibold">Your projects</h1>
          <p className="mt-2 text-sm text-muted-foreground">Build, refine, and publish apps with your AI workspace.</p>
        </div>
        <CreateProjectDialog />
      </div>
      <ProjectList projects={projects} />
    </main>
  );
}
