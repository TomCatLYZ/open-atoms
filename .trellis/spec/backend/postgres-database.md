# Postgres + Drizzle (this project's actual backend stack)

> **Stack correction**: `database.md` in this directory documents Cloudflare Workers + libSQL/Turso (edge SQLite) — that is Trellis' generic starter template, **not** what this project uses. This project (`atoms` MVP, see `.trellis/tasks/07-14-ai-app-builder-mvp/design.md`) runs `apps/web` as a persistent Next.js Node server and `apps/worker` as a persistent BullMQ worker, both connecting directly over TCP to **Supabase Postgres** via `node-postgres` + Drizzle. None of `database.md`'s Cloudflare Workers pitfalls apply here (no subrequest limit, no edge driver variants, no `c.env` wiring) — ignore that file for this project; use this one.

## Connection Pattern

`packages/db/src/client.ts` exports a lazy `getDb()` (not a module-level singleton created at import time), so importing the package never throws when `DATABASE_URL` is unset — the error surfaces only when a query actually runs, with a clear message pointing at the missing env var. Both `apps/web` and `apps/worker` import `getDb()` from `@atoms/db`, never construct their own client.

## Gotcha: `DATABASE_URL` must use the Session Pooler host, not the direct host

Supabase's direct connection host (`db.<project-ref>.supabase.co:5432`) is **IPv6-only**. On any network/sandbox without IPv6 egress, connecting to it doesn't fail loudly — TCP connects, but the server never responds to the Postgres `SSLRequest` handshake, so drivers hang until they time out (`CONNECT_TIMEOUT`, or a bare `unexpected eof` from `openssl s_client`). Verified in this project's dev sandbox (2026-07-15): `getent hosts` resolves the direct host, raw TCP connect "succeeds", but a real SSLRequest probe gets no response and the socket just closes.

**Fix**: use the **Session Pooler** connection string instead — `postgresql://postgres.<project-ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres` (get the exact host/region from the Supabase dashboard's connection-string picker). Use port **5432** (session mode), not **6543** (transaction mode) — the transaction pooler runs PgBouncer in a mode that doesn't support prepared statements, which Drizzle relies on by default.

This project's `DATABASE_URL` (root `.env`) is already set to the session pooler form. If a fresh environment (new dev machine, CI, another sandbox) hits `DATABASE_URL` timeouts, check IPv6 egress first — this is almost certainly the cause, not a code bug.

## Gotcha: detecting a Postgres unique_violation through Drizzle's error wrapping

**Never check `(error as { code?: unknown }).code` directly to detect a `23505 unique_violation`.** `drizzle-orm@0.45.2` wraps every query error in a `DrizzleQueryError`, whose own `.code` is `undefined` — the real Postgres error (with `.code === "23505"`) is nested one level down as `error.cause`. A private `isUniqueViolation` that checks `.code` directly will **never match** and the "retry on race" branch becomes dead code that's easy to believe is working (it passes a happy-path test; it only fails under real concurrency).

This was caught by a real concurrency test, not by reading the code: 5 parallel `createAndEnqueueDeployment` calls for the same project (and separately, 5 parallel `createProject` calls with the same name) threw an uncaught `DrizzleQueryError` instead of retrying with a suffix — the exact scenario section 4 below describes as "should be effectively unreachable" was in fact happening every time.

**Fix**: use the shared helpers in `packages/shared/src/dbErrors.ts` — `isPostgresUniqueViolation(error)` / `extractPostgresErrorCode(error)`, which unwrap `.cause` **recursively** (not just one level, in case a future driver/ORM version adds another wrapping layer). Every unique-constraint retry site in this project (project slug creation, deployment version allocation) must use these, not a local reimplementation.

## Scenario: Unique slug generation on insert

### 1. Scope / Trigger
Any insert that must generate a unique, human-readable key (e.g., `projects.slug`) from user input where collisions are possible (two users naming a project the same thing). Triggers code-spec depth: DB schema has a `UNIQUE` constraint, and the race is a cross-request concurrency contract, not a single-request detail.

### 2. Signatures
```ts
// packages/shared/src/slug.ts
function slugify(input: string): string
function generateSlugCandidate(name: string): string
function withUniqueSuffix(base: string, attempt: number): string

// apps/web/src/lib/projects.ts
async function createProject(ownerId: string, name: string): Promise<Project>

// packages/shared/src/dbErrors.ts — shared, unwraps DrizzleQueryError.cause recursively
function isPostgresUniqueViolation(err: unknown): boolean
```

### 3. Contracts
- `projects.slug` — `text`, `UNIQUE NOT NULL`, generated server-side, never user-supplied directly.
- `createProject` retries insert up to a bounded attempt count, appending a suffix (`withUniqueSuffix`) on each collision; exhausting attempts throws (caller surfaces a 500 — this path should be effectively unreachable in practice).

### 4. Validation & Error Matrix
| Condition | Behavior |
|---|---|
| Slug candidate free | Insert succeeds on first attempt |
| Slug candidate taken (race lost after a pre-check) | Postgres raises `23505 unique_violation` on `INSERT` → caught, retried with suffixed slug |
| Any other DB error during insert | Re-thrown as-is, not swallowed |
| Retry attempts exhausted | Throws — surfaces as 500 (bounded, should not happen in normal use) |

### 5. Good/Base/Bad Cases
- **Good**: insert wrapped in `try/catch`, catch checks the Postgres error `code === "23505"` specifically, retries with a new suffixed candidate.
- **Base**: single insert, no pre-check at all, relies entirely on catching `23505` — also correct, simpler, but was not the path chosen here (a pre-check `findFirst` is used first to avoid burning suffix attempts in the common no-collision case, then the catch handles the race that slips through).
- **Bad** (the bug this fixed): `findFirst` pre-check to see if the slug exists, then unconditional `insert` with no `try/catch` — under concurrent requests generating the same base slug, both requests can pass the pre-check before either inserts, and the loser's `INSERT` throws an unhandled `23505`, surfacing as a raw 500 instead of retrying.

### 6. Tests Required
- Unit: `isPostgresUniqueViolation` returns `true` for a raw error with `code: "23505"` **and** for one wrapped in `DrizzleQueryError` (`.cause.code === "23505"`), `false` for other codes/error shapes.
- Integration (must be a *real concurrent* test, not sequential calls): fire N parallel `createProject` calls with the same `name` (or N parallel deployment-version allocations for the same project) against the real Postgres instance; assert all succeed with distinct slugs/versions and none throw. A sequential/awaited-one-at-a-time test will not catch the wrapping bug described above — it only reproduces under genuine concurrency.

### 7. Wrong vs Correct

**Wrong** (both the TOCTOU shape and the "checks `.code` directly" shape are wrong)
```ts
// TOCTOU: check-then-insert with no catch at all
const existing = await db.query.projects.findFirst({ where: eq(projects.slug, slug) });
if (!existing) {
  return db.insert(projects).values({ slug, ownerId, name }).returning();
}

// Looks safe, but silently never retries: DrizzleQueryError.code is undefined
function isUniqueViolation(err: unknown): boolean {
  return (err as { code?: string }).code === "23505"; // always false in practice
}
```

**Correct**
```ts
import { isPostgresUniqueViolation } from "@atoms/shared";

try {
  return await db.insert(projects).values({ slug, ownerId, name }).returning();
} catch (err) {
  if (isPostgresUniqueViolation(err)) {
    // fall through to suffix-retry loop
  } else {
    throw err;
  }
}
```
