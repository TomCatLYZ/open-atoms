"use client";

import { Button } from "@/components/ui/button";
import { useDeployment } from "@/modules/workbench/hooks/use-deployment";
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
    <div className="flex flex-wrap items-center gap-3 border-b bg-muted/30 px-4 py-2 text-sm">
      <Button size="sm" onClick={() => void publish()} disabled={busy}>
        {busy ? "Publishing…" : "Publish"}
      </Button>
      <span className={deployment?.status === "failed" ? "font-medium text-destructive" : "text-muted-foreground"}>
        {statusLabel(deployment?.status)}
      </span>
      {deployment?.status === "published" ? (
        <a href={publicPath} target="_blank" rel="noreferrer" className="text-primary underline">
          {publicPath}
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
