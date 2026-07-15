import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RunEventMessage } from "@atoms/shared";
import { ChatPanel } from "@/modules/workbench/components/chat-panel";
import type { UseWorkbenchResult } from "@/modules/workbench/hooks/use-workbench";
import type { MessageWithRun, Project } from "@/modules/workbench/types";

const PROJECT: Project = {
  id: "project-1",
  ownerId: "owner-1",
  name: "Demo Project",
  slug: "demo-project",
  status: "active",
  snapshotKey: null,
  activeSandboxId: null,
  sandboxLastUsedAt: null,
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  updatedAt: new Date("2026-01-01T00:00:00.000Z"),
};

function message(overrides: Partial<MessageWithRun>): MessageWithRun {
  return {
    id: "message-1",
    projectId: PROJECT.id,
    role: "user",
    content: "Build me a todo app",
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    ...overrides,
  };
}

function workbench(overrides: Partial<UseWorkbenchResult>): UseWorkbenchResult {
  return {
    messages: [],
    run: undefined,
    events: [],
    isSending: false,
    sendError: undefined,
    sendMessage: vi.fn(),
    answerQuestion: vi.fn(),
    ...overrides,
  };
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

describe("ChatPanel", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders the current run's live events as a step timeline instead of flat text", () => {
    const events: RunEventMessage[] = [
      { runId: "run-1", seq: 1, type: "thought", payload: { text: "Looking at the request." }, createdAt: "2026-01-01T00:00:00.000Z" },
      {
        runId: "run-1",
        seq: 2,
        type: "tool_use",
        payload: { name: "read_file", input: { path: "package.json" } },
        createdAt: "2026-01-01T00:00:01.000Z",
      },
    ];

    render(
      <ChatPanel
        project={PROJECT}
        workbench={workbench({
          messages: [message({ runId: "run-1", runStatus: "running" })],
          run: {
            id: "run-1",
            projectId: PROJECT.id,
            triggerMessageId: "message-1",
            status: "running",
            provider: "anthropic",
            model: "claude",
            inputTokens: 0,
            outputTokens: 0,
            durationMs: null,
            sandboxMs: null,
            error: null,
            previewUrl: null,
            sdkSessionId: null,
            createdAt: new Date("2026-01-01T00:00:00.000Z"),
            finishedAt: null,
          },
          events,
        })}
      />,
    );

    // The live run's timeline is expanded by default (it's in progress), so
    // its grouped steps render immediately -- no raw "→ read_file(...)" text.
    expect(screen.getByText("Looking at the request.")).toBeInTheDocument();
    expect(screen.getByText("读取文件")).toBeInTheDocument();
    expect(screen.queryByText(/→ read_file/)).not.toBeInTheDocument();
  });

  it("shows a historical message's step timeline collapsed, lazily loading its events on first expand", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        success: true,
        run: { id: "run-1", status: "done" },
        events: [
          { runId: "run-1", seq: 1, type: "thought", payload: { text: "Reading the README." }, createdAt: "2026-01-01T00:00:00.000Z" },
        ],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();

    render(
      <ChatPanel
        project={PROJECT}
        workbench={workbench({
          messages: [message({ id: "message-1", runId: "run-1", runStatus: "done" })],
        })}
      />,
    );

    expect(screen.getByText("已处理 0 步")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: /已处理 0 步/ }));

    expect(fetchMock).toHaveBeenCalledWith("/api/messages/message-1/run-events");
    expect(await screen.findByText("Reading the README.")).toBeInTheDocument();
  });

  it("does not render a timeline affordance for a message with no associated run", () => {
    render(
      <ChatPanel
        project={PROJECT}
        workbench={workbench({ messages: [message({ id: "message-2", role: "assistant", content: "Sure thing!" })] })}
      />,
    );

    expect(screen.queryByRole("button", { name: /已处理/ })).not.toBeInTheDocument();
  });
});
