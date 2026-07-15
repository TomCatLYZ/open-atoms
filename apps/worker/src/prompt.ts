/**
 * Builds the per-run user prompt text: prior conversation for context plus
 * the new instruction (implement.md M3 / R2 "一个项目多轮对话持续迭代").
 *
 * Conversation history is replayed as plain text inside the prompt rather
 * than relying on the Claude Agent SDK's own session resume/persistence
 * (`Options.resume`, local `~/.claude/projects` session files): the
 * project's authoritative state is the `messages` table (Postgres) and the
 * sandbox snapshot (object storage) per design.md D3, not scattered local
 * session files a restarted worker process wouldn't have access to. The
 * agent can also always inspect the restored project files directly via the
 * sandbox tools for anything not captured in the text history.
 */
import type { Message } from "@atoms/db";
import type { AskUserAnswerPayload, AskUserQuestionPayload } from "@atoms/shared";

/** Cap on how many prior turns are replayed, to bound prompt size. */
const HISTORY_LIMIT = 20;

/** Cap on inlined `pnpm install` failure output, to bound prompt size. */
const INSTALL_FAILURE_LIMIT = 4000;

function truncate(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}\n... (truncated)` : text;
}

function speakerLabel(role: Message["role"]): string {
  if (role === "user") return "User";
  if (role === "assistant") return "Assistant";
  return "System";
}

export type BuildRunPromptOptions = {
  /** Prior messages for the project, oldest first, excluding the triggering message. */
  history: Message[];
  /** The user's new instruction for this run. */
  instruction: string;
  /** `pnpm install` stderr, if the pre-run environment setup failed. */
  installFailure?: string;
};

export function buildRunPrompt(options: BuildRunPromptOptions): string {
  const parts: string[] = [];

  if (options.history.length > 0) {
    parts.push("Conversation so far (oldest first):");
    for (const message of options.history.slice(-HISTORY_LIMIT)) {
      parts.push(`${speakerLabel(message.role)}: ${message.content}`);
    }
    parts.push("");
  }

  if (options.installFailure) {
    parts.push(
      "IMPORTANT: `pnpm install` failed while preparing the sandbox for this run. Diagnose and fix this " +
        "(e.g. a broken package.json/lockfile from a previous run) before or while addressing the request below:",
      "```",
      truncate(options.installFailure, INSTALL_FAILURE_LIMIT),
      "```",
      "",
    );
  }

  parts.push(`New request from the user: ${options.instruction}`);
  return parts.join("\n");
}

/**
 * Builds the resumed run's new user-turn prompt after an `AskUserQuestion`
 * pause (R3, 2026-07-15). Deliberately a plain new prompt string rather
 * than re-answering the original (already-resolved-as-failed, per
 * `agent.ts`'s doc comment) tool call: verified empirically that
 * `Options.resume: sessionId` + a fresh prompt describing the answer
 * correctly continues the same session without re-triggering or confusing
 * the model about the already-recorded failed `tool_result`.
 */
export function buildResumeAnswerPrompt(
  question: AskUserQuestionPayload,
  answer: AskUserAnswerPayload,
): string {
  const parts: string[] = ["The user answered your question(s):"];
  for (const q of question.questions) {
    const given = answer.answers[q.question];
    parts.push(`- ${q.question} -> ${given && given.trim().length > 0 ? given : "(no answer given)"}`);
  }
  parts.push("", "Continue the task accordingly.");
  return parts.join("\n");
}
