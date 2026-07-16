# user-owned supabase connections

## Technical Design

### Boundary

Keep a hard split between control plane and data plane.

Atoms control plane remains on the platform Supabase:

- Auth for Atoms users.
- Project metadata and ownership.
- Chat history and agent run records.
- Run event history.
- Project snapshots.
- Published build artifacts.

User-owned Supabase is only for the generated app's business data:

- App-specific auth, if the generated app needs end-user accounts.
- App tables.
- App storage.
- App RLS policies.

### Data Model

Add project-scoped connection fields, either as columns on `projects` for MVP simplicity or a separate `project_supabase_connections` table if we want a cleaner future boundary.

Recommended MVP shape: separate table.

- `id uuid primary key`
- `project_id uuid not null unique references projects(id) on delete cascade`
- `supabase_url text not null`
- `anon_key text not null`
- `migration_database_url_encrypted text not null`
- `created_at timestamptz not null default now()`
- `updated_at timestamptz not null default now()`

The anon key is public by Supabase design, but still should not be casually exposed outside the owning project context. The migration database URL is the user's Supabase Postgres connection string. It is sensitive because it can apply DDL/DML. It must be encrypted at rest and never sent to the browser after initial submission.

Add a migration tracking table:

- `id uuid primary key`
- `project_id uuid not null references projects(id) on delete cascade`
- `connection_id uuid not null references project_supabase_connections(id) on delete cascade`
- `migration_name text not null`
- `checksum text not null`
- `sql text not null`
- `status text not null` (`pending`, `applying`, `applied`, `failed`)
- `error text`
- `created_at timestamptz not null default now()`
- `applied_at timestamptz`

Add a unique index on `(connection_id, migration_name)` or `(connection_id, checksum)` depending on final migration naming strategy.

### API and UI

Add owner-scoped route handlers under the project API surface:

- `GET /api/projects/[slug]/supabase`
- `PUT /api/projects/[slug]/supabase`
- `DELETE /api/projects/[slug]/supabase`

Validation should require:

- A plausible Supabase project URL.
- A non-empty anon key.
- A Supabase Postgres connection string usable by the server/worker for migrations.

The connection string should be accepted once, tested server-side with a small read-only query, encrypted, and never echoed back. The UI can show only masked connection status.

Supabase OAuth / Management API project linking is intentionally V2. It should not block the MVP because it adds OAuth app registration, token refresh, scopes, project selection, and a more complex path to database-level migration authority.

UI can start as a compact workbench status/control surface rather than a full settings page. The existing `PublishPanel` top band is a good location for a `Supabase` status button/dialog because it already represents production readiness.

### Agent Runtime Data Flow

When processing an agent run:

1. Load the project.
2. Load its optional Supabase connection.
3. Create or resume the sandbox as today.
4. Ensure generated app environment is available inside the project:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
5. Pass the connection state into `buildSystemPrompt`.

If no connection exists, the prompt tells the agent to ask before implementing production persistence. For prototype-only persistence it may use `localStorage` or IndexedDB.

When the agent needs schema changes, it should write migration SQL into a stable location in the generated project, such as `supabase/migrations/<timestamp>_<slug>.sql`. The worker/platform extracts or receives those migrations and creates pending migration records for user approval/application.

### Publish Data Flow

When building a deployment:

1. Load the optional project Supabase connection.
2. Run `pnpm build` with:
   - `APP_BASE=/apps/{slug}/`
   - `VITE_SUPABASE_URL=<user project url>` when connected.
   - `VITE_SUPABASE_ANON_KEY=<user anon key>` when connected.

This keeps deployed apps consistent with preview.

### Automatic SQL/RLS Migrations

MVP should execute migrations automatically, but only from the server side and only using the stored migration database URL. The generated app never receives this credential.

Flow:

1. Agent writes SQL migration files for required tables, indexes, seed data, and RLS policies.
2. Worker captures the migration files from the sandbox snapshot.
3. Platform records new migrations as `pending`.
4. Workbench shows a concise migration review: migration name, summary, and SQL detail.
5. User explicitly approves this migration apply.
6. Platform applies pending SQL inside a transaction when possible, records `applied`, and exposes failure details if execution fails.

Supabase docs confirm the normal migration model is SQL migration files tracked against the database, and the Supabase CLI can apply migrations to a remote database with `--db-url`. For this product, invoking SQL directly through the server's Postgres client is likely simpler than shelling out to the CLI, but the same credential requirement applies: automatic DDL requires a database connection or equivalent high-privilege authorization.

MVP deliberately requires approval on every migration. A future "auto-apply trusted migrations for this project" switch can be added later, but it should be a separate feature with stronger audit UI and rollback expectations.

### Security

- Never pass Atoms `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`, or platform anon key to generated apps.
- Never ask users for service role keys in MVP.
- Never pass the migration database URL to generated apps, sandbox frontend code, or published build env.
- Store the user's Supabase Postgres connection string encrypted at rest and redact it from logs/errors.
- Treat project Supabase config as owner-scoped project data.
- The generated app must rely on anon key plus user-defined RLS for production access control.
- Show a clear warning that automatic migrations can modify the user's production database and should be reviewed before applying.

### Compatibility

Projects without a connection must behave exactly as they do today.

Existing generated apps can adopt a connection on the next agent run or publish. The platform does not need a migration pass over snapshot contents beyond injecting env values and updating agent instructions.

## Rollout / Rollback

Rollout can ship behind the UI entry point naturally: until a project saves a connection, runtime behavior should remain unchanged.

Rollback is more sensitive once migrations are applied:

- Hide/remove the UI entry point.
- Stop injecting `VITE_SUPABASE_*` envs.
- Stop applying new migrations.
- Do not automatically reverse already-applied user database migrations unless an explicit down migration model is added later.
