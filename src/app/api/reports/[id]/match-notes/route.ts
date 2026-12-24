import { failure, institutionParam, scoped, success } from "@/lib/security/api";
import { recoveryId, recoveryResult } from "@/lib/security/recovery";
import { MatchNotes } from "@/types/recovery";

/** Why a report shows fewer suggestions than were found. Only for the student who made it. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const id = recoveryId((await params).id);
    const institutionId = institutionParam(req);
    const { db } = await scoped(institutionId, ["student"]);
    const { data, error } = await db.rpc("cf_match_notes", { p_institution_id: institutionId, p_report_id: id });
    return success(recoveryResult(MatchNotes, data, error));
  } catch (error) {
    return failure(error);
  }
}
