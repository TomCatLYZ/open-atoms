"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import type { UseWorkbenchResult } from "@/modules/workbench/hooks/use-workbench";
import type { Project } from "@/modules/workbench/types";

type ChatPanelProps = {
  project: Project;
  workbench: UseWorkbenchResult;
};

function isRunActive(status: string | undefined): boolean {
  return status === "queued" || status === "running";
}

function eventLabel(event: UseWorkbenchResult["events"][number]): string {
  const payload = event.payload;
  switch (event.type) {
    case "thought":
      return typeof payload.text === "string" ? payload.text : "";
    case "tool_use":
      return `→ ${String(payload.name ?? "tool")}(${JSON.stringify(payload.input ?? {})})`;
    case "tool_result": {
      const name = String(payload.name ?? "tool");
      const isError = payload.isError === true;
      const summary = typeof payload.summary === "string" ? payload.summary : "";
      return `${isError ? "✗" : "✓"} ${name}: ${summary}`;
    }
    case "error":
      return `! ${typeof payload.message === "string" ? payload.message : "error"}`;
    case "done":
      return "";
    default:
      return "";
  }
}

/**
 * Conversation panel (implement.md M4): message history, the current run's
 * live streaming thought/tool events, and the message input.
 */
export function ChatPanel({ project, workbench }: ChatPanelProps) {
  const { messages, run, events, isSending, sendError, sendMessage } = workbench;
  const [draft, setDraft] = useState("");
  const active = isRunActive(run?.status);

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
    <div className="flex flex-1 flex-col gap-4 p-4">
      <div className="text-sm text-muted-foreground">
        Conversation for <span className="font-medium">{project.name}</span>
      </div>
      <div className="flex-1 space-y-3 overflow-y-auto rounded-md border p-3 text-sm">
        {messages.length === 0 && events.length === 0 ? (
          <p className="text-muted-foreground">
            Describe what you want to build to get started.
          </p>
        ) : null}
        {messages.map((message) => (
          <div key={message.id}>
            <span className="mr-1 text-xs uppercase text-muted-foreground">
              {message.role}
            </span>
            <span className="whitespace-pre-wrap">{message.content}</span>
          </div>
        ))}
        {active || events.length > 0 ? (
          <div className="space-y-1 rounded-md bg-muted/50 p-2">
            <div className="text-xs uppercase text-muted-foreground">
              agent {run?.status ?? ""}
            </div>
            {events.map((event) => {
              const label = eventLabel(event);
              if (!label) {
                return null;
              }
              return (
                <div key={event.seq} className="whitespace-pre-wrap text-xs">
                  {label}
                </div>
              );
            })}
          </div>
        ) : null}
      </div>
      {sendError ? <p className="text-xs text-destructive">{sendError}</p> : null}
      <form onSubmit={handleSubmit} className="flex gap-2">
        <textarea
          className="flex-1 resize-none rounded-md border p-2 text-sm"
          rows={2}
          placeholder="Describe what you want to build…"
          value={draft}
          onChange={(changeEvent) => setDraft(changeEvent.target.value)}
          disabled={active}
        />
        <Button type="submit" disabled={active || isSending || draft.trim().length === 0}>
          {active ? "Working…" : "Send"}
        </Button>
      </form>
    </div>
  );
}
