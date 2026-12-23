import { failure, jsonBody, scoped, success } from "@/lib/security/api";
import { recoveryInput, recoveryResult, recoveryStaff } from "@/lib/security/recovery";
import { PickupPreview, PickupPreviewRequest } from "@/types/recovery";

/** Shows what a pass releases before anything changes. POST, so the code never appears in a URL or a log. */
export async function POST(req: Request) {
  try {
    const input = recoveryInput(PickupPreviewRequest, await jsonBody(req));
    const { db } = await scoped(input.institutionId, recoveryStaff);
    const { data, error } = await db.rpc("cf_pickup_preview", { p_institution_id: input.institutionId, p_token: input.token }).single();
    return success(recoveryResult(PickupPreview, data, error));
  } catch (error) {
    return failure(error);
  }
}
