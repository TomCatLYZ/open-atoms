"use client";

import { useState } from "react";
import { HelpCircleIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { RunStep } from "@/modules/workbench/lib/group-run-events";

type AskUserQuestionStep = Extract<RunStep, { kind: "ask_user_question" }>;

type AskUserQuestionCardProps = {
  step: AskUserQuestionStep;
  /**
   * Submits the user's answer (R3, 2026-07-15). Only passed by the live run
   * slot in `chat-panel.tsx` -- a historical (already-completed) message's
   * timeline never passes this, so an unanswered question rendered there
   * (only possible if the run never got resumed, an edge case, not the
   * normal flow) shows read-only, disabled chips instead of a dead "submit"
   * button for a run nothing will ever resume.
   */
  onAnswer?: (toolUseId: string, answers: Record<string, string>) => Promise<void>;
};

/**
 * Renders one `AskUserQuestion` pause as clickable option chips (design.md
 * "Workbench UI": "reusing the `AskUserQuestionInput` shape's `header`/
 * `options[].label`/`description`/`preview` fields directly -- no new
 * design needed, mirror what this very tool renders"). Once answered
 * (`step.answers` set, via the paired `ask_user_answer` event), renders the
 * chosen answer as plain read-only text instead.
 */
export function AskUserQuestionCard({ step, onAnswer }: AskUserQuestionCardProps) {
  const [selected, setSelected] = useState<Record<string, string[]>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);

  const isAnswered = step.answers !== undefined;
  const isInteractive = !isAnswered && Boolean(onAnswer);

  function toggleOption(questionText: string, label: string, multiSelect: boolean): void {
    setSelected((prev) => {
      const current = prev[questionText] ?? [];
      if (multiSelect) {
        const next = current.includes(label)
          ? current.filter((existing) => existing !== label)
          : [...current, label];
        return { ...prev, [questionText]: next };
      }
      return { ...prev, [questionText]: [label] };
    });
  }

  async function handleSubmit(): Promise<void> {
    if (!onAnswer) {
      return;
    }
    const answers: Record<string, string> = {};
    for (const question of step.questions) {
      const picks = selected[question.question] ?? [];
      if (picks.length === 0) {
        setError(`请先回答 "${question.question}"`);
        return;
      }
      answers[question.question] = picks.join(", ");
    }
    setError(undefined);
    setIsSubmitting(true);
    try {
      await onAnswer(step.toolUseId, answers);
    } catch {
      setError("提交失败，请重试");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="space-y-3 rounded-md border border-primary/30 bg-primary/5 p-3 text-sm">
      <div className="flex items-center gap-2 font-medium text-foreground">
        <HelpCircleIcon className="size-4 shrink-0 text-primary" />
        {isAnswered ? "已回答" : "等待你的回答"}
      </div>
      {step.questions.map((question) => (
        <div key={question.question} className="space-y-1.5">
          <p className="text-foreground">{question.question}</p>
          {isAnswered ? (
            <p className="text-xs text-muted-foreground">
              你的回答：{step.answers?.[question.question] || "（无回答）"}
            </p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {question.options.map((option) => {
                const picked = (selected[question.question] ?? []).includes(option.label);
                return (
                  <button
                    key={option.label}
                    type="button"
                    disabled={!isInteractive || isSubmitting}
                    onClick={() => toggleOption(question.question, option.label, question.multiSelect)}
                    title={option.description}
                    className={cn(
                      "rounded-full border px-3 py-1 text-xs transition-colors",
                      picked
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-background hover:bg-foreground/5",
                      !isInteractive ? "cursor-not-allowed opacity-60" : "",
                    )}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      ))}
      {isInteractive ? (
        <Button type="button" size="sm" onClick={() => void handleSubmit()} disabled={isSubmitting}>
          {isSubmitting ? "提交中…" : "提交回答"}
        </Button>
      ) : null}
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
    </div>
  );
}
