# Production image for `apps/worker` (implement.md M6, design.md Rollout
# "阶段二" docker-compose target). Built from the *repo root* as context
# (see `docker-compose.prod.yml` and `apps/web/Dockerfile`'s doc comment for
# why a monorepo build needs the whole workspace, not just this one app).
#
# No build step: `apps/worker` runs its TypeScript source directly via `tsx`
# in dev (`pnpm --filter @atoms/worker dev` = `tsx watch src/index.ts`) --
# this image runs the same `tsx`, just without `watch` (see the `start`
# script added to `apps/worker/package.json`), which is enough for a "prod
# mode" MVP milestone without introducing a separate compile step.
#
# `templates/vite-react` (NOT ignored by `.dockerignore`, see its comment) is
# required at runtime: `packages/sandbox/src/template.ts`'s
# `resolveTemplateSourceDir()` reads it from disk (relative to its own
# module location) whenever a brand-new project's sandbox needs seeding.
# Node 22, not 20 -- see `apps/web/Dockerfile`'s doc comment: this repo's
# pinned `pnpm@11.9.0` package manager requires Node >=22.13 to run at all.
FROM node:22-bookworm-slim

RUN corepack enable && corepack prepare pnpm@11.9.0 --activate

# See apps/web/Dockerfile's matching comment: /workspace must be chowned to
# `node` before COPY, not just the files copied into it.
RUN mkdir -p /workspace && chown node:node /workspace
WORKDIR /workspace

# `--chown` hands the copied tree to the `node` user/group (uid/gid 1000,
# built into this base image) -- install and runtime both happen as `node`,
# not root (check-agent fix, 2026-07-15; see apps/web/Dockerfile's matching
# comment for the rationale).
COPY --chown=node:node . .
USER node

# Keep devDependencies (this image needs `tsx`, a devDependency of
# `apps/worker`, to run at all -- see the doc comment above).
RUN pnpm install --frozen-lockfile

ENV NODE_ENV=production

CMD ["pnpm", "--filter", "@atoms/worker", "start"]
