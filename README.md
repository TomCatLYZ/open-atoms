# Atoms

An AI application-generation platform MVP (仿 [atoms.dev](https://atoms.dev) / Lovable):
chat with an AI agent in natural language, it writes and iterates on a real
web app inside an isolated sandbox with a live preview, and you publish it to
this platform's own domain under `/apps/{slug}/`.

See `.trellis/tasks/07-14-ai-app-builder-mvp/` for the full requirements
(`prd.md`), technical design (`design.md`), and execution log
(`implement.md`) this MVP was built against.

## Tech stack

- **Platform app** (`apps/web`): Next.js (App Router) + Tailwind + shadcn/ui.
  Project CRUD, chat, SSE-streamed agent events, code viewer, publish flow,
  and the `/apps/[slug]/...` static-hosting proxy all live here.
- **Agent worker** (`apps/worker`): a standalone Node/BullMQ consumer that
  drives a [Claude Agent SDK](https://github.com/anthropics/claude-agent-sdk-typescript)
  session per chat message, bridging its file/shell tools into a sandbox.
- **Model provider**: Anthropic official, or DeepSeek via its
  Anthropic-compatible endpoint (`ANTHROPIC_BASE_URL=https://api.deepseek.com/anthropic`).
  Selected by `MODEL_PROVIDER` (`packages/queue`'s `modelDefaults.ts` +
  `apps/worker/src/config.ts`).
- **Sandbox**: [E2B](https://e2b.dev) (cloud), coded against its SDK/protocol
  behind a single adapter package (`packages/sandbox`) so a self-hosted
  E2B-protocol-compatible deployment (e.g. CubeSandbox) can be swapped in by
  changing only that package's base URL/API key.
- **Data**: Supabase -- Auth (platform login), Postgres (business tables via
  Drizzle, `packages/db`), and Storage (two buckets: `snapshots` for project
  file tarballs, `deployments` for published app build output).
- **Queue**: Redis + BullMQ (`packages/queue`), shared between `apps/web`
  (producer: enqueue a run/deployment) and `apps/worker` (consumer, and
  run-event pub/sub publisher for the SSE endpoint).
- **Generated-app template**: `templates/vite-react` -- Vite + React +
  TypeScript + Tailwind + React Router + a Supabase client skeleton, with a
  `base` path convention baked in for `/apps/{slug}/` sub-path hosting.

## Repository layout

```
apps/web        Next.js platform (UI + API routes + /apps/* publish proxy)
apps/worker     Agent worker (BullMQ consumer + Claude Agent SDK)
packages/db     Drizzle schema + migrations
packages/queue  BullMQ producer + Redis connection factories (shared by web/worker)
packages/sandbox  E2B protocol adapter (the one place to swap sandbox providers)
packages/shared Shared types / event protocol / small utilities
templates/vite-react  Template every new project starts from
scripts/e2e.ts  Full-platform end-to-end scenario script (see below)
scripts/dev-local.sh  One-command local dev stack (`pnpm dev:all`, see below)
```

## Local development

Prerequisites: Node >=20 (repo is developed against Node 22, required by the
pinned `pnpm@11.9.0` package manager -- see "Environment gotchas" below),
pnpm >=9, a local or reachable Redis instance, a Supabase project, an E2B API
key, and a DeepSeek (or Anthropic) API key.

1. **Install dependencies**

   ```bash
   pnpm install
   ```

2. **Configure environment variables**

   Copy the root `.env.example` to `.env` and fill in real credentials (see
   the full variable reference below). `apps/web` additionally needs its own
   env file, since Next.js only loads env files from its own app directory:

   ```bash
   cp .env.example .env
   cp apps/web/.env.example apps/web/.env.local
   ```

   Keep the values in both files in sync for anything they share
   (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`,
   `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`, `MODEL_PROVIDER`,
   `REDIS_URL`).

3. **Set up Supabase**

   - Create a Supabase project; put its Postgres **Session Pooler** (not the
     direct `db.<ref>.supabase.co` host, and not the 6543 transaction
     pooler -- see "Environment gotchas" below) connection string in
     `DATABASE_URL`.
   - In the Storage tab, create two buckets: `snapshots` (private) and
     `deployments` (**public** -- required for `/apps/[slug]/...` to serve
     published apps without privileged credentials).
   - Email/password auth is enabled by default; no extra Supabase Auth
     configuration is required for local dev.

4. **Run database migrations**

   ```bash
   pnpm db:migrate
   ```

5. **Start everything and try it yourself**

   ```bash
   pnpm dev:all
   ```

   `scripts/dev-local.sh` checks for a local Redis and starts one
   (`redis-server --daemonize yes`) if none is already answering on
   `REDIS_URL`, applies any pending Drizzle migrations, then runs `apps/web`
   and `apps/worker` together in one terminal (output prefixed `[web]` /
   `[worker]`; Ctrl-C stops both). Once you see `[web] ✓ Ready`, open
   [http://localhost:3000](http://localhost:3000) (or whatever port it prints
   -- see "Local port 3000 may already be in use" below), register an
   account, create a project, and start chatting.

   Prefer separate terminals, or already have Redis running some other way?
   Skip the script and run the pieces directly instead:

   ```bash
   pnpm db:migrate
   pnpm dev                         # apps/web, http://localhost:3000
   pnpm --filter @atoms/worker dev  # BullMQ consumer + Claude Agent SDK
   ```

### Running the test/validation scripts

```bash
pnpm lint && pnpm typecheck            # whole repo
pnpm --filter @atoms/sandbox smoke     # M2: sandbox create/seed/dev/snapshot round-trip
pnpm --filter @atoms/worker smoke      # M3: one real agent run end-to-end
pnpm e2e                               # M6: full platform scenario (see below)
```

`scripts/e2e.ts` (`pnpm e2e`) is a self-contained, repeatable scenario script
that spawns real `apps/web`/`apps/worker` processes, registers a throwaway
Supabase Auth user, creates a project, sends three real chat messages
(a todo app, a dark-theme incremental edit, and a deliberate-error /
self-repair exercise), publishes it, and checks the result against every
line of prd.md's Acceptance Criteria -- then tears down everything it
created (test user, project row, sandbox, and Storage objects). It makes
real DeepSeek/E2B/Supabase API calls and will incur real usage; that's
expected, not a bug.

### Environment gotchas (learned the hard way -- see implement.md for full detail)

- **`DATABASE_URL` must use Supabase's Session Pooler** (`aws-0-<region>.pooler.supabase.com:5432`,
  user `postgres.<project-ref>`), not the direct `db.<project-ref>.supabase.co:5432`
  host (IPv6-only; silently unreachable from IPv4-only networks) and not the
  6543 transaction pooler (doesn't support prepared statements, which Drizzle
  relies on).
- **DeepSeek uses `ANTHROPIC_AUTH_TOKEN`**, not `ANTHROPIC_API_KEY` --
  `apps/worker/src/config.ts` sets `ANTHROPIC_BASE_URL` +
  `ANTHROPIC_AUTH_TOKEN` for the `deepseek` provider so the Claude Agent
  SDK's CLI doesn't reject a non-Anthropic-formatted key.
- **This repo's pinned package manager (`pnpm@11.9.0`) requires Node >=22.13
  to run at all** (it fails at startup on Node 20 with
  `ERR_UNKNOWN_BUILTIN_MODULE: node:sqlite`). The E2B sandbox *template*
  (`packages/sandbox/src/template.ts`) is unrelated and intentionally still
  Node 20 inside the sandbox image itself.
- **Local port 3000 may already be in use** by something unrelated to this
  repo on your machine -- both `scripts/e2e.ts` and manual `pnpm dev` will
  need a different port in that case (`PORT=3001 pnpm dev`, etc). This is a
  machine-specific quirk, not a code limitation.

## Environment variables

Full reference: see the comments in `.env.example` (repo root) and
`apps/web/.env.example`. Summary:

| Variable | Used by | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | web, worker | Supabase project URL. Public (also inlined into the browser bundle at build time). |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | web | Supabase anon key for the browser-side Supabase Auth client. Public. |
| `SUPABASE_SERVICE_ROLE_KEY` | web (privileged routes), worker | Server-only. Storage bucket access (snapshots/deployments), never sent to the browser. |
| `DATABASE_URL` | web, worker, `packages/db` | Postgres connection string (Supabase Session Pooler -- see gotchas above). |
| `SUPABASE_CONNECTION_ENCRYPTION_KEY` | web, worker, `packages/db` | Server-only secret used to encrypt user-provided Supabase Postgres connection strings for generated-app migrations. |
| `MODEL_PROVIDER` | worker (and web, to record on new `agent_runs` rows) | `"anthropic"` or `"deepseek"`. Selects the Claude Agent SDK's upstream provider. |
| `ANTHROPIC_API_KEY` | worker | Required when `MODEL_PROVIDER=anthropic`. |
| `DEEPSEEK_API_KEY` | worker | Required when `MODEL_PROVIDER=deepseek`. |
| `MODEL_NAME` | worker (optional) | Overrides the default model id (`claude-sonnet-4-5`). |
| `E2B_API_KEY` | worker, `packages/sandbox` | E2B API key for sandbox create/resume/exec/files. |
| `E2B_BASE_URL` | worker, `packages/sandbox` (optional) | Overrides E2B's API base URL, e.g. to point at a self-hosted CubeSandbox deployment. |
| `REDIS_URL` | web, worker, `packages/queue` | BullMQ queue + run-event pub/sub. Defaults to `redis://localhost:6379`. |
| `AGENT_MAX_TURNS` | worker (optional) | Per-run turn budget (default 50). |
| `AGENT_RUN_TIMEOUT_MS` | worker (optional) | Per-run wall-clock timeout (default 10 minutes). |
| `SANDBOX_IDLE_TIMEOUT_MS` | worker (optional) | How long a project's sandbox may sit idle before being reclaimed (default 30 minutes). |
| `WEB_PORT` | `docker-compose.prod.yml` (optional) | Host port to publish `web`'s container port 3000 on (default `3000`). |

## Deployment

### Local / dev docker-compose (this session's scope)

`docker-compose.prod.yml` builds `apps/web` and `apps/worker` from their own
`Dockerfile`s (repo root as build context, since this is a pnpm monorepo) and
runs them alongside a `redis` service. Supabase, the model provider, and E2B
are all external managed services reached over the internet exactly like
local `pnpm dev` -- only Redis needs to run as part of this stack.

```bash
docker compose -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml ps
curl http://localhost:3000/api/health
docker compose -f docker-compose.prod.yml down
```

Requires a real `.env` at the repo root (same file `pnpm dev` uses) --
compose auto-loads it both for the two `NEXT_PUBLIC_*` Next.js build args and
as each service's runtime `env_file:`.

This has been validated locally in this session (all three services build,
start, and `web`'s healthcheck passes); it has **not** been deployed to any
remote host, domain, or Cloudflare Tunnel -- see below.

### Stage two: public deployment (not executed in this session -- your turn)

Per this project's `design.md` ("Rollout / Rollback -- 阶段二"), the intended
path to a stable, public deployment is:

1. Provision a Tencent Cloud Hong Kong region lightweight server (free trial
   tier is enough to start).
2. Get a domain (free via `eu.org`, or a low-cost promo TLD) and add it as a
   Cloudflare zone.
3. `git clone` this repo onto the host, copy `.env.example` to `.env` with
   **separate, production-only** credentials (do not reuse your local dev
   Supabase project).
4. `docker compose -f docker-compose.prod.yml up -d` on that host.
5. Set up a named Cloudflare Tunnel (`cloudflared tunnel create` / `route
   dns` / `service install`) pointing at the `web` container's port -- not
   the free `trycloudflare.com` quick tunnel, which doesn't support SSE and
   caps concurrency, both of which this platform's streaming chat depends on.
6. Verify the full flow over the public domain, including that
   `/api/runs/*/events` actually streams as `eventsource`, not just loads
   once.

**This is explicitly a follow-up step for you to run, not something this
session executes**: it requires purchasing/registering a domain and
provisioning a cloud host, both of which need real identity/payment
information no agent can supply on your behalf. The full step-by-step
Runbook (including rollback) is written out in
`.trellis/tasks/07-14-ai-app-builder-mvp/design.md`'s "阶段二部署 Runbook"
section -- follow it literally when you're ready to go public.

## Scope

See `prd.md` for the full Requirements/Acceptance Criteria and the explicit
"Out of Scope" list for this MVP (multi-agent team mode, App World / Remix,
credit billing, custom domains, SEO/ads tooling, GitHub sync, in-browser code
editing, etc. -- all deferred to later phases).

## License

This project is licensed under the GNU Affero General Public License v3.0
only. See [LICENSE](./LICENSE) for the full text.
