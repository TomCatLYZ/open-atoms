const SLUG_DISALLOWED_CHARS = /[^a-z0-9]+/g;
const SLUG_EDGE_DASHES = /^-+|-+$/g;
// Unicode combining diacritical marks (U+0300-U+036F), produced by NFKD
// normalization when stripping accents (e.g. "é" -> "e" + combining mark).
const COMBINING_MARKS = /[̀-ͯ]/g;

/**
 * Converts arbitrary project name input into a URL-safe, kebab-case slug.
 * Non-alphanumeric characters (including non-ASCII names) collapse into a
 * single dash; leading/trailing dashes are trimmed.
 *
 * Examples:
 *   slugify("My Todo App")      -> "my-todo-app"
 *   slugify("待办事项应用")       -> "" (falls back to caller-provided suffix)
 */
export function slugify(input: string): string {
  return input
    .normalize("NFKD")
    .replace(COMBINING_MARKS, "")
    .toLowerCase()
    .trim()
    .replace(SLUG_DISALLOWED_CHARS, "-")
    .replace(SLUG_EDGE_DASHES, "");
}

/**
 * Generates a project slug candidate from a display name, guaranteed
 * non-empty by falling back to a random suffix when the name has no
 * ASCII-alphanumeric characters (e.g. CJK-only names).
 */
export function generateSlugCandidate(name: string): string {
  const base = slugify(name);
  if (base.length > 0) {
    return base;
  }
  return `project-${randomSuffix()}`;
}

/**
 * Appends a short random suffix to a base slug to resolve uniqueness
 * conflicts, e.g. `my-app` -> `my-app-a1b2c3`.
 */
export function withUniqueSuffix(baseSlug: string): string {
  return `${baseSlug}-${randomSuffix()}`;
}

function randomSuffix(): string {
  return Math.random().toString(36).slice(2, 8);
}
