import { failure, institutionParam, scoped, success } from "@/lib/security/api";
import { recoveryInput, recoveryResult, recoveryStaff } from "@/lib/security/recovery";
import { ClaimHistoryQuery, ClaimHistoryRows, CLAIM_HISTORY_PAGE } from "@/types/recovery";

/** Every claim of this campus, the last change first, without any private proof. One row more than a page tells whether there is another. */
export async function GET(req: Request) {
  try {
    const institutionId = institutionParam(req), asked = new URL(req.url).searchParams;
    const query = recoveryInput(ClaimHistoryQuery, {
      statuses: asked.getAll("status"), search: asked.get("search") ?? "",
      before: asked.has("beforeAt") || asked.has("beforeId") ? { at: asked.get("beforeAt"), id: asked.get("beforeId") } : null,
    });
    const { db } = await scoped(institutionId, recoveryStaff);
    const { data, error } = await db.rpc("cf_claim_history", {
      p_institution_id: institutionId, p_statuses: query.statuses.length ? query.statuses : null, p_search: query.search || null,
      p_before_at: query.before?.at ?? null, p_before_id: query.before?.id ?? null, p_limit: CLAIM_HISTORY_PAGE + 1,
    });
    const rows = recoveryResult(ClaimHistoryRows, data, error);
    return success({ claims: rows.slice(0, CLAIM_HISTORY_PAGE), more: rows.length > CLAIM_HISTORY_PAGE });
  } catch (error) {
    return failure(error);
  }
}
