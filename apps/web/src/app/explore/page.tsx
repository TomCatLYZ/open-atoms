import Link from "next/link";
import { ArrowUpRightIcon, CompassIcon } from "lucide-react";
import { listPublishedProjects } from "@/lib/projects";

export const metadata = {
  title: "Explore published projects - Atoms",
};

function formatPublishedAt(value: Date | null): string {
  if (!value) {
    return "Published";
  }
  return new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric" }).format(value);
}

export default async function ExplorePage() {
  const projects = await listPublishedProjects();

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-5 py-10 md:px-8">
      <div className="mb-9 flex max-w-2xl flex-col gap-3">
        <div className="flex items-center gap-2 text-sm font-medium text-primary">
          <CompassIcon className="size-4" />
          Public projects
        </div>
        <h1 className="text-3xl font-semibold">Explore what people are building</h1>
        <p className="text-base text-muted-foreground">Browse live projects that have been published from Atoms.</p>
      </div>

      {projects.length === 0 ? (
        <div className="border-y py-12 text-center text-sm text-muted-foreground">
          Published projects will appear here.
        </div>
      ) : (
        <div className="grid gap-px overflow-hidden rounded-lg border bg-border sm:grid-cols-2 lg:grid-cols-3">
          {projects.map((project) => (
            <Link
              key={project.id}
              href={`/apps/${project.slug}/`}
              className="group flex min-h-44 flex-col justify-between bg-background p-5 transition-colors hover:bg-muted/60"
            >
              <div>
                <h2 className="text-base font-semibold group-hover:text-primary">{project.name}</h2>
                <p className="mt-2 text-sm text-muted-foreground">{formatPublishedAt(project.publishedAt)}</p>
              </div>
              <span className="mt-6 inline-flex items-center gap-1.5 text-sm font-medium">
                Open project <ArrowUpRightIcon className="size-4" />
              </span>
            </Link>
          ))}
        </div>
      )}
    </main>
  );
}
