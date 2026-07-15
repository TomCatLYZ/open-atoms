/**
 * Validates a submitted `AskUserQuestion` answer against the persisted
 * question it's supposed to answer (R3, 2026-07-15, design.md "New API
 * route"). Lives in `apps/web` (not `@atoms/shared`) since it needs a DB
 * read (the run's latest `ask_user_question` run_event), unlike the plain
 * wire-shape types in `@atoms/shared/askUser.ts`.
 */
import { and, desc, eq } from "drizzle-orm";
import { agentRuns, getDb, runEvents } from "@atoms/db";
import type { AskUserAnswerPayload, AskUserQuestionPayload } from "@atoms/shared";

export type ValidateAnswerResult =
  | { success: true; answer: AskUserAnswerPayload }
  | { success: false; error: string };

/**
 * Loads `runId`'s latest `ask_user_question` event and checks that
 * `submittedAnswers` (question text -> chosen answer) only answers
 * questions that were actually asked, and only with option labels (or
 * comma-separated labels for a `multiSelect` question) that were actually
 * offered -- a client can't sneak an arbitrary free-text answer past a
 * structured question the UI itself is supposed to only ever let the user
 * pick from.
 *
 * Does NOT check `agent_runs.status` itself -- callers (the API route)
 * check that separately since `enqueueAgentRunResume` also re-checks it
 * immediately before enqueuing, avoiding a duplicated, easy-to-drift
 * "waiting_for_input" condition in two places doing the same thing two
 * different ways.
 */
export async function validateAskUserAnswer(
  runId: string,
  submittedAnswers: Record<string, string>,
): Promise<ValidateAnswerResult> {
  const db = getDb();

  const run = await db.query.agentRuns.findFirst({ where: eq(agentRuns.id, runId) });
  if (!run) {
    return { success: false, error: "Run not found" };
  }

  const lastQuestionEvent = await db.query.runEvents.findFirst({
    where: and(eq(runEvents.runId, runId), eq(runEvents.type, "ask_user_question")),
    orderBy: [desc(runEvents.seq)],
  });
  if (!lastQuestionEvent) {
    return { success: false, error: "No pending question found for this run" };
  }

  const question = lastQuestionEvent.payload as AskUserQuestionPayload;
  const questionByText = new Map(question.questions.map((q) => [q.question, q]));

  for (const [questionText, givenAnswer] of Object.entries(submittedAnswers)) {
    const matched = questionByText.get(questionText);
    if (!matched) {
      return { success: false, error: `"${questionText}" was not one of the questions asked` };
    }
    const validLabels = new Set(matched.options.map((option) => option.label));
    const givenLabels = matched.multiSelect ? givenAnswer.split(",").map((label) => label.trim()) : [givenAnswer];
    for (const label of givenLabels) {
      if (!validLabels.has(label)) {
        return { success: false, error: `"${label}" is not a valid option for "${questionText}"` };
      }
    }
  }

  return {
    success: true,
    answer: { toolUseId: question.toolUseId, answers: submittedAnswers },
  };
}
