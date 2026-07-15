"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  EXPOSE_PORT_TOOL_NAME,
  parsePreviewUrlFromSummary,
  type RunEventMessage,
} from "@atoms/shared";
import type {
  AgentRun,
  ListMessagesResponse,
  MessageWithRun,
  Project,
  SendMessageResponse,
  SubmitAskUserAnswerResponse,
} from "@/modules/workbench/types";

// "waiting_for_input" (R3, 2026-07-15) reconnects the SSE stream too -- a
// page reload while a run is paused must still be able to observe the
// resume once the user answers (this hook renders the answer chips, so it
// needs the same live event stream any other in-progress run gets).
const ACTIVE_STATUSES = new Set(["queued", "running", "waiting_for_input"]);

export type UseWorkbenchOptions = {
  project: Project;
  initialMessages: MessageWithRun[];
  initialRun: AgentRun | undefined;
};

export type UseWorkbenchResult = {
  messages: MessageWithRun[];
  run: AgentRun | undefined;
  events: RunEventMessage[];
  isSending: boolean;
  sendError: string | undefined;
  sendMessage: (content: string) => Promise<void>;
  /** Submits an `AskUserQuestion` answer for the currently-tracked run (R3, 2026-07-15). See `ask-user-question-card.tsx`. */
  answerQuestion: (toolUseId: string, answers: Record<string, string>) => Promise<void>;
};

/**
 * Owns the workbench's chat/run/preview state (implement.md M4): sends
 * messages, tracks the active agent run, and streams its `run_events` over
 * SSE -- including reconnecting to an in-flight run on page load (mid-run
 * refresh/reopen, "对话与运行历史恢复").
 */
export function useWorkbench(options: UseWorkbenchOptions): UseWorkbenchResult {
  const { project, initialMessages, initialRun } = options;

  const [messages, setMessages] = useState<MessageWithRun[]>(initialMessages);
  const [run, setRun] = useState<AgentRun | undefined>(initialRun);
  const [events, setEvents] = useState<RunEventMessage[]>([]);
  const [isSending, setIsSending] = useState(false);
  const [sendError, setSendError] = useState<string | undefined>(undefined);

  const eventSourceRef = useRef<EventSource | undefined>(undefined);
  const activeRunIdRef = useRef<string | undefined>(undefined);

  const refreshMessages = useCallback(async () => {
    try {
      const response = await fetch(`/api/projects/${project.slug}/messages`);
      const data: ListMessagesResponse = await response.json();
      if (data.success) {
        setMessages(data.messages);
      }
    } catch {
      // Best-effort refresh; the completed run's events are still visible.
    }
  }, [project.slug]);

  const connectToRun = useCallback(
    (runId: string) => {
      if (activeRunIdRef.current === runId && eventSourceRef.current) {
        return;
      }
      eventSourceRef.current?.close();
      activeRunIdRef.current = runId;
      setEvents([]);

      const source = new EventSource(`/api/runs/${runId}/events`);
      eventSourceRef.current = source;

      source.onmessage = (messageEvent: MessageEvent<string>) => {
        let parsed: RunEventMessage;
        try {
          parsed = JSON.parse(messageEvent.data) as RunEventMessage;
        } catch {
          return;
        }

        setEvents((prev) => [...prev, parsed]);

        if (
          parsed.type === "tool_result" &&
          parsed.payload.name === EXPOSE_PORT_TOOL_NAME &&
          parsed.payload.isError === false &&
          typeof parsed.payload.summary === "string"
        ) {
          const url = parsePreviewUrlFromSummary(parsed.payload.summary);
          if (url) {
            setRun((prev) => (prev && prev.id === runId ? { ...prev, previewUrl: url } : prev));
          }
        }

        if (parsed.type === "ask_user_question") {
          // Non-terminal (R3, 2026-07-15) -- the run paused, not finished:
          // deliberately does NOT close `source`. The same `runId`'s events
          // keep flowing over this same SSE connection once the user
          // answers and the resume job starts (same `agent_runs` row, same
          // Redis channel, see `packages/queue/src/resumeEnqueue.ts`).
          setRun((prev) => (prev && prev.id === runId ? { ...prev, status: "waiting_for_input" } : prev));
        }

        if (parsed.type === "ask_user_answer") {
          setRun((prev) => (prev && prev.id === runId ? { ...prev, status: "running" } : prev));
        }

        if (parsed.type === "done") {
          const status = parsed.payload.status === "failed" ? "failed" : "done";
          setRun((prev) => (prev && prev.id === runId ? { ...prev, status } : prev));
          source.close();
          if (eventSourceRef.current === source) {
            eventSourceRef.current = undefined;
          }
          void refreshMessages();
        }
      };
    },
    [refreshMessages],
  );

  useEffect(() => {
    if (initialRun && ACTIVE_STATUSES.has(initialRun.status)) {
      connectToRun(initialRun.id);
    }
    return () => {
      eventSourceRef.current?.close();
    };
  }, [initialRun, connectToRun]);

  const sendMessage = useCallback(
    async (content: string) => {
      setIsSending(true);
      setSendError(undefined);
      try {
        const response = await fetch(`/api/projects/${project.slug}/messages`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ content }),
        });
        const data: SendMessageResponse = await response.json();
        if (!data.success) {
          setSendError(data.error);
          return;
        }
        setMessages((prev) => [...prev, data.message]);
        setRun(data.run);
        connectToRun(data.run.id);
      } catch {
        setSendError("Network error, please try again");
      } finally {
        setIsSending(false);
      }
    },
    [project.slug, connectToRun],
  );

  const answerQuestion = useCallback(
    // `toolUseId` isn't sent to the API route (the server derives it from
    // the run's persisted `ask_user_question` event, see
    // `validateAskUserAnswer`) -- kept in this hook's own signature only to
    // match `AskUserQuestionCard`'s `onAnswer` callback shape.
    async (_toolUseId: string, answers: Record<string, string>) => {
      if (!run) {
        return;
      }
      const response = await fetch(`/api/projects/${project.slug}/runs/${run.id}/answer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ answers }),
      });
      const data: SubmitAskUserAnswerResponse = await response.json();
      if (!data.success) {
        throw new Error(data.error);
      }
      // No local state update beyond this -- the resume job's `ask_user_answer`
      // run_event (already flipping `run.status` back to "running" above)
      // and every subsequent event arrive over the *same* still-open SSE
      // connection (see `connectToRun`'s doc comment on the `ask_user_question`
      // case), so there is nothing else to reconcile here.
    },
    [project.slug, run],
  );

  return { messages, run, events, isSending, sendError, sendMessage, answerQuestion };
}
