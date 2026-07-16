/**
 * Read-only file tree / file content for a project's most recent snapshot
 * (implement.md M4 "代码视图"). Reads from the Supabase Storage `snapshots`
 * bucket (design.md D3's authoritative project state) rather than an active
 * sandbox: a project only ever has a sandbox while an agent run is in
 * progress, and this view needs to work for any project regardless of
 * whether a run is currently active, so the snapshot (always present once
 * the first run has completed) is the simpler, always-available source.
 * Trade-off recorded in implement.md M4.
 *
 * Reuses `@atoms/sandbox`'s storage key convention/download helpers via the
 * package's `./storage` subpath export -- deliberately *not* the package's
 * main entry point, which also re-exports `client.ts` (and therefore the
 * `e2b` SDK): this module only ever needs to read a tarball out of object
 * storage, not talk to a sandbox, so there is no reason for `apps/web` to
 * depend on the sandbox provider SDK at all.
 */
import { spawn } from "node:child_process";
import { lstat, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";

import {
  buildSnapshotStorageKey,
  downloadSnapshot,
  snapshotExists,
  uploadSnapshot,
} from "@atoms/sandbox/storage";

/** Cap on inline file content for the read-only viewer; larger files are reported as truncated. */
const MAX_FILE_BYTES = 200_000;
const MAX_EDITABLE_FILE_BYTES = 500_000;

/** Directories never worth listing (mirrors `packages/sandbox`'s snapshot excludes; snapshots shouldn't contain these, but skip them defensively). */
const EXCLUDED_DIR_NAMES = new Set(["node_modules", "dist", ".git"]);

export type FileTreeEntry = {
  /** Path relative to the project root, using forward slashes. */
  path: string;
  type: "file" | "dir";
};

export type ProjectFileTree = {
  /** `false` when the project has no snapshot yet (no agent run has completed). */
  hasSnapshot: boolean;
  files: FileTreeEntry[];
};

export type ProjectFileContent = {
  content: string;
  /** `true` if the file was larger than `MAX_FILE_BYTES` and `content` was cut off. */
  truncated: boolean;
};

export type UpdateProjectFileResult =
  | { success: true }
  | { success: false; reason: "missing_snapshot" | "not_found" | "not_editable" };

async function extractTarballToTempDir(tarball: Buffer): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "atoms-snapshot-"));
  await new Promise<void>((resolvePromise, reject) => {
    const child = spawn("tar", ["-xzf", "-", "-C", dir]);
    child.on("error", reject);
    child.stdin.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`tar extraction exited with code ${code}`));
        return;
      }
      resolvePromise();
    });
    child.stdin.end(tarball);
  });
  return dir;
}

async function packTempDir(dir: string): Promise<Buffer> {
  return new Promise((resolvePromise, reject) => {
    const excludeArgs = [...EXCLUDED_DIR_NAMES].flatMap((name) => [`--exclude=${name}`]);
    const child = spawn("tar", ["-czf", "-", ...excludeArgs, "-C", dir, "."]);
    const chunks: Buffer[] = [];
    const errors: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => errors.push(chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`tar packing exited with code ${code}: ${Buffer.concat(errors).toString("utf-8")}`));
        return;
      }
      resolvePromise(Buffer.concat(chunks));
    });
  });
}

async function listFilesRecursive(rootDir: string): Promise<FileTreeEntry[]> {
  const entries: FileTreeEntry[] = [];

  async function walk(currentDir: string, relPrefix: string): Promise<void> {
    const dirEntries = await readdir(currentDir, { withFileTypes: true });
    const sorted = [...dirEntries].sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of sorted) {
      if (entry.isDirectory() && EXCLUDED_DIR_NAMES.has(entry.name)) {
        continue;
      }
      const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        entries.push({ path: relPath, type: "dir" });
        await walk(join(currentDir, entry.name), relPath);
      } else if (entry.isFile()) {
        entries.push({ path: relPath, type: "file" });
      }
    }
  }

  await walk(rootDir, "");
  return entries;
}

async function withExtractedSnapshot<T>(
  projectId: string,
  fn: (dir: string) => Promise<T>,
): Promise<T | undefined> {
  const storageKey = buildSnapshotStorageKey(projectId);
  const exists = await snapshotExists(storageKey);
  if (!exists) {
    return undefined;
  }
  const tarball = await downloadSnapshot(storageKey);
  const dir = await extractTarballToTempDir(tarball);
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Downloads and extracts a project's latest snapshot, returning its file tree (no content). */
export async function getProjectFileTree(projectId: string): Promise<ProjectFileTree> {
  const files = await withExtractedSnapshot(projectId, listFilesRecursive);
  if (files === undefined) {
    return { hasSnapshot: false, files: [] };
  }
  return { hasSnapshot: true, files };
}

/**
 * Downloads and extracts a project's latest snapshot and returns one file's
 * UTF-8 content (bounded by `MAX_FILE_BYTES`). Returns `undefined` if the
 * project has no snapshot yet, or if `relativePath` doesn't resolve to a
 * real file inside it (including a path-traversal attempt).
 */
export async function getProjectFileContent(
  projectId: string,
  relativePath: string,
): Promise<ProjectFileContent | undefined> {
  return withExtractedSnapshot(projectId, async (dir) => {
    const target = resolve(dir, relativePath);
    if (target !== dir && !target.startsWith(dir + sep)) {
      // Path escapes the extracted snapshot directory (traversal attempt) --
      // treated identically to "file not found" rather than a distinct error
      // status, so this doesn't leak any information about paths outside
      // the project.
      throw new FileNotFoundError(relativePath);
    }
    try {
      const buffer = await readFile(target);
      const truncated = buffer.byteLength > MAX_FILE_BYTES;
      const content = buffer.subarray(0, MAX_FILE_BYTES).toString("utf-8");
      return { content, truncated };
    } catch (error) {
      const isNotFound =
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        (error as { code?: unknown }).code === "ENOENT";
      if (isNotFound) {
        // Re-throw as a distinguishable sentinel so the outer `withExtractedSnapshot`
        // still cleans up the temp dir; the route handler maps this to a 404.
        throw new FileNotFoundError(relativePath);
      }
      throw error;
    }
  }).catch((error: unknown) => {
    if (error instanceof FileNotFoundError) {
      return undefined;
    }
    throw error;
  });
}

/** Rewrites one regular UTF-8 file in the latest snapshot. */
export async function updateProjectFileContent(
  projectId: string,
  relativePath: string,
  content: string,
): Promise<UpdateProjectFileResult> {
  if (Buffer.byteLength(content, "utf-8") > MAX_EDITABLE_FILE_BYTES) {
    return { success: false, reason: "not_editable" };
  }

  const storageKey = buildSnapshotStorageKey(projectId);
  if (!(await snapshotExists(storageKey))) {
    return { success: false, reason: "missing_snapshot" };
  }

  const dir = await extractTarballToTempDir(await downloadSnapshot(storageKey));
  try {
    const target = resolve(dir, relativePath);
    if (target === dir || !target.startsWith(dir + sep)) {
      return { success: false, reason: "not_found" };
    }

    let stats;
    try {
      stats = await lstat(target);
    } catch (error) {
      if (isNotFoundError(error)) {
        return { success: false, reason: "not_found" };
      }
      throw error;
    }
    if (!stats.isFile()) {
      return { success: false, reason: "not_editable" };
    }

    const existing = await readFile(target);
    if (existing.byteLength > MAX_EDITABLE_FILE_BYTES || existing.includes(0)) {
      return { success: false, reason: "not_editable" };
    }

    await writeFile(target, content, "utf-8");
    await uploadSnapshot(storageKey, await packTempDir(dir));
    return { success: true };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function isNotFoundError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: unknown }).code === "ENOENT";
}

class FileNotFoundError extends Error {
  constructor(path: string) {
    super(`File not found: ${path}`);
    this.name = "FileNotFoundError";
  }
}
