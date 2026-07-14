import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as schema from "./schema";

export type Database = PostgresJsDatabase<typeof schema>;

let cachedDb: Database | undefined;

/**
 * Lazily creates (and caches) the Drizzle database client.
 *
 * Reads `DATABASE_URL` on first call rather than at module load time, so
 * missing configuration fails with a clear error only when the database is
 * actually used (e.g. local dev without a real Supabase project yet).
 */
export function getDb(): Database {
  if (cachedDb) {
    return cachedDb;
  }

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error(
      "DATABASE_URL is not set. Copy .env.example to .env and configure a Supabase Postgres connection string before using @atoms/db.",
    );
  }

  // `prepare: false` is required when connecting through Supabase's pgbouncer
  // pooler in transaction mode, which does not support prepared statements.
  const client = postgres(databaseUrl, { prepare: false });
  cachedDb = drizzle(client, { schema });
  return cachedDb;
}

export { schema };
