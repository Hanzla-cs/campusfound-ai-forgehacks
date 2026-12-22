import { failure, institutionParam, scoped, success } from "@/lib/security/api";
import { recoveryResult, recoveryStaff } from "@/lib/security/recovery";
import { RecoveryAnalytics } from "@/types/recovery";

export async function GET(req: Request) {
  try {
    const institutionId = institutionParam(req);
    const { db } = await scoped(institutionId, recoveryStaff);
    const { data, error } = await db.rpc("cf_recovery_analytics", { p_institution_id: institutionId });
    return success(recoveryResult(RecoveryAnalytics, data, error));
  } catch (error) {
    return failure(error);
  }
}
