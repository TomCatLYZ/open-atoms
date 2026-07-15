/**
 * Object storage for project snapshot tarballs (design.md D3: "权威代码状态 =
 * 对象存储中的项目快照 tarball"). Uses the Supabase Storage bucket
 * `snapshots` directly via `@supabase/supabase-js` with the service role key
 * (server-only; matches the worker's privileged access described in
 * design.md "已确认选型" #1).
 *
 * The `snapshots` bucket must already exist (private) in the Supabase
 * project -- this module intentionally does not create it, see
 * `ensureSnapshotsBucketConfigured`.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export const SNAPSHOTS_BUCKET = "snapshots";

let cachedClient: SupabaseClient | undefined;

function getStorageClient(): SupabaseClient {
  if (cachedClient) {
    return cachedClient;
  }
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are not set. Copy .env.example to .env and configure your Supabase project before using @atoms/sandbox snapshot storage.",
    );
  }
  cachedClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false },
  });
  return cachedClient;
}

/** Storage key convention for a project's latest snapshot tarball. */
export function buildSnapshotStorageKey(projectId: string): string {
  return `projects/${projectId}/snapshot.tar.gz`;
}

function splitStorageKey(storageKey: string): { dir: string; filename: string } {
  const segments = storageKey.split("/");
  const filename = segments[segments.length - 1];
  if (!filename) {
    throw new Error(`Invalid snapshot storage key: "${storageKey}"`);
  }
  return { dir: segments.slice(0, -1).join("/"), filename };
}

/**
 * Verifies the `snapshots` bucket exists and is reachable. Throws a clear,
 * actionable error otherwise -- this package deliberately does not create
 * the bucket automatically (create it once via the Supabase dashboard).
 */
export async function ensureSnapshotsBucketConfigured(): Promise<void> {
  const client = getStorageClient();
  const { data, error } = await client.storage.getBucket(SNAPSHOTS_BUCKET);
  if (error || !data) {
    throw new Error(
      `Supabase storage bucket "${SNAPSHOTS_BUCKET}" is not accessible (${error?.message ?? "not found"}). ` +
        `Create a private bucket named "${SNAPSHOTS_BUCKET}" in the Supabase dashboard (Storage tab) before running the sandbox smoke test / agent worker.`,
    );
  }
}

/** Checks whether a snapshot exists at the given storage key. */
export async function snapshotExists(storageKey: string): Promise<boolean> {
  const client = getStorageClient();
  const { dir, filename } = splitStorageKey(storageKey);
  const { data, error } = await client.storage.from(SNAPSHOTS_BUCKET).list(dir, { search: filename });
  if (error) {
    throw new Error(`Failed to check snapshot existence for "${storageKey}": ${error.message}`);
  }
  return (data ?? []).some((entry) => entry.name === filename);
}

/** Uploads (overwriting) a project's snapshot tarball. */
export async function uploadSnapshot(storageKey: string, data: Buffer): Promise<void> {
  const client = getStorageClient();
  const { error } = await client.storage.from(SNAPSHOTS_BUCKET).upload(storageKey, data, {
    contentType: "application/gzip",
    upsert: true,
  });
  if (error) {
    throw new Error(
      `Failed to upload snapshot "${storageKey}" to bucket "${SNAPSHOTS_BUCKET}": ${error.message}`,
    );
  }
}

/** Downloads a project's snapshot tarball. */
export async function downloadSnapshot(storageKey: string): Promise<Buffer> {
  const client = getStorageClient();
  const { data, error } = await client.storage.from(SNAPSHOTS_BUCKET).download(storageKey);
  if (error || !data) {
    throw new Error(
      `Failed to download snapshot "${storageKey}" from bucket "${SNAPSHOTS_BUCKET}": ${error?.message ?? "no data returned"}`,
    );
  }
  const arrayBuffer = await data.arrayBuffer();
  return Buffer.from(arrayBuffer);
}

/** Deletes a project's snapshot tarball, if present (e.g. test/project cleanup). */
export async function deleteSnapshot(storageKey: string): Promise<void> {
  const client = getStorageClient();
  const { error } = await client.storage.from(SNAPSHOTS_BUCKET).remove([storageKey]);
  if (error) {
    throw new Error(`Failed to delete snapshot "${storageKey}" from bucket "${SNAPSHOTS_BUCKET}": ${error.message}`);
  }
}
