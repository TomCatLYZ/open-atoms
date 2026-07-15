"use client";

import { ChevronDownIcon } from "lucide-react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";
import { getToolMetadata } from "@/modules/workbench/lib/tool-metadata";
import type { RunStep } from "@/modules/workbench/lib/group-run-events";

type ToolStep = Extract<RunStep, { kind: "tool" }>;

type ToolCallCardProps = {
  step: ToolStep;
};

/**
 * Structured tool_use/tool_result card (prd.md "工具调用" requirement,
 * design.md §2). Collapsed by default: icon + Chinese label + a one-line
 * argument summary from `tool-metadata.ts`. Expands on click to show the
 * full `input` JSON and (once available) `result.summary` verbatim --
 * `tool_result.summary` is already truncated to 8000 chars server-side
 * (apps/worker/src/tools.ts `OUTPUT_TRUNCATE_LIMIT`), so this never
 * truncates it further.
 */
export function ToolCallCard({ step }: ToolCallCardProps) {
  const metadata = getToolMetadata(step.name);
  const Icon = metadata.icon;
  const isError = step.result?.isError === true;
  const isPending = step.result === undefined;

  return (
    <Collapsible
      className={cn(
        "rounded-md border text-sm",
        isError ? "border-destructive/40 bg-destructive/10" : "border-border bg-muted/30",
      )}
    >
      <CollapsibleTrigger
        className={cn(
          "group flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left outline-none",
          "hover:bg-foreground/5",
        )}
      >
        <Icon
          className={cn("size-4 shrink-0", isError ? "text-destructive" : "text-muted-foreground")}
        />
        <span className={cn("shrink-0 font-medium", isError ? "text-destructive" : "text-foreground")}>
          {metadata.label}
        </span>
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
          {metadata.summarize(step.input)}
        </span>
        {isPending ? (
          <span className="shrink-0 text-xs text-muted-foreground">进行中…</span>
        ) : null}
        <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground transition-transform group-data-open:rotate-180" />
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-2 overflow-hidden border-t px-2.5 py-2 text-xs data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0">
        <div>
          <div className="mb-1 font-medium text-muted-foreground">参数</div>
          <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded bg-background/60 p-2">
            {JSON.stringify(step.input, null, 2)}
          </pre>
        </div>
        {step.result ? (
          <div>
            <div
              className={cn(
                "mb-1 font-medium",
                step.result.isError ? "text-destructive" : "text-muted-foreground",
              )}
            >
              {step.result.isError ? "结果（错误）" : "结果"}
            </div>
            <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded bg-background/60 p-2">
              {step.result.summary}
            </pre>
          </div>
        ) : null}
      </CollapsibleContent>
    </Collapsible>
  );
}
