CREATE TYPE "public"."project_supabase_migration_status" AS ENUM('pending', 'applying', 'applied', 'failed');--> statement-breakpoint
CREATE TABLE "project_supabase_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"supabase_url" text NOT NULL,
	"anon_key" text NOT NULL,
	"migration_database_url_encrypted" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "project_supabase_migrations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"migration_name" text NOT NULL,
	"checksum" text NOT NULL,
	"sql" text NOT NULL,
	"status" "project_supabase_migration_status" DEFAULT 'pending' NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"applied_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "project_supabase_connections" ADD CONSTRAINT "project_supabase_connections_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_supabase_migrations" ADD CONSTRAINT "project_supabase_migrations_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_supabase_migrations" ADD CONSTRAINT "project_supabase_migrations_connection_id_project_supabase_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."project_supabase_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_supabase_connections_project_id_idx" ON "project_supabase_connections" USING btree ("project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "project_supabase_migrations_connection_name_idx" ON "project_supabase_migrations" USING btree ("connection_id","migration_name");--> statement-breakpoint
CREATE INDEX "project_supabase_migrations_project_status_idx" ON "project_supabase_migrations" USING btree ("project_id","status");