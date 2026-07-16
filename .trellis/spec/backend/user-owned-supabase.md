# User-Owned Supabase Connections

## Scenario: Generated-app data plane and automatic migrations

### 1. Scope / Trigger

Trigger code-spec depth whenever a change touches user-owned Supabase for generated apps: connection storage, generated-app env injection, agent migration generation, migration discovery, or migration application.

This is a cross-layer contract: web UI -> owner-scoped API -> encrypted platform DB storage -> worker sandbox env -> generated app -> user Supabase database. The central safety rule is that Atoms' platform Supabase remains the control plane, while user Supabase is only the generated app's data plane.

### 2. Signatures

```ts
// packages/db/src/schema.ts
project_supabase_connections(
  project_id uuid unique,
  supabase_url text,
  anon_key text,
  migration_database_url_encrypted text,
)

project_supabase_migrations(
  project_id uuid,
  connection_id uuid,
  migration_name text,
  checksum text,
  sql text,
  status "pending" | "applying" | "applied" | "failed",
  error text | null,
  applied_at timestamptz | null,
)

// apps/web route handlers
GET    /api/projects/[slug]/supabase
PUT    /api/projects/[slug]/supabase
DELETE /api/projects/[slug]/supabase
GET    /api/projects/[slug]/supabase/migrations
POST   /api/projects/[slug]/supabase/migrations { migrationId: string }
```

Generated apps receive only:

```env
VITE_SUPABASE_URL=<user project url>
VITE_SUPABASE_ANON_KEY=<user anon key>
```

The migration database URL must never be passed to the generated app, sandbox frontend code, or publish build env.

### 3. Contracts

- The authenticated Atoms project owner is the only actor allowed to read, update, delete, list, or apply Supabase connection/migration records.
- `SUPABASE_CONNECTION_ENCRYPTION_KEY` is required before saving or applying a user migration database URL.
- `supabase_url` must be HTTPS.
- `anon_key` is accepted from the user, stored server-side, and returned only as a preview/masked value to the browser.
- The user-provided Supabase Postgres connection string is tested with a small read-only query before saving, encrypted at rest, and never echoed back.
- The worker writes `.env.local` in the sandbox with `VITE_SUPABASE_*` values before agent work and publish builds.
- The agent writes schema changes as SQL files under `supabase/migrations/*.sql`.
- The worker discovers migration files after a run and records new/changed pending migrations.
- Each migration apply requires an explicit user action; no MVP auto-apply.

### 4. Validation & Error Matrix

| Condition | Behavior |
| --- | --- |
| No Atoms session | `401 Unauthorized` |
| Project not owned or absent | `404 Project not found` |
| Invalid Supabase URL | `400` validation error |
| Missing anon key on new connection | `400 Supabase anon key is required` |
| Missing Postgres connection string on new connection | `400 Postgres connection string is required` |
| Database connection test fails | `400` with a redacted error message |
| No user Supabase connection during agent run | Generated app gets blank `VITE_SUPABASE_*`; prompt tells agent to ask before production persistence |
| Migration already applied | Applying is idempotent and returns success |
| Migration SQL fails | Migration becomes `failed`, error is stored/displayed, not marked applied |

### 5. Good / Base / Bad Cases

- Good: a connected project generates `supabase/migrations/20260716123000_create_tasks.sql`; the worker records it as `pending`; the owner reviews SQL and clicks apply; the platform runs it using the encrypted Postgres connection string and marks it `applied`.
- Base: a static landing page has no Supabase connection; preview and publish still work, with blank generated-app Supabase env values.
- Bad: passing Atoms `DATABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, or the user's migration database URL into a generated app or published build. This leaks control-plane or database-admin capability into untrusted frontend code.

### 6. Tests Required

- Unit: connection input validation accepts HTTPS Supabase URL plus Postgres URL and rejects non-HTTPS/non-Postgres input.
- API/service: owner-scoped connection reads/writes/deletes must reject non-owners.
- Worker/prompt: prompt distinguishes connected vs unconnected user Supabase state.
- Integration/manual smoke: connected project can discover a migration file, show it as pending, apply it to a test Supabase database, and publish with the same `VITE_SUPABASE_*` values.

### 7. Wrong vs Correct

#### Wrong

```ts
await execInSandbox(handle, "pnpm build", {
  envs: {
    APP_BASE: appBase,
    DATABASE_URL: process.env.DATABASE_URL ?? "",
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY ?? "",
  },
});
```

This exposes Atoms platform credentials to the generated app build.

#### Correct

```ts
await execInSandbox(handle, "pnpm build", {
  envs: {
    APP_BASE: appBase,
    VITE_SUPABASE_URL: connection?.supabaseUrl ?? "",
    VITE_SUPABASE_ANON_KEY: connection?.anonKey ?? "",
  },
});
```

Only public generated-app data-plane credentials are injected. The migration database URL stays encrypted server-side and is used only by the explicit migration-apply path.
