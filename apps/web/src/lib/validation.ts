import { z } from "zod";

export const createProjectInputSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(100),
});

export type CreateProjectInput = z.infer<typeof createProjectInputSchema>;

export const sendMessageInputSchema = z.object({
  content: z.string().trim().min(1, "Message is required").max(8000),
});

export type SendMessageInput = z.infer<typeof sendMessageInputSchema>;

export const updateProjectFileInputSchema = z.object({
  path: z.string().min(1).max(500),
  content: z.string().max(500_000),
});

export type UpdateProjectFileInput = z.infer<typeof updateProjectFileInputSchema>;

/**
 * `POST .../runs/[runId]/answer` request body (R3, 2026-07-15): the user's
 * answer to a paused run's `AskUserQuestion` call, keyed by question text
 * (matching the SDK's own `AskUserQuestionOutput.answers` shape) -- see
 * `apps/web/src/lib/askUserAnswers.ts` for the further "does this actually
 * match the persisted question's option set" check, which needs the run's
 * `run_events` row and so can't be expressed as a static zod shape alone.
 */
export const answerQuestionInputSchema = z.object({
  answers: z.record(z.string().min(1), z.string()),
});

export type AnswerQuestionInput = z.infer<typeof answerQuestionInputSchema>;

const supabaseProjectUrlSchema = z
  .string()
  .trim()
  .url("Supabase project URL must be a valid URL")
  .refine((value) => value.startsWith("https://"), "Supabase project URL must use HTTPS");

const postgresConnectionStringSchema = z
  .string()
  .trim()
  .url("Database connection string must be a valid URL")
  .refine(
    (value) => value.startsWith("postgresql://") || value.startsWith("postgres://"),
    "Database connection string must start with postgres:// or postgresql://",
  );

export const saveProjectSupabaseConnectionInputSchema = z.object({
  supabaseUrl: supabaseProjectUrlSchema,
  anonKey: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().trim().min(20, "Supabase anon key is required").optional(),
  ),
  migrationDatabaseUrl: z.preprocess(
    (value) => (value === "" ? undefined : value),
    postgresConnectionStringSchema.optional(),
  ),
});

export type SaveProjectSupabaseConnectionInput = z.infer<
  typeof saveProjectSupabaseConnectionInputSchema
>;
