import { NextResponse } from "next/server";
import { guessStaticContentType, staticCacheControlSeconds } from "@atoms/shared";
import { fetchDeploymentObject, getLatestPublishedDeploymentForProject } from "@/lib/deployments";
import { getProjectBySlugPublic } from "@/lib/projects";

type RouteContext = {
  params: Promise<{ slug: string; path?: string[] }>;
};

// Always proxy live from Storage -- this route's own response is never
// statically cached by Next.js; per-file caching is handled by the
// `Cache-Control` header set below instead (design.md D5).
export const dynamic = "force-dynamic";

// `immutable` is appended here (response-header side only) rather than
// folded into `staticCacheControlSeconds` itself, since that shared helper's
// return value also feeds Supabase Storage's `cacheControl` upload option
// (`apps/worker/src/processDeploy.ts`), which only accepts a plain
// max-age-seconds string, not a full Cache-Control directive list. Hashed
// Vite build assets (`assets/...`) never change content for a given URL, so
// `immutable` lets browsers skip revalidation entirely instead of just
// trusting a long max-age.
function cacheControlHeader(relativePath: string): string {
  const maxAge = staticCacheControlSeconds(relativePath);
  const immutable = relativePath.startsWith("assets/") ? ", immutable" : "";
  return `public, max-age=${maxAge}${immutable}`;
}

function respondWithFile(relativePath: string, body: ArrayBuffer): NextResponse {
  return new NextResponse(body, {
    status: 200,
    headers: {
      "Content-Type": guessStaticContentType(relativePath),
      "Cache-Control": cacheControlHeader(relativePath),
    },
  });
}

/**
 * Serves a published app's static build output under `/apps/{slug}/...`
 * (design.md D5, implement.md M5): looks up the project's latest
 * *published* deployment, proxies the matching file straight from the public
 * `deployments` Storage bucket (rather than redirecting the browser to a
 * Supabase URL -- see `fetchDeploymentObject`'s doc comment for why), and
 * falls back to `index.html` when the requested path has no matching file,
 * so client-side (SPA) routes are reachable on a hard refresh instead of
 * 404ing.
 *
 * Intentionally public / unauthenticated, matching a published app's own
 * nature (`apps/web/src/proxy.ts` already excludes `/apps/*` from the
 * platform's auth session middleware).
 */
// Path-traversal guard (check-agent fix, 2026-07-15): rejects a decoded
// catch-all `path` segment that itself contains a `/`, `.`, or `..`
// component. This is stricter than checking each array element for exact
// equality against ".."/"." -- Next.js decodes `%2F` *within* a single
// catch-all segment into a literal `/` character, so a request like
// `/apps/{slug}/..%2F..%2F{otherProjectId}%2F1%2Fsecret.txt` produces a
// *single* `path` array element whose decoded value is
// `"../../{otherProjectId}/1/secret.txt"` -- which is not `==="..\"` and so
// slipped straight past the old per-element equality check. That string was
// then joined into `relativePath` and concatenated into a Supabase Storage
// public URL, whose `fetch()` resolves the embedded `../` dot-segments per
// the URL spec, letting an unauthenticated request read another project's
// deployment files (confirmed with a real exploit against real Storage data
// before this fix landed; see implement.md's check-agent record for M5).
// Splitting the decoded segment on `/` and validating every resulting part
// closes that gap while still allowing legitimate filenames containing
// dots (e.g. `favicon.svg`, `index-abc123.js`).
function isSafePathSegment(segment: string): boolean {
  return segment
    .split("/")
    .every((part) => part !== "" && part !== "." && part !== "..");
}

async function handleGet(slug: string, segments: string[]): Promise<Response> {
  if (segments.some((segment) => !isSafePathSegment(segment))) {
    return new NextResponse("Not found", { status: 404 });
  }

  const project = await getProjectBySlugPublic(slug);
  if (!project) {
    return new NextResponse("Not found", { status: 404 });
  }

  const deployment = await getLatestPublishedDeploymentForProject(project.id);
  if (!deployment) {
    return new NextResponse("This app has not been published yet.", { status: 404 });
  }

  const relativePath = segments.length > 0 ? segments.join("/") : "index.html";

  const primary = await fetchDeploymentObject(deployment.storagePrefix, relativePath);
  if (primary) {
    return respondWithFile(relativePath, primary.body);
  }

  // SPA fallback (design.md D5): a missing sub-path is assumed to be a
  // client-side route, not a genuinely missing asset -- fall back to
  // `index.html` so a hard refresh on e.g. `/apps/{slug}/about` still
  // renders the app instead of 404ing. Skipped when `index.html` itself was
  // already the request, so a deployment truly missing it 404s cleanly
  // rather than looping.
  if (relativePath !== "index.html") {
    const fallback = await fetchDeploymentObject(deployment.storagePrefix, "index.html");
    if (fallback) {
      return respondWithFile("index.html", fallback.body);
    }
  }

  return new NextResponse("Not found", { status: 404 });
}

export async function GET(_request: Request, context: RouteContext): Promise<Response> {
  const { slug, path } = await context.params;
  const segments = path ?? [];

  try {
    return await handleGet(slug, segments);
  } catch (error) {
    // check-agent fix, 2026-07-15: this is a public, unauthenticated route
    // (a published app has no auth of its own, design.md D5), so an
    // unexpected error here (e.g. a transient Supabase/DB hiccup) must never
    // surface a raw stack trace / internal path to an anonymous caller --
    // log server-side, respond with a generic message only.
    console.error(`[apps route] unexpected error serving /apps/${slug}/${segments.join("/")}:`, error);
    return new NextResponse("Not found", { status: 404 });
  }
}
