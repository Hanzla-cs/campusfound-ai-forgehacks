import { failure, jsonBody, scoped, success } from "@/lib/security/api";
import { recoveryInput, recoveryResult, recoveryStaff } from "@/lib/security/recovery";
import { PickupRedemption, RecoveryReceipt } from "@/types/recovery";

export async function POST(req: Request) {
  try {
    const input = recoveryInput(PickupRedemption, await jsonBody(req));
    const { db } = await scoped(input.institutionId, recoveryStaff);
    const { data, error } = await db.rpc("cf_redeem_pickup", {
      p_institution_id: input.institutionId,
      p_token: input.token,
      p_identity_checked: input.identityChecked,
    }).single();
    return success(recoveryResult(RecoveryReceipt, data, error));
  } catch (error) {
    return failure(error);
  }
}
