ALTER TABLE "projects" ADD COLUMN "active_sandbox_id" text;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "sandbox_last_used_at" timestamp with time zone;