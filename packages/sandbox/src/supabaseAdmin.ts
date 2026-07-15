/**
 * Shared Supabase service-role client for this package's object storage
 * modules (`storage.ts` for the `snapshots` bucket, `deployments.ts` for the
 * `deployments` bucket, implement.md M2/M5). Factored out of `storage.ts`
 * (M5) so both bucket modules construct/cache the same privileged client
 * instead of duplicating the env-var validation and client construction.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let cachedClient: SupabaseClient | undefined;

/** Lazily creates (and caches) the service-role Supabase client used for privileged Storage access. */
export function getServiceRoleSupabaseClient(): SupabaseClient {
  if (cachedClient) {
    return cachedClient;
  }
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are not set. Copy .env.example to .env and configure your Supabase project before using @atoms/sandbox object storage.",
    );
  }
  cachedClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false },
  });
  return cachedClient;
}
