# E2B Sandbox Operations (`packages/sandbox`)

## Convention: deleting a `projects` row must also delete its Storage objects

Postgres cascades (`ON DELETE CASCADE`) only cover other Postgres rows (`messages`/`agent_runs`/`run_events`/`deployments`) — they do **not** touch Supabase Storage. A project's `snapshots` bucket object(s) and `deployments/{projectId}/...` prefix are addressed by `projectId`, not by a foreign key Postgres knows about, so nothing reclaims them automatically.

This was a real, live bug (found by a check agent during M6, root-caused a "why are there orphan Storage prefixes with no owning project row" observation from an earlier milestone): `deleteProjectBySlugForOwner` only ran the DB delete, silently leaking that project's Storage objects on every real deletion, forever. Fixed by calling `deleteSnapshot`/`deleteDeploymentPrefix` (both best-effort — log and continue on failure, don't block the user-visible delete on a Storage hiccup) **before** the DB delete.

**Rule**: any current or future code path that deletes a `projects` row (user-initiated delete, admin tooling, a cleanup script) must also delete that project's `snapshots` and `deployments` Storage objects. Do not assume "the DB row is gone" implies "the Storage objects are gone" — they never are, for any project, unless explicitly deleted.

Import via `@atoms/sandbox/deployments` and `@atoms/sandbox/storage` subpath exports (not the package root) from `apps/web` — this avoids pulling the `e2b` SDK (and its dependency tree) into the web app's bundle just to call a Storage helper.

## Design Recap

- `config.ts` resolves E2B connection (`E2B_API_KEY`, `E2B_BASE_URL` → SDK `domain` override) — this is the **only** place a sandbox endpoint env var is read. Any future CubeSandbox migration (design.md D3) changes only this file.
- `client.ts` wraps the `e2b` SDK's sandbox lifecycle (`create`/`resume`/`exec`/`readFile`/`writeFile`/`exposePort`/`destroy`). The Supabase Storage `snapshots` bucket tarball is the sole authoritative project state (`snapshot.ts` + `storage.ts`) — a sandbox can always be destroyed and reconstructed from it.
- Custom template (`atoms-vite-react-node20-pnpm`) is built via the `e2b` SDK's JS-native `Template` builder (`template.ts`), not a Dockerfile + E2B CLI — no local Docker required to (re)build it: `pnpm --filter @atoms/sandbox build-template`.

## Sandbox lifecycle is project-scoped, not per-run (`apps/worker/src/sandboxLifecycle.ts`)

**Do not destroy a sandbox at the end of every agent run.** An earlier version of `processRun.ts` did exactly that (unconditional `destroySandbox` in `finally`), which contradicted design.md D3 ("create/resume on demand, destroy on idle timeout") and broke two prd.md acceptance criteria: the preview must stay interactive after generation finishes, and a follow-up message must incrementally edit the same running project, not rebuild it. The bug was invisible to a single-run smoke test — it only showed up when checking the preview *after* the run had completed.

- `projects.active_sandbox_id` / `projects.sandbox_last_used_at` track which sandbox (if any) currently backs a project.
- `processAgentRun` calls `tryResumeProjectSandbox` first; only falls back to creating a fresh sandbox + restoring the latest snapshot when there's no tracked sandbox or the resume fails (sandbox expired/evicted).
- `active_sandbox_id` is persisted **immediately** after a sandbox is created/resumed (before the agent does any work) — not just at the end of the run — so a crash mid-run doesn't orphan a sandbox that never gets tracked (and therefore never cleaned up).
- `previewUrl` carries forward from the project's most recent run that actually had one, and is only reset to `null` when a genuinely fresh sandbox was created — otherwise a run where the agent reuses an already-running dev server (no new `expose_port` call) would incorrectly blank out a still-working preview.
- `cleanupIdleProjectSandboxes()` (default 30 min idle timeout, `SANDBOX_IDLE_TIMEOUT_MS` override) runs best-effort at the top of every `processAgentRun` call rather than as a separate cron/scheduler process — simple, and sufficient given run frequency is the only thing driving sandbox churn in this MVP.
- Any code/prompt text that asserts "the sandbox is destroyed after every run" is stale — grep for it (`tools.ts`, `systemPrompt.ts` were both found and fixed) before trusting comments over this file.

### Related gotcha: transient infra errors before the run's own try/catch

If something throws *before* `processAgentRun`'s internal try/catch is entered (e.g. a transient Postgres pooler connect-timeout on the very first query), the run is left stuck in `queued`/`running` forever — BullMQ won't retry by design (`attempts: 1`, see M3 notes), and nothing else marks it failed. `runWorker.ts` has a `worker.on("failed")` safety net that marks the run `failed` if and only if it isn't already in a terminal state — don't remove this thinking it's redundant with the in-function try/catch; it covers a different failure window.

## Scenario: Writing to a path that may already exist in a sandbox

### 1. Scope / Trigger
Infra integration (sandbox file I/O contract). Triggers code-spec depth: this is a cross-call contract every sandbox-writing feature must follow, not a one-off detail — snapshot restore, agent file edits, and any future "reseed the same sandbox" flow all hit this path.

### 2. Signatures
```ts
// packages/sandbox/src/client.ts
async function writeFileToSandbox(sandbox: Sandbox, path: string, content: string | Uint8Array, opts?: { user?: string }): Promise<void>
async function writeFileToSandboxOverwriting(sandbox: Sandbox, path: string, content: string | Uint8Array, opts?: { user?: string }): Promise<void>
```

### 3. Contracts
- `DEFAULT_SANDBOX_USER = "user"` (in `config.ts`) — every `client.ts` file/exec call passes `user: DEFAULT_SANDBOX_USER` explicitly; never rely on the SDK/envd's implicit per-call default (observed to be inconsistent during debugging).
- `writeFileToSandboxOverwriting` runs `rm -f <path>` (as `DEFAULT_SANDBOX_USER`) immediately before the SDK's `files.write` call.

### 4. Validation & Error Matrix
| Condition | Behavior |
|---|---|
| Path does not yet exist in the sandbox | Plain `files.write` succeeds |
| Path already exists (any owner/mode — verified independent of permission bits) | Plain `files.write` fails: `500: error opening file: open <path>: permission denied` |
| Path already exists, using `writeFileToSandboxOverwriting` | `rm -f` then `files.write` succeeds |

### 5. Good/Base/Bad Cases
- **Good**: any call site that writes to a fixed, reusable scratch path (e.g. `/tmp/atoms-snapshot.tar.gz` used by both capture and restore) uses `writeFileToSandboxOverwriting`.
- **Base**: writing to a genuinely fresh path per call (e.g. a uniquely-named temp file per invocation) — plain `writeFileToSandbox` is fine since the path never pre-exists.
- **Bad** (the bug this fixed): `snapshot.ts`'s `seedSandboxDirectory`/`restoreSnapshotIntoSandbox` both wrote to the same fixed path using plain `writeFileToSandbox`. The capture→restore round trip (write snapshot tarball, later write it again during a restore of the same sandbox) hit the pre-existing-path case and failed with the 500 above — reproduced in isolation, confirmed unrelated to uid/permission bits.

### 6. Tests Required
- Integration (exercised by `packages/sandbox/scripts/smoke.ts`): create sandbox → seed → capture snapshot → restore snapshot into the **same** sandbox → assert no error and file contents match. This is the regression test for this exact bug; don't remove the round-trip assertion from the smoke script.

### 7. Wrong vs Correct

**Wrong**
```ts
// Reusing a fixed scratch path across multiple writes in the same sandbox lifetime
await sandbox.files.write(SCRATCH_TARBALL_PATH, data, { user: "user" });
// ...later, same sandbox, same path...
await sandbox.files.write(SCRATCH_TARBALL_PATH, data2, { user: "user" }); // 500 permission denied
```

**Correct**
```ts
async function writeFileToSandboxOverwriting(sandbox: Sandbox, path: string, content: string | Uint8Array) {
  await sandbox.commands.run(`rm -f ${path}`, { user: DEFAULT_SANDBOX_USER });
  await sandbox.files.write(path, content, { user: DEFAULT_SANDBOX_USER });
}
```

## Other gotchas

- **`Template.copy()` creates the destination directory as root.** If a later step runs a command as a non-root user (e.g. `pnpm install` as `user`) against that directory, it fails with `EACCES`. Fix: `makeDir(dest, { user: "user" })` before `copy()` in the template build (`template.ts`).
- **Pinning pnpm's version via `corepack prepare pnpm@X --activate` is unreliable in the template build environment** — it was observed to resolve to pnpm 11.x (which requires Node ≥22.13, conflicting with the node20 base image) instead of the pinned version. Use `npm install -g pnpm@<exact-version>` (as root) instead for a reliable pin.
- **Vite's default `server.allowedHosts` check rejects E2B's proxy Host header.** The dev server preview URL is served through E2B's dynamic-hostname proxy; Vite's host-check middleware 403s it by default. Set `server.allowedHosts: true` in `templates/vite-react/vite.config.ts` — safe here because the sandbox itself is already the isolation boundary (untrusted code never runs outside E2B regardless of this setting).
