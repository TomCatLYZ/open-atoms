// Shared literal types mirroring @atoms/db enum columns. Kept as plain
// string literal unions (rather than importing @atoms/db) so lightweight
// consumers -- e.g. the SSE event stream client in apps/web, or a future
// apps/worker producer -- don't need to pull in the Postgres driver.

export type ProjectStatus = "initializing" | "active" | "archived";

export type MessageRole = "user" | "assistant" | "system";

export type AgentRunStatus =
  | "queued"
  | "running"
  | "waiting_for_input"
  | "done"
  | "failed"
  | "cancelled";

export type RunEventType =
  | "thought"
  | "tool_use"
  | "tool_result"
  | "ask_user_question"
  | "ask_user_answer"
  | "error"
  | "done";

export type DeploymentStatus =
  | "pending"
  | "deploying"
  | "published"
  | "failed";

export type ModelProvider = "anthropic" | "deepseek" | "newapi";
