import { failure, institutionParam, jsonBody, scoped, success } from "@/lib/security/api";
import { recoveryInput, recoveryResult } from "@/lib/security/recovery";
import { TipsScope, TipsSeen } from "@/types/recovery";

/** Whether this student has closed the safety tips, on any device. */
export async function GET(req: Request) {
  try {
    const institutionId = institutionParam(req);
    const { db } = await scoped(institutionId, ["student"]);
    const { data, error } = await db.rpc("cf_tips_seen", { p_institution_id: institutionId });
    return success(recoveryResult(TipsSeen, { seen: data }, error));
  } catch (error) {
    return failure(error);
  }
}
/** The student closed them. Nothing else is kept. */
export async function POST(req: Request) {
  try {
    const { institutionId } = recoveryInput(TipsScope, await jsonBody(req));
    const { db } = await scoped(institutionId, ["student"]);
    const { data, error } = await db.rpc("cf_mark_tips_seen", { p_institution_id: institutionId });
    return success(recoveryResult(TipsSeen, { seen: data }, error));
  } catch (error) {
    return failure(error);
  }
}
