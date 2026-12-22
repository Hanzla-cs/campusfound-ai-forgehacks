import { failure, jsonBody, scoped, success } from "@/lib/security/api";
import { recoveryId, recoveryInput, recoveryResult } from "@/lib/security/recovery";
import { ReportStatus } from "@/types/contracts";
import { CloseReport } from "@/types/recovery";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const id = recoveryId((await params).id);
    const input = recoveryInput(CloseReport, await jsonBody(req));
    const { db } = await scoped(input.institutionId, ["student"]);
    const { data, error } = await db.rpc("cf_close_report", {
      p_institution_id: input.institutionId,
      p_report_id: id,
    });
    return success({ status: recoveryResult(ReportStatus, data, error) });
  } catch (error) {
    return failure(error);
  }
}
