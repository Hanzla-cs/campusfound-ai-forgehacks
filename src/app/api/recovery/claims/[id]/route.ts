import { failure, institutionParam, scoped, success } from "@/lib/security/api";
import { recoveryId, recoveryResult, recoveryStaff } from "@/lib/security/recovery";
import { StaffClaimDetail } from "@/types/recovery";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const id = recoveryId((await params).id);
    const institutionId = institutionParam(req);
    const { db } = await scoped(institutionId, recoveryStaff);
    const { data, error } = await db.rpc("cf_claim_staff_detail", {
      p_institution_id: institutionId,
      p_claim_id: id,
    });
    return success(recoveryResult(StaffClaimDetail, data, error));
  } catch (error) {
    return failure(error);
  }
}
