import { failure, jsonBody, scoped, success } from "@/lib/security/api";
import { recoveryId, recoveryInput, recoveryResult, recoveryStaff } from "@/lib/security/recovery";
import { ClaimStatus } from "@/types/contracts";
import { ClaimAction, PickupAuthorization } from "@/types/recovery";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const id = recoveryId((await params).id);
    const input = recoveryInput(ClaimAction, await jsonBody(req));
    const studentAction = input.action === "withdraw" || input.action === "issue_pickup";
    const { db } = await scoped(input.institutionId, studentAction ? ["student"] : recoveryStaff);
    const target = { p_institution_id: input.institutionId, p_claim_id: id };

    if (input.action === "issue_pickup") {
      const { data, error } = await db.rpc("cf_issue_pickup", target).single();
      return success(recoveryResult(PickupAuthorization, data, error), 201);
    }
    if (input.action === "withdraw" || input.action === "revoke") {
      const { data, error } = await db.rpc("cf_cancel_claim", { ...target, p_action: input.action });
      return success({ status: recoveryResult(ClaimStatus, data, error) });
    }

    if (input.action === "reopen") {
      const { data, error } = await db.rpc("cf_reopen_claim", target);
      return success({ status: recoveryResult(ClaimStatus, data, error) });
    }

    const { data, error } = await db.rpc("cf_review_claim", {
      ...target,
      p_action: input.action,
      p_checks: input.action === "reject" ? [] : input.checks,
      p_reason: input.action === "reject" ? input.reason : null,
    });
    return success({ status: recoveryResult(ClaimStatus, data, error) });
  } catch (error) {
    return failure(error);
  }
}
