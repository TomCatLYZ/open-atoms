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
     */
    "/((?!_next/static|_next/image|favicon.ico|apps/|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
