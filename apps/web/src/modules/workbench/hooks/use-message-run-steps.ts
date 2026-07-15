"use client";

import { useCallback, useRef, useState } from "react";
import type { AgentRunStatus, RunEventMessage } from "@atoms/shared";
import type { MessageRunEventsResponse } from "@/modules/workbench/types";

export type UseMessageRunStepsResult = {
  status: "idle" | "loading" | "loaded" | "error";
  events: RunEventMessage[];
  runStatus: AgentRunStatus | undefined;
  error: string | undefined;
  /** Fetches this message's run events, if not already loaded/loading. */
  load: () => void;
};

/**
 * Lazily fetches a historical message's full run-event history (design.md
 * §4, implement.md M6) from `GET /api/messages/[id]/run-events`.
 *
 * Fetches only when `load()` is called -- the caller wires this to the
 * step timeline's first expand via `RunStepTimeline`'s `onOpenChange`, not
 * to page load, so opening the chat history doesn't eagerly fetch every
 * historical message's events up front. Once loaded (or loading), further
 * `load()` calls for the same mounted instance are no-ops, so repeatedly
 * expanding/collapsing the same message's timeline never refetches.
 *
 * Callers are expected to key/mount one instance per message (e.g. `<div
 * key={message.id}>` in `chat-panel.tsx`), so a fresh `messageId` always
 * comes with a fresh component instance/state rather than needing this
 * hook to detect and reset on a changed `messageId` itself.
 */
export function useMessageRunSteps(messageId: string): UseMessageRunStepsResult {
  const [status, setStatus] = useState<"idle" | "loading" | "loaded" | "error">("idle");
  const [events, setEvents] = useState<RunEventMessage[]>([]);
  const [runStatus, setRunStatus] = useState<AgentRunStatus | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const requestedRef = useRef(false);

  const load = useCallback(() => {
    if (requestedRef.current) {
      return;
    }
    requestedRef.current = true;
    setStatus("loading");

    void (async () => {
      try {
        const response = await fetch(`/api/messages/${messageId}/run-events`);
        const data: MessageRunEventsResponse = await response.json();
        if (!data.success) {
          setStatus("error");
          setError(data.error);
          return;
        }
        setEvents(data.events);
        setRunStatus(data.run?.status);
        setStatus("loaded");
      } catch {
        setStatus("error");
        setError("Network error, please try again");
      }
    })();
  }, [messageId]);

  return { status, events, runStatus, error, load };
}
