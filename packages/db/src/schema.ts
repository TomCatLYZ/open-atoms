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
  "done",
  "failed",
  "cancelled",
]);

export const runEventType = pgEnum("run_event_type", [
  "thought",
  "tool_use",
  "tool_result",
  "error",
  "done",
]);

export const deploymentStatus = pgEnum("deployment_status", [
  "pending",
  "deploying",
  "published",
  "failed",
]);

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
