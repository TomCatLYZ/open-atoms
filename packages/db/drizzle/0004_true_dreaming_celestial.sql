ALTER TYPE "public"."agent_run_status" ADD VALUE 'waiting_for_input' BEFORE 'done';--> statement-breakpoint
ALTER TYPE "public"."run_event_type" ADD VALUE 'ask_user_question' BEFORE 'error';--> statement-breakpoint
ALTER TYPE "public"."run_event_type" ADD VALUE 'ask_user_answer' BEFORE 'error';--> statement-breakpoint
ALTER TABLE "agent_runs" ADD COLUMN "sdk_session_id" text;