import { asc, eq } from "drizzle-orm";
import { agentRuns, getDb, messages, type AgentRun, type Message } from "@atoms/db";
import type { AgentRunStatus } from "@atoms/shared";

/**
 * A chat message, plus the run it triggered, if any (design.md §2/§4,
 * implement.md M5). `messages` has no `runId` column of its own -- the
 * association is `agent_runs.trigger_message_id = messages.id` -- so this
 * is a LEFT JOIN, not a plain column read. `runId`/`runStatus` are absent
 * (`undefined`) for messages that never triggered a run (e.g. plain
 * assistant/system messages, or a user message whose run row was deleted).
 */
export type MessageWithRun = Message & {
  runId?: string;
  runStatus?: AgentRunStatus;
};

/** All messages for a project, oldest first, with their triggered run's id/status (implement.md M4/M5). */
export async function listMessagesForProject(projectId: string): Promise<MessageWithRun[]> {
  const db = getDb();
  const rows = await db
    .select({
      message: messages,
      runId: agentRuns.id,
      runStatus: agentRuns.status,
    })
    .from(messages)
    .leftJoin(agentRuns, eq(agentRuns.triggerMessageId, messages.id))
    .where(eq(messages.projectId, projectId))
    .orderBy(asc(messages.createdAt));

  return rows.map(({ message, runId, runStatus }) => ({
    ...message,
    runId: runId ?? undefined,
    runStatus: runStatus ?? undefined,
  }));
}

/** Inserts a new user chat message for a project. */
export async function insertUserMessage(projectId: string, content: string): Promise<Message> {
  const db = getDb();
  const [message] = await db
    .insert(messages)
    .values({ projectId, role: "user", content })
    .returning();

  if (!message) {
    throw new Error("Failed to insert message");
  }
  return message;
}

/**
 * Most recent agent run for a project, if any -- used to hydrate the
 * workbench's run/preview state on page load (implement.md M4: "对话与运行
 * 历史恢复").
 */
export async function getLatestAgentRunForProject(projectId: string): Promise<AgentRun | undefined> {
  const db = getDb();
  return db.query.agentRuns.findFirst({
    where: eq(agentRuns.projectId, projectId),
    orderBy: (table, { desc }) => [desc(table.createdAt)],
  });
}
