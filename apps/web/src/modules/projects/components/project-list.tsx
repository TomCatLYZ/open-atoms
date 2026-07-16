"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowUpRightIcon, FolderCodeIcon, Trash2Icon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useDeleteProject } from "@/modules/projects/hooks/use-delete-project";
import type { Project } from "@/modules/projects/types";

type ProjectListProps = {
  projects: Project[];
};

export function ProjectList({ projects }: ProjectListProps) {
  const router = useRouter();
  const { deleteProject, isDeleting } = useDeleteProject();

  async function handleDelete(slug: string): Promise<void> {
    const confirmed = window.confirm(
      "Delete this project? This cannot be undone.",
    );
    if (!confirmed) {
      return;
    }
    const deleted = await deleteProject(slug);
    if (deleted) {
      router.refresh();
    }
  }

  if (projects.length === 0) {
    return (
      <div className="flex min-h-64 flex-col items-center justify-center border border-dashed text-center">
        <FolderCodeIcon className="mb-3 size-7 text-muted-foreground" />
        <p className="font-medium">No projects yet</p>
        <p className="mt-1 text-sm text-muted-foreground">Create a project to start building.</p>
      </div>
    );
  }

  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {projects.map((project) => (
        <Card key={project.id} className="rounded-lg transition-shadow hover:shadow-sm">
          <CardHeader className="gap-3">
            <div className="flex items-start justify-between gap-3">
              <span className="flex size-9 items-center justify-center rounded-md bg-primary/10 text-primary">
                <FolderCodeIcon className="size-4" />
              </span>
              <Button
                variant="ghost"
                size="icon-sm"
                title={`Delete ${project.name}`}
                aria-label={`Delete ${project.name}`}
                disabled={isDeleting}
                onClick={() => handleDelete(project.slug)}
              >
                <Trash2Icon className="size-4" />
              </Button>
            </div>
            <CardTitle className="text-base">
              <Link
                href={`/projects/${project.slug}`}
                className="inline-flex items-center gap-1.5 hover:text-primary"
              >
                {project.name}
                <ArrowUpRightIcon className="size-4" />
              </Link>
            </CardTitle>
          </CardHeader>
          <CardContent className="flex items-center gap-2">
            <span className="size-1.5 rounded-full bg-emerald-500" />
            <span className="text-xs capitalize text-muted-foreground">{project.status}</span>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
