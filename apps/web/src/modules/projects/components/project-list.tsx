"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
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
      <p className="text-sm text-muted-foreground">
        No projects yet. Create one to get started.
      </p>
    );
  }

  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {projects.map((project) => (
        <Card key={project.id}>
          <CardHeader>
            <CardTitle className="text-base">
              <Link
                href={`/projects/${project.slug}`}
                className="hover:underline"
              >
                {project.name}
              </Link>
            </CardTitle>
          </CardHeader>
          <CardContent className="flex items-center justify-between">
            <span className="text-xs text-muted-foreground">
              {project.status}
            </span>
            <Button
              variant="ghost"
              size="sm"
              disabled={isDeleting}
              onClick={() => handleDelete(project.slug)}
            >
              Delete
            </Button>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
