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
} from "@/modules/workbench/types";

const ACTIVE_STATUSES = new Set(["queued", "running"]);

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

  return { messages, run, events, isSending, sendError, sendMessage };
}
