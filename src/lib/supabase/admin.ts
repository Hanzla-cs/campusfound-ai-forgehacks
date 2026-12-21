import "server-only";
import { createClient } from "@supabase/supabase-js";

/**
 * Service credential, used for two RPCs only: cf_ai_match_context and cf_store_ai_matches.
 * It bypasses RLS, so never use it for anything a signed-in user's own session can do.
 */
export function supabaseMatchingAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
