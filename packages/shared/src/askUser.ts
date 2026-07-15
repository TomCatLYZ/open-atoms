// Wire shapes for the `AskUserQuestion` pause/resume flow (R3, 2026-07-15).
// Kept dependency-free like the rest of this package so both `apps/worker`
// (producer of `ask_user_question` events, consumer of submitted answers)
// and `apps/web` (the answer-submission API route + workbench UI) can share
// one definition of "what a question/answer looks like on the wire" without
// either depending on the Claude Agent SDK's own (much larger) tool-input
// types.

/** A single option the user can pick for one question (mirrors the SDK's `AskUserQuestionInput` option shape). */
export type AskUserQuestionOption = {
  label: string;
  description: string;
  preview?: string;
};

/** A single question within one `AskUserQuestion` tool call (mirrors the SDK's `AskUserQuestionInput` question shape). */
export type AskUserQuestion = {
  question: string;
  header: string;
  multiSelect: boolean;
  options: AskUserQuestionOption[];
};

/**
 * Payload persisted on the `ask_user_question` `run_events` row -- the
 * question(s) the agent asked, captured verbatim from the SDK tool call's
 * input, plus the `tool_use_id` needed to correlate a later answer/audit
 * trail (design.md R3 "Schema changes").
 */
export type AskUserQuestionPayload = {
  toolUseId: string;
  questions: AskUserQuestion[];
};

/**
 * Answer shape submitted by the user (`POST .../answer`) and persisted on
 * the paired `ask_user_answer` `run_events` row. Keyed by question text,
 * matching the SDK's own `AskUserQuestionOutput.answers` shape, so a future
 * reader can compare the two payloads directly without a translation layer.
 */
export type AskUserAnswerPayload = {
  toolUseId: string;
  answers: Record<string, string>;
};
