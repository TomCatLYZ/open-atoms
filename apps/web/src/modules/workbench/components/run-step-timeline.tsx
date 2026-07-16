"use client";

import { ChevronDownIcon } from "lucide-react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";
import type { RunStep } from "@/modules/workbench/lib/group-run-events";
import { RunStepItem } from "@/modules/workbench/components/run-step-item";

type RunStatus = "queued" | "running" | "done" | "failed" | string | undefined;

type RunStepTimelineProps = {
  steps: RunStep[];
  status: RunStatus;
  defaultOpen: boolean;
  className?: string;
  /**
   * Called whenever the timeline is expanded/collapsed (implement.md M6:
   * lets a historical message's timeline lazily fetch its steps the first
   * time the user expands it, via `use-message-run-steps.ts`, instead of
   * eagerly fetching every historical message's events on page load).
   */
  onOpenChange?: (open: boolean) => void;
  /** Forwarded to each step's `RunStepItem` -- see its doc comment (R3, 2026-07-15). */
  onAnswerQuestion?: (toolUseId: string, answers: Record<string, string>) => Promise<void>;
};

function summaryText(status: RunStatus, stepCount: number): string {
  if (status === "queued") {
    return "Request queued - preparing your workspace";
  }
  if (status === "running") {
    return stepCount === 0 ? "Workspace is starting" : `Alex is working (${stepCount} steps)`;
  }
  if (status === "waiting_for_input") {
    return `等待你的回答（已处理 ${stepCount} 步）`;
  }
  if (status === "failed") {
    return `已处理 ${stepCount} 步（失败）`;
  }
  return `已处理 ${stepCount} 步`;
}

/**
 * Collapsible "已处理 N 步" step timeline (prd.md Requirements /
 * Acceptance Criteria, design.md §2). A vertical timeline -- dot + dashed
 * connector between steps, pure CSS -- of the run's grouped `RunStep[]`.
 * `defaultOpen` is decided by the caller: `true` for an in-progress run,
 * `false` for a completed historical run (prd.md "步骤时间线默认折叠态").
 */
export function RunStepTimeline({
  steps,
  status,
  defaultOpen,
  className,
  onOpenChange,
  onAnswerQuestion,
}: RunStepTimelineProps) {
  const isFailed = status === "failed";

  return (
    <Collapsible
      defaultOpen={defaultOpen}
      onOpenChange={onOpenChange}
      className={cn("rounded-md border", className)}
    >
      <CollapsibleTrigger
        className={cn(
          "group flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm outline-none",
          "hover:bg-foreground/5",
        )}
      >
        <span className={cn("shrink-0", isFailed ? "text-destructive" : "text-muted-foreground")}>
          {isFailed ? "✗" : "✓"}
        </span>
        <span className="min-w-0 flex-1 truncate font-medium text-foreground">
          {summaryText(status, steps.length)}
        </span>
        <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground transition-transform group-data-open:rotate-180" />
      </CollapsibleTrigger>
      <CollapsibleContent className="overflow-hidden border-t px-3 py-3 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0">
        {steps.length === 0 && (status === "queued" || status === "running") ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <span className="size-2 animate-pulse rounded-full bg-primary" />
            {status === "queued" ? "Your request is in the queue." : "Connecting to the project environment."}
          </div>
        ) : null}
        <ol className="space-y-0">
          {steps.map((step, index) => {
            const isLast = index === steps.length - 1;
            return (
              <li key={`${step.kind}-${step.seq}`} className="flex gap-3">
                <div className="flex flex-col items-center">
                  <span
                    className={cn(
                      "mt-1.5 size-2 shrink-0 rounded-full",
                      step.kind === "error" ? "bg-destructive" : "bg-muted-foreground/60",
                    )}
                  />
                  {isLast ? null : (
                    <span className="my-0.5 w-px flex-1 border-l border-dashed border-muted-foreground/40" />
                  )}
                </div>
                <div className="min-w-0 flex-1 pb-3">
                  <RunStepItem step={step} onAnswerQuestion={onAnswerQuestion} />
                </div>
              </li>
            );
          })}
        </ol>
      </CollapsibleContent>
    </Collapsible>
  );
}
