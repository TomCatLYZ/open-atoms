"use client";

import { useMemo, useRef, useState, type FormEvent } from "react";
import { ArrowDownIcon, SendHorizontalIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { UseWorkbenchResult } from "@/modules/workbench/hooks/use-workbench";
import { useMessageRunSteps } from "@/modules/workbench/hooks/use-message-run-steps";
import { useStickToBottom } from "@/modules/workbench/hooks/use-stick-to-bottom";
import { groupRunEvents } from "@/modules/workbench/lib/group-run-events";
import { RunStepTimeline } from "@/modules/workbench/components/run-step-timeline";
import type { MessageWithRun, Project } from "@/modules/workbench/types";

type ChatPanelProps = {
  project: Project;
  workbench: UseWorkbenchResult;
};

function isRunActive(status: string | undefined): boolean {
  // "waiting_for_input" (R3, 2026-07-15) also blocks a new chat message:
  // the paused run needs an answer via its own chips first, not a fresh
  // message racing a brand-new `agent_runs` row against it.
  return status === "queued" || status === "running" || status === "waiting_for_input";
}

/**
 * A single historical message's step timeline (design.md §2/§4,
 * implement.md M6). Deliberately independent of the live SSE `events`
 * stream (M4, rendered separately below by `ChatPanel`) -- it always
 * lazily fetches its own run's full event history from `GET
 * /api/messages/[id]/run-events` on first expand, and always starts
 * collapsed, regardless of whether its run happens to also be the
 * currently-tracked one.
 */
function HistoricalRunTimeline({ message }: { message: MessageWithRun }) {
  const { status, events, runStatus, error, load } = useMessageRunSteps(message.id);
  const steps = useMemo(() => groupRunEvents(events), [events]);

  return (
    <div className="mt-2">
      <RunStepTimeline
        steps={steps}
        status={runStatus ?? message.runStatus}
        defaultOpen={false}
        onOpenChange={(open) => {
          if (open) {
            load();
          }
        }}
      />
      {status === "loading" ? (
        <p className="mt-1 text-xs text-muted-foreground">加载中…</p>
      ) : null}
      {status === "error" ? (
        <p className="mt-1 text-xs text-destructive">{error ?? "加载失败，请重试"}</p>
      ) : null}
    </div>
  );
}

/**
 * Conversation panel (implement.md M4): message history -- each with its
 * own collapsed, lazily-loaded step timeline if it triggered a run (M6) --
 * the current run's live streaming step timeline, and the message input.
 * Auto-scrolls to follow new content, pausing (and offering a "回到底部"
 * button) once the user scrolls away from the bottom (design.md §5).
 */
export function ChatPanel({ project, workbench }: ChatPanelProps) {
  const { messages, run, events, isSending, sendError, sendMessage, answerQuestion } = workbench;
  const [draft, setDraft] = useState("");
  const active = isRunActive(run?.status);
  const steps = useMemo(() => groupRunEvents(events), [events]);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const { isPinned, scrollToBottom } = useStickToBottom(scrollContainerRef, [
    messages.length,
    events.length,
  ]);

  async function handleSubmit(formEvent: FormEvent<HTMLFormElement>): Promise<void> {
    formEvent.preventDefault();
    const content = draft.trim();
    if (!content || active || isSending) {
      return;
    }
    setDraft("");
    await sendMessage(content);
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 bg-background p-4 md:p-5">
      <div className="flex items-center justify-between text-sm">
        <span className="font-medium">Conversation</span>
        <span className="truncate text-muted-foreground">{project.name}</span>
      </div>
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <div
          ref={scrollContainerRef}
          className="h-full space-y-4 overflow-y-auto rounded-lg border bg-muted/15 p-3 text-sm"
        >
          {messages.length === 0 && events.length === 0 ? (
            <p className="text-muted-foreground">
              Describe what you want to build to get started.
            </p>
          ) : null}
          {messages.map((message) => {
            // Skip the inline historical timeline only while the live SSE
            // slot below is *actually* rendering this same run (mid-stream,
            // or just-finished with its `events` still populated). Once that
            // run is no longer live -- e.g. after a page refresh, where
            // `events` starts empty again for any run that isn't currently
            // queued/running -- its triggering message must fall back to
            // this historical, lazily-loaded path, or its timeline would
            // vanish entirely instead of moving from "live" to "historical".
            const isShownByLiveSlot =
              message.runId === run?.id && (active || events.length > 0);
            return (
              <div key={message.id}>
                <span className="mr-1 text-xs uppercase text-muted-foreground">
                  {message.role}
                </span>
                <span className="whitespace-pre-wrap">{message.content}</span>
                {message.runId && !isShownByLiveSlot ? (
                  <HistoricalRunTimeline message={message} />
                ) : null}
              </div>
            );
          })}
          {active || events.length > 0 ? (
            // `defaultOpen` seeds an *uncontrolled* Collapsible once at mount
            // -- this slot only ever starts rendering while `active` is true
            // (a fresh run just connected), so a stable `true` is correct
            // for every mount. Passing `active` here would flip this same
            // prop after mount once the run finishes, which Base UI's
            // Collapsible warns about (and does nothing with) since it only
            // reads `defaultOpen` on initialization.
            <RunStepTimeline
              steps={steps}
              status={run?.status}
              defaultOpen={true}
              onAnswerQuestion={answerQuestion}
            />
          ) : null}
        </div>
        {isPinned ? null : (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={scrollToBottom}
            className="absolute bottom-3 left-1/2 -translate-x-1/2 gap-1 rounded-full shadow-md"
          >
            <ArrowDownIcon className="size-3.5" />
            回到底部
          </Button>
        )}
      </div>
      {sendError ? <p className="text-xs text-destructive">{sendError}</p> : null}
      <form onSubmit={handleSubmit} className="flex items-end gap-2 rounded-lg border bg-background p-2 shadow-sm">
        <textarea
          className="flex-1 resize-none bg-transparent px-2 py-1.5 text-sm outline-none"
          rows={2}
          placeholder="Describe what you want to build…"
          value={draft}
          onChange={(changeEvent) => setDraft(changeEvent.target.value)}
          disabled={active}
        />
        <Button
          type="submit"
          size="icon"
          title={active ? "Working" : "Send message"}
          aria-label={active ? "Working" : "Send message"}
          disabled={active || isSending || draft.trim().length === 0}
        >
          <SendHorizontalIcon className="size-4" />
        </Button>
      </form>
    </div>
  );
}
