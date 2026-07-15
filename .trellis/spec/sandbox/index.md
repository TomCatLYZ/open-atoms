# Sandbox (E2B) Guidelines Index

> **Scope**: `packages/sandbox` in the `atoms` MVP project (`.trellis/tasks/07-14-ai-app-builder-mvp/`). This is a new category, not part of the generic Cloudflare Workers template the rest of `.trellis/spec/` was seeded from — see [backend/index.md](../backend/index.md) for that stack-mismatch note. Sandbox code runs server-side only, invoked by `apps/worker` (never `apps/web`).

## Documentation Files

| File | Description | When to Read |
|---|---|---|
| [e2b-operations.md](./e2b-operations.md) | E2B SDK lifecycle wrapper, custom template builds, file write gotchas | Any change touching `packages/sandbox` or sandbox-backed features (agent tool bridge, snapshot persistence, preview) |

## Core Rules Summary

| Rule | Reference |
|---|---|
| Never write to a sandbox path that might already exist without clearing it first | [e2b-operations.md § File write gotcha](./e2b-operations.md#scenario-writing-to-a-path-that-may-already-exist-in-a-sandbox) |
| `E2B_BASE_URL` is the single switch point for CubeSandbox migration — no other file should read a sandbox endpoint env var | [e2b-operations.md](./e2b-operations.md) |
| Sandbox lifecycle is project-scoped (resume-first, idle-timeout cleanup), not destroyed at the end of every run | [e2b-operations.md § project-scoped lifecycle](./e2b-operations.md#sandbox-lifecycle-is-project-scoped-not-per-run-appsworkersrcsandboxlifecyclets) |
| The Supabase Storage snapshot tarball is the sole authoritative project state — a sandbox can always be rebuilt from it | [e2b-operations.md](./e2b-operations.md) |
| Always pass explicit `user: "user"` on sandbox file/exec calls, don't rely on SDK/envd implicit default | [e2b-operations.md](./e2b-operations.md) |
