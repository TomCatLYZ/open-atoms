import type { NextRequest } from "next/server";
import type { NextResponse } from "next/server";
import { updateSession } from "@/lib/supabase/session";

export async function proxy(request: NextRequest): Promise<NextResponse> {
  return updateSession(request);
}

export const config = {
  matcher: [
    /*
     * Match all request paths except:
     * - _next/static, _next/image (Next.js internals)
     * - favicon.ico, public assets
     * - /apps/* (published app static assets - public by design, R4)
     * - /explore (public directory of successfully published projects)
     * - /api/health (implement.md M6: an unauthenticated container
     *   liveness probe -- docker-compose's healthcheck has no Supabase
     *   session cookie to send, so this route must never redirect to
     *   /login the way a protected page/API route would).
     */
    "/((?!$|_next/static|_next/image|favicon.ico|apps/|explore$|api/health|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
