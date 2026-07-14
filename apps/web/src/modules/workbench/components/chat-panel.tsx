import type { Project } from "@atoms/db";

type ChatPanelProps = {
  project: Project;
};

/**
 * Placeholder conversation panel. Will be wired up to the SSE run-events
 * stream and message persistence in a later milestone (see M3/M4 in
 * .trellis/tasks/07-14-ai-app-builder-mvp/implement.md).
 */
export function ChatPanel({ project }: ChatPanelProps) {
  return (
    <div className="flex flex-1 flex-col gap-4 p-4">
      <div className="text-sm text-muted-foreground">
        Conversation for <span className="font-medium">{project.name}</span>
      </div>
      <div className="flex flex-1 items-center justify-center rounded-md border border-dashed text-sm text-muted-foreground">
        Chat with the agent will appear here.
      </div>
      <div className="rounded-md border p-2 text-sm text-muted-foreground">
        Describe what you want to build…
      </div>
    </div>
  );
}
