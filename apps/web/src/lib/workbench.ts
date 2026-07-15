import { eq } from "drizzle-orm";
import { agentRuns, getDb, messages, type AgentRun, type Message } from "@atoms/db";

/** All messages for a project, oldest first (chat history restore, implement.md M4). */
export async function listMessagesForProject(projectId: string): Promise<Message[]> {
  const db = getDb();
  return db.query.messages.findMany({
    where: eq(messages.projectId, projectId),
    orderBy: (table, { asc }) => [asc(table.createdAt)],
  });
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
