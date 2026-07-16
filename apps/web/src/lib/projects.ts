import { desc, eq } from "drizzle-orm";
import { deployments, getDb, projects, type Project } from "@atoms/db";
import { generateSlugCandidate, isPostgresUniqueViolation, withUniqueSuffix } from "@atoms/shared";
import { buildSnapshotStorageKey, deleteSnapshot } from "@atoms/sandbox/storage";
import { deleteDeploymentPrefix } from "@atoms/sandbox/deployments";

const MAX_SLUG_ATTEMPTS = 5;

export type CreateProjectResult =
  | { success: true; project: Project }
  | { success: false; error: string };

/**
 * Creates a project with a unique slug derived from `name`.
 *
 * Uses a small bounded retry loop (not a bulk-fetch anti-pattern): each
 * attempt depends on the previous one's uniqueness check, so the awaits
 * cannot be parallelized or batched.
 *
 * The pre-check (`findFirst`) is a fast-path optimization only; it cannot
 * fully prevent a race between two concurrent requests picking the same
 * slug. The `slug` column has a DB-level UNIQUE constraint (see
 * packages/db/src/schema.ts), so a concurrent insert can still fail with a
 * unique_violation even after the pre-check passed. That case is caught
 * below and retried with a new suffixed candidate instead of surfacing a
 * raw 500.
 */
export async function createProject(
  ownerId: string,
  name: string,
): Promise<CreateProjectResult> {
  const db = getDb();
  let candidate = generateSlugCandidate(name);

  for (let attempt = 0; attempt < MAX_SLUG_ATTEMPTS; attempt++) {
    const existing = await db.query.projects.findFirst({
      where: eq(projects.slug, candidate),
    });

    if (!existing) {
      try {
        const [project] = await db
          .insert(projects)
          .values({ ownerId, name, slug: candidate, status: "active" })
          .returning();

        if (!project) {
          return { success: false, error: "Failed to create project" };
        }
        return { success: true, project };
      } catch (error) {
        if (!isPostgresUniqueViolation(error)) {
          throw error;
        }
        // Lost a race against a concurrent insert with the same slug; fall
        // through to retry with a new suffixed candidate.
      }
    }

    candidate = withUniqueSuffix(generateSlugCandidate(name));
  }

  return {
    success: false,
    error: "Could not generate a unique project slug, please try again",
  };
}

export async function listProjectsForOwner(
  ownerId: string,
): Promise<Project[]> {
  const db = getDb();
  return db.query.projects.findMany({
    where: eq(projects.ownerId, ownerId),
    orderBy: (projectsTable, { desc }) => [desc(projectsTable.createdAt)],
  });
}

export type PublishedProject = {
  id: string;
  name: string;
  slug: string;
  publishedAt: Date | null;
};

/**
 * Returns presentation-safe projects that have at least one successful
 * deployment. The join may produce one row per published deployment, so this
 * keeps the most recent row per project before returning it publicly.
 */
export async function listPublishedProjects(): Promise<PublishedProject[]> {
  const db = getDb();
  const rows = await db
    .select({
      id: projects.id,
      name: projects.name,
      slug: projects.slug,
      publishedAt: deployments.publishedAt,
    })
    .from(projects)
    .innerJoin(deployments, eq(deployments.projectId, projects.id))
    .where(eq(deployments.status, "published"))
    .orderBy(desc(deployments.publishedAt));

  const seen = new Set<string>();
  return rows.filter((project) => {
    if (seen.has(project.id)) {
      return false;
    }
    seen.add(project.id);
    return true;
  });
}

export async function getProjectBySlugForOwner(
  slug: string,
  ownerId: string,
): Promise<Project | undefined> {
  const db = getDb();
  const project = await db.query.projects.findFirst({
    where: eq(projects.slug, slug),
  });

  if (!project || project.ownerId !== ownerId) {
    return undefined;
  }
  return project;
}

/**
 * Looks up a project by slug without checking ownership -- used only by the
 * `/apps/[slug]/[...path]` published-app route (implement.md M5), which is
 * intentionally public (a published app has no auth of its own, matching
 * design.md D5's "对外访问"). Never use this for anything that should be
 * owner-scoped; see `getProjectBySlugForOwner` for that.
 */
export async function getProjectBySlugPublic(slug: string): Promise<Project | undefined> {
  const db = getDb();
  return db.query.projects.findFirst({ where: eq(projects.slug, slug) });
}

export type DeleteProjectResult =
  | { success: true }
  | { success: false; error: string };

export async function deleteProjectBySlugForOwner(
  slug: string,
  ownerId: string,
): Promise<DeleteProjectResult> {
  const project = await getProjectBySlugForOwner(slug, ownerId);
  if (!project) {
    return { success: false, error: "Project not found" };
  }

  // Clean up this project's object storage BEFORE dropping the DB row
  // (check-agent fix, 2026-07-15): the DB delete only cascades to other
  // *Postgres* tables (messages/agent_runs/run_events/deployments, see
  // packages/db/src/schema.ts's `onDelete: "cascade"` FKs) -- it has no way
  // to reach into Supabase Storage. Before this fix, every real project
  // deletion permanently orphaned its `snapshots`/`deployments` bucket
  // objects (no `projects` row would ever again reference that project id,
  // so nothing would ever clean them up) -- this is exactly the kind of
  // "orphan storage prefix with no matching project row" that M6's
  // self-check found and deleted by hand for a handful of old milestone
  // test projects; left unfixed, it would keep recurring for every real user
  // who deletes a project going forward. Both calls are deliberately
  // best-effort (log-and-continue, not abort-the-whole-deletion): a project
  // that never published or never ran an agent won't have anything to
  // delete (not an error), and a genuine Storage-side failure (e.g. a
  // transient Supabase outage) is judged rarer/lower-severity than leaving a
  // user permanently unable to delete a project through no fault of their
  // own -- consistent with this codebase's existing best-effort pattern for
  // sandbox cleanup (see `cleanupIdleProjectSandboxes`'s doc comment). A
  // failure here still surfaces in server logs for manual follow-up.
  await deleteSnapshot(buildSnapshotStorageKey(project.id)).catch((error: unknown) => {
    console.warn(`[projects] failed to delete snapshot for project ${project.id}:`, error);
  });
  await deleteDeploymentPrefix(project.id).catch((error: unknown) => {
    console.warn(`[projects] failed to delete deployment objects for project ${project.id}:`, error);
  });

  // Note: this deliberately does NOT try to destroy `project.activeSandboxId`
  // here -- doing so would require importing `@atoms/sandbox`'s main entry
  // point (and therefore the `e2b` SDK) into `apps/web`, which every other
  // read-only path in this file/`snapshot-files.ts` has intentionally
  // avoided (see those modules' comments). This is an acceptable tradeoff,
  // not a leak: every sandbox is created/resumed with an explicit `timeoutMs`
  // (see `apps/worker/src/sandboxLifecycle.ts`'s doc comment), so E2B itself
  // reclaims it within `SANDBOX_IDLE_TIMEOUT_MS` (default 30 minutes) even if
  // this worker-side project row disappears before `cleanupIdleProjectSandboxes`
  // ever revisits it.
  const db = getDb();
  await db.delete(projects).where(eq(projects.id, project.id));
  return { success: true };
}
