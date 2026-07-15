/**
 * Thin wrapper around the `e2b` SDK exposing exactly the operations the
 * agent worker (M3) needs: create/resume/exec/readFile/writeFile/exposePort/
 * destroy. Keeping the surface narrow means the only place that needs to
 * change to target a self-hosted CubeSandbox deployment is `config.ts`.
 */
import { Sandbox as E2BSandbox } from "e2b";

import {
  DEFAULT_SANDBOX_TIMEOUT_MS,
  DEFAULT_SANDBOX_USER,
  getSandboxConnectionConfig,
  getSandboxTemplateName,
} from "./config";

/** Opaque handle returned by `createSandbox`/`resumeSandbox`. */
export type SandboxHandle = {
  readonly sandboxId: string;
  /** The underlying `e2b` SDK sandbox instance, for advanced use. */
  readonly raw: E2BSandbox;
};

export type CreateSandboxOptions = {
  /** Template name/ID; defaults to `getSandboxTemplateName()`. */
  template?: string;
  timeoutMs?: number;
  metadata?: Record<string, string>;
  envs?: Record<string, string>;
};

export type ResumeSandboxOptions = {
  timeoutMs?: number;
};

function toHandle(sandbox: E2BSandbox): SandboxHandle {
  return { sandboxId: sandbox.sandboxId, raw: sandbox };
}

/** Creates a fresh sandbox from the configured template. */
export async function createSandbox(options: CreateSandboxOptions = {}): Promise<SandboxHandle> {
  const { apiKey, domain } = getSandboxConnectionConfig();
  const template = options.template ?? getSandboxTemplateName();
  const sandbox = await E2BSandbox.create(template, {
    apiKey,
    domain,
    timeoutMs: options.timeoutMs ?? DEFAULT_SANDBOX_TIMEOUT_MS,
    metadata: options.metadata,
    envs: options.envs,
  });
  return toHandle(sandbox);
}

/**
 * Resumes (or connects to) an existing sandbox by ID. If the sandbox was
 * paused, the `e2b` SDK resumes it automatically.
 */
export async function resumeSandbox(
  sandboxId: string,
  options: ResumeSandboxOptions = {},
): Promise<SandboxHandle> {
  const { apiKey, domain } = getSandboxConnectionConfig();
  const sandbox = await E2BSandbox.connect(sandboxId, {
    apiKey,
    domain,
    timeoutMs: options.timeoutMs ?? DEFAULT_SANDBOX_TIMEOUT_MS,
  });
  return toHandle(sandbox);
}

/** Checks whether a sandbox is still running (vs. paused/destroyed). */
export async function isSandboxRunning(handle: SandboxHandle): Promise<boolean> {
  return handle.raw.isRunning();
}

export type ExecOptions = {
  cwd?: string;
  envs?: Record<string, string>;
  timeoutMs?: number;
  onStdout?: (data: string) => void;
  onStderr?: (data: string) => void;
  /** OS user to run as; defaults to `DEFAULT_SANDBOX_USER`. */
  user?: string;
};

export type ExecResult = {
  exitCode: number;
  stdout: string;
  stderr: string;
};

/** Runs a command inside the sandbox and waits for it to finish. */
export async function execInSandbox(
  handle: SandboxHandle,
  cmd: string,
  options: ExecOptions = {},
): Promise<ExecResult> {
  const result = await handle.raw.commands.run(cmd, {
    cwd: options.cwd,
    envs: options.envs,
    timeoutMs: options.timeoutMs,
    background: false,
    onStdout: options.onStdout,
    onStderr: options.onStderr,
    user: options.user ?? DEFAULT_SANDBOX_USER,
  });
  return {
    exitCode: result.exitCode,
    stdout: result.stdout,
    stderr: result.stderr,
  };
}

export type BackgroundProcessHandle = {
  pid: number;
  kill: () => Promise<boolean>;
};

/**
 * Starts a long-running command (e.g. `pnpm dev`) in the background and
 * returns immediately with a handle to kill it later.
 */
export async function execInSandboxBackground(
  handle: SandboxHandle,
  cmd: string,
  options: Omit<ExecOptions, "timeoutMs"> = {},
): Promise<BackgroundProcessHandle> {
  const commandHandle = await handle.raw.commands.run(cmd, {
    cwd: options.cwd,
    envs: options.envs,
    background: true,
    onStdout: options.onStdout,
    onStderr: options.onStderr,
    user: options.user ?? DEFAULT_SANDBOX_USER,
  });
  return {
    pid: commandHandle.pid,
    kill: () => commandHandle.kill(),
  };
}

export type FileOptions = {
  /** OS user to run as; defaults to `DEFAULT_SANDBOX_USER`. */
  user?: string;
};

/** Reads a sandbox file as UTF-8 text. */
export async function readFileFromSandbox(
  handle: SandboxHandle,
  path: string,
  options: FileOptions = {},
): Promise<string> {
  return handle.raw.files.read(path, { format: "text", user: options.user ?? DEFAULT_SANDBOX_USER });
}

/** Reads a sandbox file as raw bytes (e.g. a tarball, see `snapshot.ts`). */
export async function readFileBytesFromSandbox(
  handle: SandboxHandle,
  path: string,
  options: FileOptions = {},
): Promise<Uint8Array> {
  return handle.raw.files.read(path, { format: "bytes", user: options.user ?? DEFAULT_SANDBOX_USER });
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

/**
 * Quotes a path for safe interpolation into a shell command run inside the
 * sandbox (single-quoted, with embedded single quotes escaped). Paths here
 * can be agent-supplied (e.g. the M3 `write_file` tool bridge passes the
 * model's own path argument through to this module) -- an unquoted path
 * containing a space or shell metacharacter would silently misbehave (e.g.
 * `rm -f a b.txt` deleting/no-oping on the wrong two arguments instead of
 * one file named "a b.txt") rather than fail loudly, so every shell command
 * built from a path in this package must quote it.
 */
export function shellQuotePath(path: string): string {
  return `'${path.replace(/'/g, `'\\''`)}'`;
}

/**
 * Writes a file into the sandbox, creating parent directories as needed.
 *
 * Always clears any existing file at `path` first (`rm -f`). The `e2b`
 * filesystem write API errors with a misleading "permission denied" (rather
 * than e.g. "file exists") when asked to overwrite a path that already
 * exists -- confirmed empirically during the M2 smoke test: writing to the
 * same path twice in one sandbox fails on the second write regardless of
 * matching ownership/permissions, and succeeds again immediately after an
 * `rm -f`. Every caller in this codebase wants overwrite semantics (snapshot
 * seed/restore reuse a fixed scratch path across a sandbox's lifetime; the
 * M3 agent file-write tool bridge repeatedly edits the same project files
 * within a single run), so this precondition is baked into the primitive
 * rather than repeated at every call site.
 */
export async function writeFileToSandbox(
  handle: SandboxHandle,
  path: string,
  data: string | Uint8Array,
  options: FileOptions = {},
): Promise<void> {
  const user = options.user ?? DEFAULT_SANDBOX_USER;
  await execInSandbox(handle, `rm -f ${shellQuotePath(path)}`, { user });
  const payload = typeof data === "string" ? data : toArrayBuffer(data);
  await handle.raw.files.write(path, payload, { user });
}

export type DirectoryEntry = {
  name: string;
  /** Absolute path inside the sandbox. */
  path: string;
  type: "file" | "dir" | "other";
};

/** Lists the entries of a directory inside the sandbox (non-recursive). */
export async function listSandboxDirectory(
  handle: SandboxHandle,
  path: string,
  options: FileOptions = {},
): Promise<DirectoryEntry[]> {
  const entries = await handle.raw.files.list(path, { user: options.user ?? DEFAULT_SANDBOX_USER });
  return entries.map((entry) => ({
    name: entry.name,
    path: entry.path,
    type: entry.type === "file" || entry.type === "dir" ? entry.type : "other",
  }));
}

/**
 * Returns the public HTTPS URL for a port exposed inside the sandbox (e.g.
 * the Vite dev server). See design.md D4.
 */
export function exposeSandboxPort(handle: SandboxHandle, port: number): string {
  const host = handle.raw.getHost(port);
  return `https://${host}`;
}

/** Permanently destroys the sandbox, freeing its resources. */
export async function destroySandbox(handle: SandboxHandle): Promise<boolean> {
  return handle.raw.kill();
}
