import { failure, institutionParam, scoped, success } from "@/lib/security/api";
import { recoveryInput, recoveryResult, recoveryStaff } from "@/lib/security/recovery";
import { PeriodAnalytics, PeriodQuery } from "@/types/recovery";

/** Items that came in and went back since a moment. The browser sends the start of a day in its own time zone. No moment means since the beginning. */
export async function GET(req: Request) {
  try {
    const institutionId = institutionParam(req);
    const { from } = recoveryInput(PeriodQuery, { from: new URL(req.url).searchParams.get("from") });
    const { db } = await scoped(institutionId, recoveryStaff);
    const { data, error } = await db.rpc("cf_recovery_period", { p_institution_id: institutionId, p_from: from, p_to: null });
    return success(recoveryResult(PeriodAnalytics, data, error));
  } catch (error) {
    return failure(error);
  }
}
