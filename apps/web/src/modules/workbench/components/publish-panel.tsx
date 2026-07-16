"use client";

import { Button } from "@/components/ui/button";
import { ExternalLinkIcon, Globe2Icon, RocketIcon } from "lucide-react";
import { useDeployment } from "@/modules/workbench/hooks/use-deployment";
import { SupabasePanel } from "@/modules/workbench/components/supabase-panel";
import type { Project } from "@/modules/workbench/types";

function statusLabel(status: string | undefined): string {
  switch (status) {
    case "pending":
    case "deploying":
      return "Publishing…";
    case "published":
      return "Published";
    case "failed":
      return "Publish failed";
    default:
      return "Not published yet";
  }
}

/**
 * Publish button + status (implement.md M5: "发布状态 UI(未发布/发布中/
 * 已发布/失败 + 访问链接)"). Sits in the workbench header, above the
 * chat/preview columns, so it's visible regardless of which tab is active.
 */
export function PublishPanel({ project }: { project: Project }) {
  const { deployment, isPublishing, publishError, publish } = useDeployment(project);
  const busy = isPublishing || deployment?.status === "pending" || deployment?.status === "deploying";
  const publicPath = `/apps/${project.slug}/`;

  return (
    <div className="flex flex-wrap items-center gap-3 border-b bg-background px-4 py-3 text-sm md:px-5">
      <div className="mr-auto flex min-w-0 items-center gap-2">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
          <Globe2Icon className="size-4" />
        </span>
        <span className="min-w-0 truncate font-medium">{project.name}</span>
      </div>
      <SupabasePanel project={project} />
      <Button size="sm" onClick={() => void publish()} disabled={busy}>
        <RocketIcon className="size-3.5" />
        {busy ? "Publishing…" : "Publish"}
      </Button>
      <span className={deployment?.status === "failed" ? "font-medium text-destructive" : "text-muted-foreground"}>
        {statusLabel(deployment?.status)}
      </span>
      {deployment?.status === "published" ? (
        <a href={publicPath} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
          Live <ExternalLinkIcon className="size-3.5" />
        </a>
      ) : null}
      {deployment?.status === "failed" && deployment.error ? (
        <span className="max-w-md truncate text-xs text-destructive" title={deployment.error}>
          {deployment.error}
        </span>
      ) : null}
      {publishError ? <span className="text-xs text-destructive">{publishError}</span> : null}
    </div>
  );
}
