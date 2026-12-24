import { failure, jsonBody, scoped, success } from "@/lib/security/api";
import { recoveryId, recoveryInput, recoveryResult } from "@/lib/security/recovery";
import { DismissMatches, DismissedCount } from "@/types/recovery";

type Ctx = { params: Promise<{ id: string }> };

/** The student rules out suggestions, or brings back all they ruled out. It lasts for this report, through every new search. */
export async function POST(req: Request, { params }: Ctx) {
  try {
    const id = recoveryId((await params).id);
    const input = recoveryInput(DismissMatches, await jsonBody(req));
    const { db } = await scoped(input.institutionId, ["student"]);
    const target = { p_institution_id: input.institutionId, p_report_id: id };
    const { data, error } = input.action === "restore"
      ? await db.rpc("cf_restore_matches", target)
      : await db.rpc("cf_dismiss_matches", { ...target, p_candidate_ids: input.candidateIds });
    return success(recoveryResult(DismissedCount, { count: data }, error));
  } catch (error) {
    return failure(error);
  }
}
