/**
 * Helpers for detecting a Postgres unique_violation (`23505`) after it has
 * passed through Drizzle's error wrapping.
 *
 * check-agent fix, 2026-07-15 (M5 review): both `apps/web`'s project-slug
 * uniqueness retry (`lib/projects.ts`) and `packages/queue`'s
 * deployment-version uniqueness retry (`deployEnqueue.ts`) previously had
 * their own private `isUniqueViolation` that inspected `(error as {
 * code?: unknown }).code` directly. That worked when the underlying
 * `postgres` driver's raw error reached the caller, but `drizzle-orm@0.45.2`
 * wraps query errors in a `DrizzleQueryError`, whose own `.code` is
 * `undefined` -- the real Postgres error (with `.code === "23505"`) is
 * nested one level down as `error.cause`. That meant the "retry on a
 * concurrent unique-constraint race" branch was dead code: a real
 * concurrent-publish race test (5 simultaneous `createAndEnqueueDeployment`
 * calls for the same project) reproduced this exactly -- the raw
 * `DrizzleQueryError` propagated out uncaught instead of being retried.
 * `extractPostgresErrorCode` unwraps `.cause` recursively (not just one
 * level) so this keeps working regardless of how many wrapping layers a
 * given driver/ORM version introduces.
 */
export function extractPostgresErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }
  if ("code" in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string") {
      return code;
    }
  }
  if ("cause" in error) {
    return extractPostgresErrorCode((error as { cause?: unknown }).cause);
  }
  return undefined;
}

const POSTGRES_UNIQUE_VIOLATION = "23505";

/** True if `error` is (or wraps) a Postgres unique_violation (SQLSTATE 23505). */
export function isPostgresUniqueViolation(error: unknown): boolean {
  return extractPostgresErrorCode(error) === POSTGRES_UNIQUE_VIOLATION;
}
