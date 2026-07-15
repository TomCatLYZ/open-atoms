import type { AgentRun, Deployment, Message, Project } from "@atoms/db";

export type { AgentRun, Deployment, Message, Project };

export type FileTreeEntry = { path: string; type: "file" | "dir" };

export type SendMessageResponse =
  | { success: true; message: Message; run: AgentRun }
  | { success: false; error: string };

export type ListMessagesResponse =
  | { success: true; messages: Message[] }
  | { success: false; error: string };

export type ProjectFilesResponse =
  | { success: true; hasSnapshot: boolean; files: FileTreeEntry[] }
  | { success: false; error: string };

export type FileContentResponse =
  | { success: true; content: string; truncated: boolean }
  | { success: false; error: string };

export type GetDeploymentResponse =
  | { success: true; deployment: Deployment | undefined }
  | { success: false; error: string };

export type CreateDeploymentResponse =
  | { success: true; deployment: Deployment }
  | { success: false; error: string };
