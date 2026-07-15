// Shared static-file content-type/cache-control conventions for published app
// build output (implement.md M5, design.md D5). Used by both `apps/worker`
// (sets these as Storage object metadata when uploading `dist/` files) and
// `apps/web` (sets these as response headers when proxying a published file
// through `/apps/[slug]/[...path]`) so the two sides agree without each
// re-deriving its own extension map.

const EXTENSION_CONTENT_TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  js: "application/javascript; charset=utf-8",
  mjs: "application/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  json: "application/json; charset=utf-8",
  map: "application/json; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  ico: "image/x-icon",
  webp: "image/webp",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  txt: "text/plain; charset=utf-8",
  webmanifest: "application/manifest+json",
};

/** Guesses a static file's content-type from its extension; falls back to a generic binary type. */
export function guessStaticContentType(path: string): string {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  return EXTENSION_CONTENT_TYPES[ext] ?? "application/octet-stream";
}

/**
 * Cache lifetime (seconds) for a published static file, keyed by its path
 * relative to the deployment root. Vite's build hashes filenames under
 * `assets/` (design.md D6 template), so those are safe to cache
 * aggressively/immutably; `index.html` (and the SPA fallback that reuses it)
 * is not hashed and must be revalidated reasonably often so a fresh publish
 * is picked up promptly. Everything else (e.g. unhashed files copied
 * verbatim from `public/`, such as `favicon.svg`) gets a short cache.
 */
export function staticCacheControlSeconds(relativePath: string): number {
  if (relativePath === "index.html") {
    return 60;
  }
  if (relativePath.startsWith("assets/")) {
    return 31_536_000;
  }
  return 300;
}
