import { AlertTriangleIcon } from "lucide-react";
import type { RunStep } from "@/modules/workbench/lib/group-run-events";
import { AskUserQuestionCard } from "@/modules/workbench/components/ask-user-question-card";
import { MarkdownText } from "@/modules/workbench/components/markdown-text";
import { ToolCallCard } from "@/modules/workbench/components/tool-call-card";

type RunStepItemProps = {
  step: RunStep;
  /** See `AskUserQuestionCard`'s `onAnswer` doc comment -- only relevant for `step.kind === "ask_user_question"`. */
  onAnswerQuestion?: (toolUseId: string, answers: Record<string, string>) => Promise<void>;
};

/**
 * Dispatches a single `RunStep` to its renderer (design.md §2): markdown
 * text for `thought`, a structured card for `tool`, a highlighted inline
 * block for `error` (prd.md "error 事件单独成一步...高亮显示"), and a
 * clickable-options card for `ask_user_question` (R3, 2026-07-15).
 */
export function RunStepItem({ step, onAnswerQuestion }: RunStepItemProps) {
  switch (step.kind) {
    case "thought":
      return <MarkdownText text={step.text} thinking={step.thinking} />;
    case "tool":
      return <ToolCallCard step={step} />;
    case "ask_user_question":
      return <AskUserQuestionCard step={step} onAnswer={onAnswerQuestion} />;
    case "error":
      return (
        <div className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-sm text-destructive">
          <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" />
          <div className="min-w-0 space-y-1">
            <p className="break-words">{step.message}</p>
            {step.stderr ? (
              <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded bg-background/60 p-2 text-xs text-destructive/90">
                {step.stderr}
              </pre>
            ) : null}
          </div>
        </div>
      );
    default:
      return null;
  }
}
