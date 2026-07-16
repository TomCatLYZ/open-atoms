import {
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

// ---------------------------------------------------------------------------
// NOTE: Platform authentication is handled by Supabase Auth. User accounts
// live in Supabase's own `auth.users` table, which this package does not
// manage or migrate. `projects.owner_id` stores that `auth.users.id` (uuid)
// without a cross-schema foreign key constraint, since Supabase manages the
// `auth` schema's lifecycle independently of our Drizzle migrations.
// ---------------------------------------------------------------------------

export const projectStatus = pgEnum("project_status", [
  "initializing",
  "active",
  "archived",
]);

export const messageRole = pgEnum("message_role", [
  "user",
  "assistant",
  "system",
]);

export const agentRunStatus = pgEnum("agent_run_status", [
  "queued",
  "running",
  // Paused mid-run because the agent called `AskUserQuestion` and no
  // synchronous answer is available (R3, 2026-07-15, design.md "R3: Ask-user
  // support"). Not terminal -- a `POST .../answer` submission enqueues a
  // *resume* job for this same row, which flips status back to "running".
  // Excluded from `AGENT_RUN_TIMEOUT_MS` bookkeeping: the run process has
  // already exited by the time this status is set, so there is nothing left
  // to time out until the resume job starts its own fresh budget.
  "waiting_for_input",
  "done",
  "failed",
  "cancelled",
]);

export const runEventType = pgEnum("run_event_type", [
  "thought",
  "tool_use",
  "tool_result",
  // The question(s) an `AskUserQuestion` tool call asked, persisted the
  // moment the run pauses (R3, 2026-07-15). Paired with "ask_user_answer"
  // the same way "tool_use"/"tool_result" already pair up.
  "ask_user_question",
  // The user's submitted answer, persisted when the resume job starts
  // processing (not when the API route enqueues it) -- see
  // `apps/worker/src/processRun.ts`.
  "ask_user_answer",
  "error",
  "done",
]);

export const deploymentStatus = pgEnum("deployment_status", [
  "pending",
  "deploying",
  "published",
  "failed",
]);

export const projectSupabaseMigrationStatus = pgEnum(
  "project_supabase_migration_status",
  ["pending", "applying", "applied", "failed"],
);

export const projects = pgTable(
  "projects",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id").notNull(),
    name: text("name").notNull(),
    slug: text("slug").notNull().unique(),
    status: projectStatus("status").notNull().default("initializing"),
    // Object storage key for the latest project file snapshot tarball.
    // Null until the first agent run completes successfully.
    snapshotKey: text("snapshot_key"),
    // The project's currently-reusable E2B sandbox (check-agent fix,
    // 2026-07-15, see design.md D3 / implement.md "沙箱生命周期修复"):
    // sandboxes are scoped to a *project*, not a single run, so consecutive
    // runs try to resume this sandbox instead of always creating a fresh one
    // and destroying it the instant the run finishes. Null when no sandbox
    // is currently tracked (fresh project, or the idle-cleanup pass in
    // `apps/worker/src/sandboxLifecycle.ts` has reclaimed it).
    activeSandboxId: text("active_sandbox_id"),
    // Last time a run actually used `activeSandboxId` (created, resumed, or
    // finished with it). Drives the idle-timeout cleanup in
    // `apps/worker/src/sandboxLifecycle.ts` -- a sandbox idle longer than
    // that threshold is destroyed and these two columns are cleared.
    sandboxLastUsedAt: timestamp("sandbox_last_used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("projects_owner_id_idx").on(table.ownerId)],
);

export const messages = pgTable(
  "messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    role: messageRole("role").notNull(),
    content: text("content").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("messages_project_id_created_at_idx").on(
      table.projectId,
      table.createdAt,
    ),
  ],
);

export const agentRuns = pgTable(
  "agent_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    triggerMessageId: uuid("trigger_message_id").references(
      () => messages.id,
      { onDelete: "set null" },
    ),
    status: agentRunStatus("status").notNull().default("queued"),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    durationMs: integer("duration_ms"),
    sandboxMs: integer("sandbox_ms"),
    error: text("error"),
    // Public HTTPS URL for the run's sandbox dev server (design.md D4),
    // set once the agent calls the `expose_port` tool bridge (implement.md
    // M4). Reset to `null` when a run starts (`processRun.ts`) since this
    // run's own work may restart/modify the dev server it's about to expose
    // again -- not because the sandbox is destroyed: as of the check-agent
    // sandbox-lifecycle fix (implement.md), a project's sandbox is reused
    // across runs and only destroyed after being genuinely idle (see
    // `projects.active_sandbox_id` / `apps/worker/src/sandboxLifecycle.ts`).
    previewUrl: text("preview_url"),
    // The Claude Agent SDK's resumable session id (R3, 2026-07-15,
    // design.md "Schema changes"). Captured on every run's `init` message,
    // not just ask-user ones -- cheap to always record, and it's what a
    // `POST .../answer` resume job passes back in as `Options.resume` to
    // continue the *same* SDK session (not a fresh one) after a
    // `waiting_for_input` pause. Nullable: absent for runs that predate this
    // column, and briefly null for a new run before its `init` message
    // arrives.
    sdkSessionId: text("sdk_session_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (table) => [
    index("agent_runs_project_id_created_at_idx").on(
      table.projectId,
      table.createdAt,
    ),
  ],
);

export const runEvents = pgTable(
  "run_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id")
      .notNull()
      .references(() => agentRuns.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    type: runEventType("type").notNull(),
    payload: jsonb("payload").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("run_events_run_id_seq_idx").on(table.runId, table.seq),
  ],
);

export const deployments = pgTable(
  "deployments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    storagePrefix: text("storage_prefix").notNull(),
    status: deploymentStatus("status").notNull().default("pending"),
    // Failure details (build/upload error message), set when status="failed"
    // (implement.md M5) -- surfaced in the workbench's publish status UI so
    // a failed publish isn't a silent dead end.
    error: text("error"),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("deployments_project_id_version_idx").on(
      table.projectId,
      table.version,
    ),
  ],
);

export const projectSupabaseConnections = pgTable(
  "project_supabase_connections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    supabaseUrl: text("supabase_url").notNull(),
    anonKey: text("anon_key").notNull(),
    migrationDatabaseUrlEncrypted: text("migration_database_url_encrypted").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("project_supabase_connections_project_id_idx").on(table.projectId),
  ],
);

export const projectSupabaseMigrations = pgTable(
  "project_supabase_migrations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => projectSupabaseConnections.id, { onDelete: "cascade" }),
    migrationName: text("migration_name").notNull(),
    checksum: text("checksum").notNull(),
    sql: text("sql").notNull(),
    status: projectSupabaseMigrationStatus("status").notNull().default("pending"),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    appliedAt: timestamp("applied_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("project_supabase_migrations_connection_name_idx").on(
      table.connectionId,
      table.migrationName,
    ),
    index("project_supabase_migrations_project_status_idx").on(
      table.projectId,
      table.status,
    ),
  ],
);

export type Project = typeof projects.$inferSelect;
export type NewProject = typeof projects.$inferInsert;

export type Message = typeof messages.$inferSelect;
export type NewMessage = typeof messages.$inferInsert;

export type AgentRun = typeof agentRuns.$inferSelect;
export type NewAgentRun = typeof agentRuns.$inferInsert;

export type RunEvent = typeof runEvents.$inferSelect;
export type NewRunEvent = typeof runEvents.$inferInsert;

export type Deployment = typeof deployments.$inferSelect;
export type NewDeployment = typeof deployments.$inferInsert;
export type ProjectSupabaseConnection =
  typeof projectSupabaseConnections.$inferSelect;
export type NewProjectSupabaseConnection =
  typeof projectSupabaseConnections.$inferInsert;
export type ProjectSupabaseMigration =
  typeof projectSupabaseMigrations.$inferSelect;
export type NewProjectSupabaseMigration =
  typeof projectSupabaseMigrations.$inferInsert;
