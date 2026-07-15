import { NextResponse } from "next/server";

/**
 * Liveness check for the `apps/web` container (implement.md M6 docker-compose
 * validation). Deliberately does not touch Postgres/Redis/Supabase -- this is
 * a "is the Next.js process itself up and serving requests" check for
 * docker-compose's `healthcheck:`/`depends_on: condition: service_healthy`,
 * not a full dependency readiness probe. A DB/Redis outage should surface as
 * failures on the actual API routes that need them, not as this container
 * being marked unhealthy and restarted.
 */
export function GET(): NextResponse {
  return NextResponse.json({ status: "ok" });
}
