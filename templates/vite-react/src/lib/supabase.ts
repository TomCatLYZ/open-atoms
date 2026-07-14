import { createClient } from "@supabase/supabase-js";

// Placeholder Supabase client for generated apps. `VITE_SUPABASE_URL` and
// `VITE_SUPABASE_ANON_KEY` are injected per-project at sandbox/build time by
// the platform (see AGENTS backend integration convention). Values are
// intentionally left blank in the template; the agent fills them in when a
// project enables Supabase-backed features.
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL ?? "";
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY ?? "";

export const supabase = createClient(supabaseUrl, supabaseAnonKey);
