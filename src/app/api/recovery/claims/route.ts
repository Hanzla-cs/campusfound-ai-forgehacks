import { ApiError, failure, institutionParam, jsonBody, requestKey, scoped, success } from "@/lib/security/api";
import { recoveryInput, recoveryMembers, recoveryResult } from "@/lib/security/recovery";
import { ClaimStatus, uuid } from "@/types/contracts";
import { ClaimList, ClaimSubmission } from "@/types/recovery";

const fields = "id,institution_id,report_id,candidate_id,status,risk,created_at,updated_at";

export async function GET(req: Request) {
  try {
    const institutionId = institutionParam(req);
    const { db } = await scoped(institutionId, recoveryMembers);
    const status = new URL(req.url).searchParams.get("status");
    let query = db.from("claims").select(fields).eq("institution_id", institutionId);
    if (status !== null) query = query.eq("status", recoveryInput(ClaimStatus, status));
    // Work that is waiting comes oldest first, so it can never fall off the list.
    const waiting = status === "submitted" || status === "approved";
    const { data, error } = await query.order("created_at", { ascending: waiting }).order("id").limit(100);
    return success(recoveryResult(ClaimList, data, error));
  } catch (error) {
    return failure(error);
  }
}

export async function POST(req: Request) {
  try {
    const input = recoveryInput(ClaimSubmission, await jsonBody(req));
    const key = requestKey(req);
    const { db } = await scoped(input.institutionId, ["student"]);
    const { data, error } = await db.rpc("cf_submit_claim", {
      p_institution_id: input.institutionId,
      p_report_id: input.reportId,
      p_candidate_id: input.candidateId,
      p_details: input.privateEvidence.details,
      p_context: input.privateEvidence.context ?? null,
      p_provenance: input.privateEvidence.provenance ?? null,
      p_request_key: key,
    });
    if (!error && data === null) throw new ApiError(503, "NOT_CONFIGURED", "Claim submission could not be confirmed");
    return success({ id: recoveryResult(uuid, data, error), status: "submitted" as const }, 201);
  } catch (error) {
    return failure(error);
  }
}
