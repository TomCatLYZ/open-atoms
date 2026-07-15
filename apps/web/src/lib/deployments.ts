import { and, eq } from "drizzle-orm";
import { deployments, getDb, type Deployment } from "@atoms/db";

/**
 * Most recent deployment for a project regardless of status (implement.md
 * M5) -- used to hydrate the workbench's publish status UI (未发布/发布中/
 * 已发布/失败).
 */
export async function getLatestDeploymentForProject(projectId: string): Promise<Deployment | undefined> {
  const db = getDb();
  return db.query.deployments.findFirst({
    where: eq(deployments.projectId, projectId),
    orderBy: (table, { desc }) => [desc(table.version)],
  });
}

/**
 * Most recent *successfully published* deployment for a project -- the
 * version `/apps/[slug]/[...path]` serves (design.md D5: "按 slug 查最新
 * deployment"). Deliberately only considers `status: "published"` rows, so a
 * currently-in-progress or failed re-publish never takes down the
 * previously-working published version.
 */
export async function getLatestPublishedDeploymentForProject(projectId: string): Promise<Deployment | undefined> {
  const db = getDb();
  return db.query.deployments.findFirst({
    where: and(eq(deployments.projectId, projectId), eq(deployments.status, "published")),
    orderBy: (table, { desc }) => [desc(table.version)],
  });
}

export type DeploymentObject = { body: ArrayBuffer };

/**
 * Fetches a single published file directly from Supabase Storage's public
 * URL for the `deployments` bucket (design.md D5's "`/apps/[slug]/[...path]`
 * 回源路由" -- proxying through `apps/web` rather than redirecting the
 * browser there, per implement.md M5's design note). Deliberately plain
 * `fetch()` against the bucket's public URL rather than `@atoms/sandbox`'s
 * privileged storage client: the `deployments` bucket is public (see M2's
 * check-agent bucket setup), so no service-role credentials are needed to
 * read it, and importing `@atoms/sandbox` here (whose main entry point also
 * pulls in the `e2b` SDK) would be unnecessary weight for this read-only
 * proxy route.
 */
export async function fetchDeploymentObject(
  storagePrefix: string,
  relativePath: string,
): Promise<DeploymentObject | undefined> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!supabaseUrl) {
    throw new Error("NEXT_PUBLIC_SUPABASE_URL is not set.");
  }
  const objectPath = `${storagePrefix}/${relativePath}`;
  const response = await fetch(`${supabaseUrl}/storage/v1/object/public/deployments/${objectPath}`, {
    cache: "no-store",
  });
  if (!response.ok) {
    return undefined;
  }
  return { body: await response.arrayBuffer() };
}
