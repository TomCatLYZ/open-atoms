import { z } from "zod";

export const createProjectInputSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(100),
});

export type CreateProjectInput = z.infer<typeof createProjectInputSchema>;

export const sendMessageInputSchema = z.object({
  content: z.string().trim().min(1, "Message is required").max(8000),
});

export type SendMessageInput = z.infer<typeof sendMessageInputSchema>;
