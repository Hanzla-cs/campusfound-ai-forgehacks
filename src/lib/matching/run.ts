import { z } from "zod";
import type { MatchingEngine } from "../../features/matching/contract";
import { MatchInput, uuid } from "../../types/contracts";
import { TEXTS_PER_REQUEST } from "../../features/matching/config";
import { specificWords } from "./specific";
import type { MatchPhotos } from "./photos";

export type MatchRpc = (name: "cf_ai_match_context" | "cf_store_ai_matches", args: Record<string, unknown>) =>
  PromiseLike<{ data: unknown; error: { code?: string } | null }>;
export interface MatchScope { institutionId: string; reportId: string; studentId: string }
/** The student sent a photo and it could not be compared, so nothing may be suggested from words alone. */
export const PHOTO_NOT_COMPARED = "photo_not_compared";
/** The student sent a photo, but the report says little more than the type and color, so the database compares nothing with it. */
export const REPORT_TOO_VAGUE = "report_too_vague";

/** Items compared per search: two provider requests for the items and one for the report. The database refuses more. */
export const MAX_COMPARED = 2 * TEXTS_PER_REQUEST;

const Row = z.object({
  category: z.string(), description: z.string(), color: z.string().nullable(),
  location_id: z.string().nullable(), occurred_at: z.string(),
});
const Context = z.object({ report: Row, items: z.array(Row.extend({ id: uuid })).max(MAX_COMPARED) });
const features = (row: z.infer<typeof Row>, imageRef: string | null) => MatchInput.parse({
  category: row.category, description: row.description, color: row.color,
  locationId: row.location_id, occurredAt: row.occurred_at, imageRef,
});
// The report itself refuses matching. The rules matcher refuses it for the same reason, with the right message.
const REFUSED = ["42501", "23505", "22023"];

/**
 * Asks the AI engine for suggestions and stores them through the server-only RPC.
 * Returns null when the AI result is missing or untrustworthy, and the caller runs the rules matcher
 * instead. Rules cannot see photos, so once a photo is sent and an item has one to compare it with,
 * the answer is PHOTO_NOT_COMPARED and the caller must not run them.
 * Nothing here can create a claim, approve one, or change an item.
 */
export async function runAiMatch(engine: MatchingEngine, rpc: MatchRpc, scope: MatchScope, photos?: MatchPhotos) {
  const target = { p_institution_id: scope.institutionId, p_report_id: scope.reportId, p_student_id: scope.studentId };
  // Until the items are known, assume one of them has a photo.
  let unusable: null | typeof PHOTO_NOT_COMPARED = photos ? PHOTO_NOT_COMPARED : null;
  try {
    const context = await rpc("cf_ai_match_context", { ...target, p_limit: MAX_COMPARED });
    if (context.error) return REFUSED.includes(context.error.code ?? "") ? null : unusable;
    const { report, items } = Context.parse(context.data);
    // Empty for a vague report, where rules could still suggest an item without looking at its photo.
    // Otherwise empty means that nothing at the desk could be this item, so there is no photo to compare.
    if (!items.length) return photos && specificWords(report.description).length < 2 ? REPORT_TOO_VAGUE : null;
    const refs = await photos?.itemRefs(items.map((item) => item.id));
    if (!refs?.size) unusable = null;
    const result = await engine.rank({
      lost: features(report, photos?.studentRef ?? null),
      candidates: items.map((item) => ({ id: item.id, features: features(item, refs?.get(item.id) ?? null) })),
    });
    if (result.state === "unavailable" || result.method === "rules_only") return unusable;
    const stored = await rpc("cf_store_ai_matches", {
      ...target,
      p_method: result.method,
      p_version: result.version,
      p_candidates: result.candidates.map(({ id, score, reasons }) => ({ found_item_id: id, score, reasons })),
    });
    if (stored.error) return unusable;
    return { state: result.state, method: result.method, version: result.version };
  } catch {
    // Provider errors can quote inputs, so they are neither logged nor returned.
    return unusable;
  }
}
