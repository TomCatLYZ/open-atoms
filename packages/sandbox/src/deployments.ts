/**
 * Object storage for published app build output (design.md D5: "`dist/`
 * 上传对象存储 `deployments/{projectId}/{version}/`"), implement.md M5. Uses
 * the public Supabase Storage bucket `deployments` via the shared
 * service-role client (`supabaseAdmin.ts`) for writes; reads are served
 * directly from Storage's public URL by `apps/web`'s `/apps/[slug]/...`
 * route (no `@atoms/sandbox` dependency needed on that read path -- see
 * `apps/web/src/lib/deployments.ts`).
 *
 * Unlike `storage.ts`'s snapshot tarball (one opaque object per project),
 * this module uploads one object per built file so the read-side route can
 * serve a single file by path without extracting an entire tarball on every
 * request.
 *
 * The `deployments` bucket must already exist (public) -- this module
 * intentionally does not create it, see `ensureDeploymentsBucketConfigured`.
 */
import { getServiceRoleSupabaseClient } from "./supabaseAdmin";

export const DEPLOYMENTS_BUCKET = "deployments";

/**
 * Verifies the `deployments` bucket exists, is reachable, and is public
 * (required for the `/apps/[slug]/...` route to serve build output without
 * needing privileged credentials on the read path).
 */
export async function ensureDeploymentsBucketConfigured(): Promise<void> {
  const client = getServiceRoleSupabaseClient();
  const { data, error } = await client.storage.getBucket(DEPLOYMENTS_BUCKET);
  if (error || !data) {
    throw new Error(
      `Supabase storage bucket "${DEPLOYMENTS_BUCKET}" is not accessible (${error?.message ?? "not found"}). ` +
        `Create a public bucket named "${DEPLOYMENTS_BUCKET}" in the Supabase dashboard (Storage tab) before publishing.`,
    );
  }
  if (!data.public) {
    throw new Error(
      `Supabase storage bucket "${DEPLOYMENTS_BUCKET}" exists but is not public. Make it public in the Supabase dashboard so published apps are servable.`,
    );
  }
}

export type UploadDeploymentFileOptions = {
  contentType?: string;
  /** Passed through to Supabase Storage's `cacheControl` upload option (seconds, as a string). */
  cacheControlSeconds?: number;
};

/** Uploads (overwriting) a single file at `${storagePrefix}/${relativePath}` inside the `deployments` bucket. */
export async function uploadDeploymentFile(
  storagePrefix: string,
  relativePath: string,
  data: Buffer,
  options: UploadDeploymentFileOptions = {},
): Promise<void> {
  const client = getServiceRoleSupabaseClient();
  const objectPath = `${storagePrefix}/${relativePath}`;
  const { error } = await client.storage.from(DEPLOYMENTS_BUCKET).upload(objectPath, data, {
    contentType: options.contentType ?? "application/octet-stream",
    cacheControl: String(options.cacheControlSeconds ?? 3600),
    upsert: true,
  });
  if (error) {
    throw new Error(`Failed to upload deployment file "${objectPath}" to bucket "${DEPLOYMENTS_BUCKET}": ${error.message}`);
  }
}

/**
 * Recursively lists every object path under `prefix` in the `deployments`
 * bucket. Best-effort utility for test/project cleanup (`deleteDeploymentPrefix`)
 * -- relies on the Supabase JS client's documented behavior of returning
 * folder placeholder entries with `id: null` in `.list()` results.
 */
async function listAllObjectPaths(prefix: string): Promise<string[]> {
  const client = getServiceRoleSupabaseClient();
  const { data, error } = await client.storage.from(DEPLOYMENTS_BUCKET).list(prefix, { limit: 1000 });
  if (error) {
    throw new Error(`Failed to list deployment objects under "${prefix}": ${error.message}`);
  }
  const paths: string[] = [];
  for (const entry of data ?? []) {
    const entryPath = `${prefix}/${entry.name}`;
    if (entry.id === null) {
      paths.push(...(await listAllObjectPaths(entryPath)));
    } else {
      paths.push(entryPath);
    }
  }
  return paths;
}

/** Deletes every object under `storagePrefix` in the `deployments` bucket (e.g. test/project cleanup). */
export async function deleteDeploymentPrefix(storagePrefix: string): Promise<void> {
  const client = getServiceRoleSupabaseClient();
  const paths = await listAllObjectPaths(storagePrefix);
  if (paths.length === 0) {
    return;
  }
  const { error } = await client.storage.from(DEPLOYMENTS_BUCKET).remove(paths);
  if (error) {
    throw new Error(`Failed to delete deployment objects under "${storagePrefix}": ${error.message}`);
  }
}
