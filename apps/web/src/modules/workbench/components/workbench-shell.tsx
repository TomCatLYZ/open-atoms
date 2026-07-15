"use client";

import { ChatPanel } from "@/modules/workbench/components/chat-panel";
import { PublishPanel } from "@/modules/workbench/components/publish-panel";
import { WorkbenchView } from "@/modules/workbench/components/workbench-view";
import { useWorkbench } from "@/modules/workbench/hooks/use-workbench";
import type { AgentRun, MessageWithRun, Project } from "@/modules/workbench/types";

type WorkbenchShellProps = {
  project: Project;
  initialMessages: MessageWithRun[];
  initialRun: AgentRun | undefined;
};

/** Client boundary owning the workbench's shared chat/run/preview state (implement.md M4/M5). */
export function WorkbenchShell({ project, initialMessages, initialRun }: WorkbenchShellProps) {
  const workbench = useWorkbench({ project, initialMessages, initialRun });

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <PublishPanel project={project} />
      <div className="grid flex-1 min-h-0 grid-cols-1 divide-x md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <ChatPanel project={project} workbench={workbench} />
        <WorkbenchView project={project} workbench={workbench} />
      </div>
    </div>
  );
}
