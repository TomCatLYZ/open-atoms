import type { AgentRun, Message, Project } from "@atoms/db";

export type { AgentRun, Message, Project };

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
