# Public (unauthenticated) routes in `apps/web`

> Scope: routes excluded from the platform's auth session middleware (`apps/web/src/proxy.ts`) — `/` (redirects to Explore), `/apps/[slug]/[[...path]]` (published-app serving), and `/explore` (published-project directory). Any future public route must follow the same rules.

## Convention: public project directories expose projections, never rows

`/explore` may query successfully published projects, but its service must
select only the presentation fields (`id`, `name`, `slug`, `publishedAt`). Do
not serialize `ownerId`, `snapshotKey`, active sandbox ids, deployment storage
prefixes, messages, or run data. A project is eligible only when at least one
deployment has status `published`.

## Gotcha: Next.js catch-all segments can smuggle `/` via percent-encoding

**Do not validate a Next.js `[[...path]]` catch-all segment with exact-equality checks like `segment === ".."` or `segment === "."`.** Next.js decodes `%2F` *within a single catch-all array element* into a literal `/` character before your handler sees it. A request to `/apps/{slug}/..%2F..%2F{otherProjectId}%2F1%2Fsecret.txt` produces **one** `path` array element whose decoded value is `"../../{otherProjectId}/1/secret.txt"` — not equal to `".."`, so a naive per-element check lets it straight through. If that string is then concatenated into a downstream URL (e.g. a Supabase Storage object URL) whose `fetch()`/URL resolution honors `../` dot-segments, an unauthenticated caller can read another tenant's files this way.

This is not hypothetical for this project: reproduced with a real exploit against real Storage data (two real projects, `curl` on the crafted URL returned the other project's private file) before the fix below landed — see `apps/web/src/app/apps/[slug]/[[...path]]/route.ts`'s `isSafePathSegment`.

**Fix**: split each decoded segment on `/` yourself and validate every resulting part is non-empty and not `.`/`..`:

```ts
function isSafePathSegment(segment: string): boolean {
  return segment
    .split("/")
    .every((part) => part !== "" && part !== "." && part !== "..");
}

// apply to every element of the catch-all array before using any of them
// to build a downstream path/URL
if (segments.some((segment) => !isSafePathSegment(segment))) {
  return new NextResponse("Not found", { status: 404 });
}
```

Reject with a generic 404, not a 400/500 — don't reveal that a request was recognized as an attempted traversal versus a genuinely missing file.

## Convention: unauthenticated route handlers must not leak internals on error

A public route has no session to blame a bad request on, so an unexpected error (transient DB/Storage hiccup, unhandled edge case) must never surface a stack trace, internal file path, or ID to the caller. Wrap the handler body in `try/catch` and log server-side (`console.error`) while responding with a static, generic message:

```ts
export async function GET(request: Request, context: RouteContext) {
  try {
    return await handleGet(/* ... */);
  } catch (error) {
    console.error(`[apps route] unexpected error serving ...:`, error);
    return new NextResponse("Not found", { status: 404 });
  }
}
```

Also audit any lookup function used by a public route (e.g. `getProjectBySlugPublic`) to confirm it returns/serializes only the fields the public response actually needs — not the full row (owner id, internal sandbox/snapshot ids, etc.).
