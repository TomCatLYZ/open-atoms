import type { Project } from "@atoms/db";

export type { Project };

export type CreateProjectResponse =
  | { success: true; project: Project }
  | { success: false; error: string };

export type DeleteProjectResponse =
  | { success: true }
  | { success: false; error: string };
