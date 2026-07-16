import type {
  AgentRun,
  Deployment,
  Message,
  Project,
  ProjectSupabaseMigration,
  PublicProjectSupabaseConnection,
} from "@atoms/db";
import type { AgentRunStatus, RunEventMessage } from "@atoms/shared";
import type { MessageWithRun } from "@/lib/workbench";

export type { AgentRun, Deployment, Message, Project };
export type { ProjectSupabaseMigration, PublicProjectSupabaseConnection };
export type { MessageWithRun };

export type FileTreeEntry = { path: string; type: "file" | "dir" };

export type SendMessageResponse =
  | { success: true; message: Message; run: AgentRun }
  | { success: false; error: string };

export type ListMessagesResponse =
  | { success: true; messages: MessageWithRun[] }
  | { success: false; error: string };

/**
 * `GET /api/messages/[id]/run-events` response (design.md §4, implement.md
 * M6): the historical "message -> run -> events" read path a message's
 * step timeline lazily fetches on first expand. `run: null` means the
 * message never triggered a run (e.g. a plain user/assistant message with
 * no matching `agent_runs` row), in which case `events` is always `[]`.
 */
export type MessageRunEventsResponse =
  | {
      success: true;
      run: { id: string; status: AgentRunStatus } | null;
      events: RunEventMessage[];
    }
  | { success: false; error: string };

export type ProjectFilesResponse =
  | { success: true; hasSnapshot: boolean; files: FileTreeEntry[] }
  | { success: false; error: string };

export type FileContentResponse =
  | { success: true; content: string; truncated: boolean }
  | { success: false; error: string };

export type UpdateFileContentResponse = { success: true } | { success: false; error: string };

export type GetDeploymentResponse =
  | { success: true; deployment: Deployment | undefined }
  | { success: false; error: string };

export type CreateDeploymentResponse =
  | { success: true; deployment: Deployment }
  | { success: false; error: string };

/** `POST /api/projects/[slug]/runs/[runId]/answer` response (R3, 2026-07-15). */
export type SubmitAskUserAnswerResponse = { success: true } | { success: false; error: string };

export type GetProjectSupabaseConnectionResponse =
  | { success: true; connection: PublicProjectSupabaseConnection | null }
  | { success: false; error: string };

export type SaveProjectSupabaseConnectionResponse =
  | { success: true; connection: PublicProjectSupabaseConnection }
  | { success: false; error: string };

export type DeleteProjectSupabaseConnectionResponse =
  | { success: true }
  | { success: false; error: string };

export type ListProjectSupabaseMigrationsResponse =
  | { success: true; migrations: ProjectSupabaseMigration[] }
  | { success: false; error: string };

export type ApplyProjectSupabaseMigrationResponse =
  | { success: true; migration: ProjectSupabaseMigration }
  | { success: false; error: string; migration?: ProjectSupabaseMigration };
