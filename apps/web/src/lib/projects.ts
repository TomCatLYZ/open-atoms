import { eq } from "drizzle-orm";
import { getDb, projects, type Project } from "@atoms/db";
import { generateSlugCandidate, isPostgresUniqueViolation, withUniqueSuffix } from "@atoms/shared";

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

  const db = getDb();
  await db.delete(projects).where(eq(projects.id, project.id));
  return { success: true };
}
