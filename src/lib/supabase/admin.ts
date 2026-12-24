import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { PhotoStore } from "../matching/photos";

const PHOTO_TIMEOUT_MS = 8_000;
/** The ids travel in the address, which gateways cut off at about 8 KB. */
const IDS_PER_REQUEST = 96;

/**
 * Service credential, used for AI matching only: cf_ai_match_context, cf_store_ai_matches, and
 * reading the photos of the items that cf_ai_match_context returned.
 * It bypasses RLS, so never use it for anything a signed-in user's own session can do.
 */
export function supabaseMatchingAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

/** Item photos in the private bucket. RLS does not apply, so every query names the institution. */
export function matchingPhotoStore(admin: SupabaseClient): PhotoStore {
  return {
    async list(institutionId, itemIds) {
      const parts = Array.from({ length: Math.ceil(itemIds.length / IDS_PER_REQUEST) }, (_, n) => itemIds.slice(n * IDS_PER_REQUEST, (n + 1) * IDS_PER_REQUEST));
      const answers = await Promise.all(parts.map((ids) => admin.from("item_images").select("found_item_id,object_path")
        .eq("institution_id", institutionId).in("found_item_id", ids).order("created_at").order("id")
        .abortSignal(AbortSignal.timeout(PHOTO_TIMEOUT_MS))));
      return answers.flatMap(({ data, error }) => { if (error) throw new Error("Item photos are unavailable"); return data; });
    },
    async read(path) {
      const { data, error } = await admin.storage.from("campusfound-items")
        .download(path, {}, { signal: AbortSignal.timeout(PHOTO_TIMEOUT_MS), cache: "no-store" });
      if (error) throw new Error("Item photo is unavailable");
      return Buffer.from(await data.arrayBuffer());
    },
  };
}
