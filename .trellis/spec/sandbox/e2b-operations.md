# E2B Sandbox Operations (`packages/sandbox`)

## Design Recap

- `config.ts` resolves E2B connection (`E2B_API_KEY`, `E2B_BASE_URL` → SDK `domain` override) — this is the **only** place a sandbox endpoint env var is read. Any future CubeSandbox migration (design.md D3) changes only this file.
- `client.ts` wraps the `e2b` SDK's sandbox lifecycle (`create`/`resume`/`exec`/`readFile`/`writeFile`/`exposePort`/`destroy`). Sandboxes are always ephemeral; the Supabase Storage `snapshots` bucket tarball is the sole authoritative project state (`snapshot.ts` + `storage.ts`).
- Custom template (`atoms-vite-react-node20-pnpm`) is built via the `e2b` SDK's JS-native `Template` builder (`template.ts`), not a Dockerfile + E2B CLI — no local Docker required to (re)build it: `pnpm --filter @atoms/sandbox build-template`.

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
