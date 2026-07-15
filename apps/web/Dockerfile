# Production image for `apps/web` (implement.md M6, design.md Rollout
# "阶段二" docker-compose target). Built from the *repo root* as context
# (see `docker-compose.prod.yml`) since this is a pnpm monorepo: the Next.js
# app depends on sibling workspace packages (`@atoms/db`/`@atoms/queue`/
# `@atoms/sandbox`/`@atoms/shared`) that ship raw TypeScript source with no
# build step of their own (see those packages' own comments) -- Next's
# `transpilePackages` (next.config.ts) compiles them as part of this build.
#
# Deliberately a single stage rather than a slimmed-down multi-stage/
# `output: "standalone"` build: pnpm's workspace `node_modules` are a tree of
# symlinks into a content-addressable store, which is easy to get wrong
# copying `--from=` a previous stage (dangling symlinks). Simpler and
# correct beats a smaller image for this MVP milestone; revisit if image
# size/build time becomes a real problem.
# Node 22, not 20: this repo's pinned package manager (`pnpm@11.9.0`, see
# `package.json#packageManager`) requires Node >=22.13 to even run (confirmed
# empirically -- pnpm 11 fails at startup with `ERR_UNKNOWN_BUILTIN_MODULE:
# node:sqlite` on Node 20). This is a different constraint than the E2B
# sandbox *template* (`packages/sandbox/src/template.ts`), which is pinned to
# Node 20 for unrelated reasons (that image installs its own standalone pnpm
# binary, not this repo's corepack-managed one) -- the two are independent.
FROM node:22-bookworm-slim

# Pin the same pnpm version as this repo's `package.json#packageManager` so
# `--frozen-lockfile` resolves identically to local dev.
RUN corepack enable && corepack prepare pnpm@11.9.0 --activate

# Create /workspace owned by `node` up front -- `WORKDIR` alone would create
# it as root, and a subsequent `COPY --chown=node:node` only chowns the
# files/directories it copies IN, not the pre-existing `/workspace` directory
# entry itself, which would leave pnpm unable to write its own temp files
# directly under /workspace as the unprivileged `node` user (confirmed by
# hand: `EACCES` on `/workspace/_tmp_*` without this step).
RUN mkdir -p /workspace && chown node:node /workspace
WORKDIR /workspace

# Full monorepo context (see `.dockerignore` for what's excluded -- notably
# `node_modules`, `.env*`, and Trellis/agent-only directories). `--chown`
# hands the copied tree to the `node` user/group (uid/gid 1000, built into
# this base image) so the rest of the build -- and the running container --
# never needs root: install/build/runtime all happen as `node`, not root
# (check-agent fix, 2026-07-15; a compromised app process running as root
# inside the container is a needlessly larger blast radius than one running
# as an unprivileged user, even though the sandbox for untrusted *generated*
# code is E2B, not this container -- see design.md D3's "安全边界" note).
COPY --chown=node:node . .
USER node

# `NODE_ENV` is intentionally NOT set to "production" before this install --
# building Next.js needs its devDependencies (typescript, tailwind, eslint
# types, ...). It's set further down, after the build, for the app's own
# runtime behavior.
RUN pnpm install --frozen-lockfile

# `NEXT_PUBLIC_*` env vars are inlined into the client-side bundle at BUILD
# time by Next.js, not read at container start -- so they must be supplied as
# build args (see docker-compose.prod.yml's `build.args`), not just as
# runtime `environment:`/`env_file:` entries. Both are the anon-key/URL pair
# that's already documented as "safe to expose to the browser" (see
# `.env.example`), so passing them as build args (visible in image history)
# is an acceptable tradeoff, unlike the service-role key which is never
# passed this way.
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_ANON_KEY
ENV NEXT_PUBLIC_SUPABASE_URL=${NEXT_PUBLIC_SUPABASE_URL}
ENV NEXT_PUBLIC_SUPABASE_ANON_KEY=${NEXT_PUBLIC_SUPABASE_ANON_KEY}

RUN pnpm --filter @atoms/web build

ENV NODE_ENV=production
EXPOSE 3000

CMD ["pnpm", "--filter", "@atoms/web", "start"]
