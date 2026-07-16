"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckIcon, FileIcon, FolderIcon, SaveIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CodeViewer } from "@/modules/workbench/components/code-viewer";
import type { UseWorkbenchResult } from "@/modules/workbench/hooks/use-workbench";
import type {
  FileContentResponse,
  FileTreeEntry,
  Project,
  ProjectFilesResponse,
  UpdateFileContentResponse,
} from "@/modules/workbench/types";

type WorkbenchTab = "preview" | "code";

type WorkbenchViewProps = {
  project: Project;
  workbench: UseWorkbenchResult;
};

function isRunActive(status: string | undefined): boolean {
  return status === "queued" || status === "running";
}

function fileName(path: string): string {
  const segments = path.split("/");
  return segments[segments.length - 1] ?? path;
}

/**
 * Preview + code panel (implement.md M4): an iframe onto the active run's
 * sandbox dev server, and a read-only file tree + viewer of the project's
 * latest snapshot.
 */
export function WorkbenchView({ project, workbench }: WorkbenchViewProps) {
  const { run } = workbench;
  const [activeTab, setActiveTab] = useState<WorkbenchTab>("preview");
  const [refreshKey, setRefreshKey] = useState(0);

  const [files, setFiles] = useState<FileTreeEntry[]>([]);
  const [hasSnapshot, setHasSnapshot] = useState(false);
  const [filesLoading, setFilesLoading] = useState(false);
  const [selectedPath, setSelectedPath] = useState<string | undefined>(undefined);
  const [fileContent, setFileContent] = useState<string | undefined>(undefined);
  const [savedContent, setSavedContent] = useState<string | undefined>(undefined);
  const [fileTruncated, setFileTruncated] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | undefined>(undefined);

  const loadFiles = useCallback(async (ignoreRef: { current: boolean }) => {
    setFilesLoading(true);
    try {
      const response = await fetch(`/api/projects/${project.slug}/files`);
      const data: ProjectFilesResponse = await response.json();
      if (ignoreRef.current) {
        return;
      }
      if (data.success) {
        setFiles(data.files);
        setHasSnapshot(data.hasSnapshot);
      }
    } finally {
      if (!ignoreRef.current) {
        setFilesLoading(false);
      }
    }
  }, [project.slug]);

  useEffect(() => {
    if (activeTab !== "code") {
      return;
    }
    // Re-lists whenever the active run's status changes while the code tab
    // is open, so the tree reflects the latest snapshot right after a run
    // finishes -- this is a genuine "synchronize with an external system"
    // effect (React docs: fetching data on a dependency change), guarded by
    // `ignoreRef` against a stale response landing after a newer fetch.
    const ignoreRef = { current: false };
    // eslint-disable-next-line react-hooks/set-state-in-effect -- data fetch triggered by `activeTab`/`run?.status` changing, not a render-time side effect; state updates happen after the `await`, guarded by `ignoreRef`.
    void loadFiles(ignoreRef);
    return () => {
      ignoreRef.current = true;
    };
  }, [activeTab, run?.status, loadFiles]);

  const openFile = useCallback(
    async (path: string) => {
      setSelectedPath(path);
      setFileContent(undefined);
      setSavedContent(undefined);
      setSaveError(undefined);
      const response = await fetch(
        `/api/projects/${project.slug}/files/content?path=${encodeURIComponent(path)}`,
      );
      const data: FileContentResponse = await response.json();
      if (data.success) {
        setFileContent(data.content);
        setSavedContent(data.content);
        setFileTruncated(data.truncated);
      } else {
        setFileContent(`Failed to load file: ${data.error}`);
        setFileTruncated(false);
      }
    },
    [project.slug],
  );

  const saveFile = useCallback(async () => {
    if (!selectedPath || fileContent === undefined || fileTruncated) {
      return;
    }
    setIsSaving(true);
    setSaveError(undefined);
    try {
      const response = await fetch(`/api/projects/${project.slug}/files/content`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: selectedPath, content: fileContent }),
      });
      const data = (await response.json()) as UpdateFileContentResponse;
      if (!data.success) {
        setSaveError(data.error);
        return;
      }
      setSavedContent(fileContent);
    } catch {
      setSaveError("Network error, please try again");
    } finally {
      setIsSaving(false);
    }
  }, [fileContent, fileTruncated, project.slug, selectedPath]);

  const hasUnsavedChanges = fileContent !== undefined && fileContent !== savedContent;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between border-b bg-background/80 px-3 py-2">
        <div className="flex gap-1" role="tablist" aria-label="Workbench view">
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
        {activeTab === "preview" && run?.previewUrl ? (
          <Button variant="outline" size="sm" onClick={() => setRefreshKey((key) => key + 1)}>
            Refresh
          </Button>
        ) : null}
      </div>

      {activeTab === "preview" ? (
        <div className="flex flex-1 min-h-0 items-center justify-center">
          {run?.previewUrl ? (
            <iframe
              key={refreshKey}
              src={run.previewUrl}
              className="h-full w-full border-0"
              sandbox="allow-scripts allow-same-origin allow-forms"
              title={`Preview of ${project.name}`}
            />
          ) : (
            <p className="p-4 text-center text-sm text-muted-foreground">
              {isRunActive(run?.status)
                ? "Agent is starting the dev server…"
                : `Sandbox preview for ${project.name} will appear here once a run has started.`}
            </p>
          )}
        </div>
      ) : (
        <div className="grid flex-1 min-h-0 grid-cols-[minmax(0,220px)_minmax(0,1fr)] divide-x overflow-hidden">
          <div className="overflow-y-auto bg-muted/20 p-2 text-sm">
            {filesLoading ? <p className="text-muted-foreground">Loading…</p> : null}
            {!filesLoading && !hasSnapshot ? (
              <p className="text-muted-foreground">
                No code yet — send a message to generate the app.
              </p>
            ) : null}
            {files.map((file) => (
              <button
                key={file.path}
                type="button"
                onClick={() => {
                  if (file.type === "file") {
                    void openFile(file.path);
                  }
                }}
                className={`flex w-full items-center gap-1 truncate text-left ${
                  file.type === "dir" ? "font-medium text-muted-foreground" : "hover:underline"
                } ${selectedPath === file.path ? "text-primary" : ""}`}
                style={{ paddingLeft: `${file.path.split("/").length * 10}px` }}
              >
                {file.type === "dir" ? (
                  <FolderIcon className="size-3.5 shrink-0" />
                ) : (
                  <FileIcon className="size-3.5 shrink-0" />
                )}
                <span className="truncate">{fileName(file.path)}</span>
              </button>
            ))}
          </div>
          <div className="flex min-w-0 flex-col overflow-hidden">
            {selectedPath ? (
              <>
                <div className="flex items-center justify-between gap-3 border-b px-3 py-2">
                  <div className="min-w-0 truncate font-mono text-xs text-muted-foreground" title={selectedPath}>
                    {selectedPath}
                    {fileTruncated ? " (too large to edit)" : ""}
                  </div>
                  <Button
                    type="button"
                    variant={hasUnsavedChanges ? "default" : "outline"}
                    size="sm"
                    className="shrink-0 gap-1.5"
                    onClick={() => void saveFile()}
                    disabled={!hasUnsavedChanges || isSaving || fileTruncated}
                  >
                    {isSaving ? <span className="size-3.5 animate-pulse rounded-full bg-current" /> : hasUnsavedChanges ? <SaveIcon className="size-3.5" /> : <CheckIcon className="size-3.5" />}
                    {isSaving ? "Saving" : hasUnsavedChanges ? "Save" : "Saved"}
                  </Button>
                </div>
                {saveError ? <p className="px-3 pt-2 text-xs text-destructive">{saveError}</p> : null}
                {fileTruncated ? (
                  <div className="min-h-0 flex-1 overflow-auto p-3">
                    <CodeViewer path={selectedPath} content={fileContent} />
                  </div>
                ) : (
                  <textarea
                    aria-label={`Edit ${selectedPath}`}
                    className="min-h-0 flex-1 resize-none bg-transparent p-3 font-mono text-xs leading-6 outline-none"
                    spellCheck={false}
                    value={fileContent ?? ""}
                    onChange={(event) => setFileContent(event.target.value)}
                    placeholder="Loading…"
                    disabled={fileContent === undefined}
                  />
                )}
              </>
            ) : (
              <p className="text-sm text-muted-foreground">Select a file to view its contents.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
