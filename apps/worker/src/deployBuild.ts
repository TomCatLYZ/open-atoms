/**
 * Helpers for pulling a sandbox's built `dist/` directory out to the local
 * (worker host) filesystem as individual files (implement.md M5, design.md
 * D5). Mirrors the same "tar out of the sandbox, extract locally with the
 * system `tar` binary" technique `@atoms/sandbox`'s `snapshot.ts` uses for
 * the opposite direction (local -> sandbox) and `apps/web`'s
 * `snapshot-files.ts` uses for the read-only code viewer -- kept as a small,
 * worker-local duplicate rather than a new `@atoms/sandbox` export, since
 * "walk a local dir and return every file in it" is only needed here: a
 * deploy needs one Storage object per built file (so `/apps/[slug]/[...path]`
 * can serve a single file without extracting a tarball per request), unlike
 * snapshots, which stay as one opaque tarball.
 */
import { spawn } from "node:child_process";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { execInSandbox, readFileBytesFromSandbox, type SandboxHandle } from "@atoms/sandbox";

/** Scratch path inside the sandbox used while packing the build output tarball. */
const SANDBOX_DIST_TARBALL_PATH = "/tmp/atoms-dist.tar.gz";

export type LocalFile = {
  /** Path relative to the packed directory's root, using forward slashes. */
  relativePath: string;
  /** Absolute path on the worker host's local temp directory. */
  absolutePath: string;
};

async function extractTarballToTempDir(tarball: Buffer): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "atoms-dist-"));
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

async function listFilesRecursive(rootDir: string): Promise<LocalFile[]> {
  const files: LocalFile[] = [];

  async function walk(currentDir: string, relPrefix: string): Promise<void> {
    const entries = await readdir(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      const absPath = join(currentDir, entry.name);
      if (entry.isDirectory()) {
        await walk(absPath, relPath);
      } else if (entry.isFile()) {
        files.push({ relativePath: relPath, absolutePath: absPath });
      }
    }
  }

  await walk(rootDir, "");
  return files;
}

export type DownloadedSandboxDirectory = {
  files: LocalFile[];
  /** Removes the local temp directory created to hold the extracted files. */
  cleanup: () => Promise<void>;
};

/**
 * Packs `remoteDir` inside the sandbox into a tarball, downloads it, and
 * extracts it into a local temp directory on the worker host, returning
 * every file within it. Caller must call `cleanup()` once done reading files.
 */
export async function downloadSandboxDirectory(
  handle: SandboxHandle,
  remoteDir: string,
): Promise<DownloadedSandboxDirectory> {
  const packResult = await execInSandbox(handle, `tar -czf ${SANDBOX_DIST_TARBALL_PATH} -C ${remoteDir} .`);
  if (packResult.exitCode !== 0) {
    throw new Error(`Failed to pack sandbox directory ${remoteDir}: ${packResult.stderr || packResult.stdout}`);
  }
  const tarball = await readFileBytesFromSandbox(handle, SANDBOX_DIST_TARBALL_PATH);
  const tempDir = await extractTarballToTempDir(Buffer.from(tarball));
  const files = await listFilesRecursive(tempDir);
  return {
    files,
    cleanup: () => rm(tempDir, { recursive: true, force: true }),
  };
}
