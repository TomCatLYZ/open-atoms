import { describe, expect, it } from "vitest";
import type { RunEventMessage } from "@atoms/shared";
import { groupRunEvents } from "@/modules/workbench/lib/group-run-events";

const RUN_ID = "run-1";

function event(
  seq: number,
  type: RunEventMessage["type"],
  payload: Record<string, unknown>,
): RunEventMessage {
  return { runId: RUN_ID, seq, type, payload, createdAt: new Date(2026, 0, 1, 0, 0, seq).toISOString() };
}

describe("groupRunEvents", () => {
  it("turns a pure thought sequence into one step per thought", () => {
    const events: RunEventMessage[] = [
      event(1, "thought", { text: "First thought" }),
      event(2, "thought", { text: "Second thought" }),
    ];

    const steps = groupRunEvents(events);

    expect(steps).toEqual([
      { kind: "thought", seq: 1, text: "First thought", thinking: false },
      { kind: "thought", seq: 2, text: "Second thought", thinking: false },
    ]);
  });

  it("passes the thinking:true flag through on thought steps", () => {
    const events: RunEventMessage[] = [
      event(1, "thought", { text: "Hmm, let me consider...", thinking: true }),
      event(2, "thought", { text: "Here is my answer." }),
    ];

    const steps = groupRunEvents(events);

    expect(steps).toEqual([
      { kind: "thought", seq: 1, text: "Hmm, let me consider...", thinking: true },
      { kind: "thought", seq: 2, text: "Here is my answer.", thinking: false },
    ]);
  });

  it("merges a tool_use and its matching tool_result into a single step", () => {
    const events: RunEventMessage[] = [
      event(1, "tool_use", { name: "read_file", input: { path: "src/index.ts" } }),
      event(2, "tool_result", { name: "read_file", isError: false, summary: "file contents" }),
    ];

    const steps = groupRunEvents(events);

    expect(steps).toEqual([
      {
        kind: "tool",
        seq: 1,
        name: "read_file",
        input: { path: "src/index.ts" },
        result: { isError: false, summary: "file contents" },
      },
    ]);
  });

  it("renders a trailing tool_use with no result yet as an in-progress step", () => {
    const events: RunEventMessage[] = [
      event(1, "thought", { text: "Let's check the directory." }),
      event(2, "tool_use", { name: "list_directory", input: { path: "." } }),
    ];

    const steps = groupRunEvents(events);

    expect(steps).toEqual([
      { kind: "thought", seq: 1, text: "Let's check the directory.", thinking: false },
      { kind: "tool", seq: 2, name: "list_directory", input: { path: "." }, result: undefined },
    ]);
  });

  it("produces a standalone error step and carries the optional stderr field", () => {
    const events: RunEventMessage[] = [
      event(1, "error", { message: "pnpm install failed", stderr: "ENOENT" }),
    ];

    const steps = groupRunEvents(events);

    expect(steps).toEqual([{ kind: "error", seq: 1, message: "pnpm install failed", stderr: "ENOENT" }]);
  });

  it("does not produce a step for done events", () => {
    const events: RunEventMessage[] = [
      event(1, "thought", { text: "Working on it." }),
      event(2, "done", { status: "done", summary: "All set." }),
    ];

    const steps = groupRunEvents(events);

    expect(steps).toEqual([{ kind: "thought", seq: 1, text: "Working on it.", thinking: false }]);
  });

  it("pairs sequential tool calls in FIFO order across a realistic mixed sequence", () => {
    const events: RunEventMessage[] = [
      event(1, "thought", { text: "I'll read the file, then run a command.", thinking: true }),
      event(2, "tool_use", { name: "read_file", input: { path: "package.json" } }),
      event(3, "tool_result", { name: "read_file", isError: false, summary: '{ "name": "demo" }' }),
      event(4, "thought", { text: "Now let's install dependencies." }),
      event(5, "tool_use", { name: "run_command", input: { command: "pnpm install" } }),
      event(6, "tool_result", { name: "run_command", isError: true, summary: "network error" }),
      event(7, "error", { message: "pnpm install failed before the agent started" }),
      event(8, "tool_use", { name: "run_command", input: { command: "pnpm install --offline" } }),
      event(9, "done", { status: "failed" }),
    ];

    const steps = groupRunEvents(events);

    expect(steps).toEqual([
      { kind: "thought", seq: 1, text: "I'll read the file, then run a command.", thinking: true },
      {
        kind: "tool",
        seq: 2,
        name: "read_file",
        input: { path: "package.json" },
        result: { isError: false, summary: '{ "name": "demo" }' },
      },
      { kind: "thought", seq: 4, text: "Now let's install dependencies.", thinking: false },
      {
        kind: "tool",
        seq: 5,
        name: "run_command",
        input: { command: "pnpm install" },
        result: { isError: true, summary: "network error" },
      },
      { kind: "error", seq: 7, message: "pnpm install failed before the agent started", stderr: undefined },
      {
        kind: "tool",
        seq: 8,
        name: "run_command",
        input: { command: "pnpm install --offline" },
        result: undefined,
      },
    ]);
  });

  it("renders an ask_user_question with no answer yet as pending", () => {
    const events: RunEventMessage[] = [
      event(1, "thought", { text: "I need to know which auth method to use." }),
      event(2, "ask_user_question", {
        toolUseId: "tool-1",
        questions: [
          {
            question: "Which auth method?",
            header: "Auth",
            multiSelect: false,
            options: [
              { label: "Email/password", description: "Classic form-based login." },
              { label: "OAuth", description: "Sign in with a third-party provider." },
            ],
          },
        ],
      }),
    ];

    const steps = groupRunEvents(events);

    expect(steps).toEqual([
      { kind: "thought", seq: 1, text: "I need to know which auth method to use.", thinking: false },
      {
        kind: "ask_user_question",
        seq: 2,
        toolUseId: "tool-1",
        questions: [
          {
            question: "Which auth method?",
            header: "Auth",
            multiSelect: false,
            options: [
              { label: "Email/password", description: "Classic form-based login." },
              { label: "OAuth", description: "Sign in with a third-party provider." },
            ],
          },
        ],
        answers: undefined,
      },
    ]);
  });

  it("pairs a later ask_user_answer with its ask_user_question step, mirroring tool_use/tool_result", () => {
    const events: RunEventMessage[] = [
      event(1, "ask_user_question", {
        toolUseId: "tool-1",
        questions: [
          {
            question: "Light or dark theme?",
            header: "Theme",
            multiSelect: false,
            options: [
              { label: "Light", description: "Use a light theme." },
              { label: "Dark", description: "Use a dark theme." },
            ],
          },
        ],
      }),
      event(2, "ask_user_answer", { toolUseId: "tool-1", answers: { "Light or dark theme?": "Dark" } }),
      event(3, "thought", { text: "Got it, using dark theme." }),
    ];

    const steps = groupRunEvents(events);

    expect(steps).toEqual([
      {
        kind: "ask_user_question",
        seq: 1,
        toolUseId: "tool-1",
        questions: [
          {
            question: "Light or dark theme?",
            header: "Theme",
            multiSelect: false,
            options: [
              { label: "Light", description: "Use a light theme." },
              { label: "Dark", description: "Use a dark theme." },
            ],
          },
        ],
        answers: { "Light or dark theme?": "Dark" },
      },
      { kind: "thought", seq: 3, text: "Got it, using dark theme.", thinking: false },
    ]);
  });
});
