"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { Project } from "@atoms/db";

type WorkbenchTab = "preview" | "code";

type WorkbenchViewProps = {
  project: Project;
};

/**
 * Placeholder preview/code panel. Will render the sandbox dev-server iframe
 * and a read-only file tree + syntax-highlighted viewer in a later milestone
 * (see M2/M4 in .trellis/tasks/07-14-ai-app-builder-mvp/implement.md).
 */
export function WorkbenchView({ project }: WorkbenchViewProps) {
  const [activeTab, setActiveTab] = useState<WorkbenchTab>("preview");

  return (
    <div className="flex flex-1 flex-col">
      <div className="flex items-center justify-between border-b p-2">
        <div className="flex gap-1">
          <Button
            variant={activeTab === "preview" ? "secondary" : "ghost"}
            size="sm"
            onClick={() => setActiveTab("preview")}
          >
            Preview
          </Button>
          <Button
            variant={activeTab === "code" ? "secondary" : "ghost"}
            size="sm"
            onClick={() => setActiveTab("code")}
          >
            Code
          </Button>
        </div>
        {activeTab === "preview" ? (
          <Button variant="outline" size="sm" disabled>
            Refresh
          </Button>
        ) : null}
      </div>
      <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
        {activeTab === "preview" ? (
          <p>
            Sandbox preview for <strong>{project.name}</strong> will appear
            here once a run has started.
          </p>
        ) : (
          <p>File tree and read-only code viewer will appear here.</p>
        )}
      </div>
    </div>
  );
}
