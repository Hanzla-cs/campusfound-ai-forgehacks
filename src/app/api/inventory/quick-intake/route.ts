import { ApiError, dbError, failure, inventoryFields, jsonBody, requestKey, scoped, success } from "@/lib/security/api";
import { recoveryInput, recoveryResult, recoveryStaff } from "@/lib/security/recovery";
import { QuickIntakeInput, uuid } from "@/types/contracts";

// Staff receive a physical drop-off. The finder needs no account and no personal details are stored.
export async function POST(req: Request) {
  try {
    const input = recoveryInput(QuickIntakeInput, await jsonBody(req));
    const key = requestKey(req);
    const { db } = await scoped(input.institutionId, recoveryStaff);
    const { data, error } = await db.rpc("cf_quick_intake", {
      p_institution_id: input.institutionId,
      p_category: input.category,
      p_received_location_id: input.receivedLocationId,
      p_custody_confirmed: input.custodyConfirmed,
      p_color: input.color ?? null,
      p_description: input.description ?? null,
      p_found_location_id: input.foundLocationId ?? null,
      p_found_at: input.foundAt ?? null,
      p_storage_location: input.storageLocation ?? null,
      p_request_key: key,
    });
    if (!error && data === null) throw new ApiError(503, "NOT_CONFIGURED", "Deposit could not be confirmed");
    const id = recoveryResult(uuid, data, error);
    const item = await db.from("found_items").select(inventoryFields).eq("id", id).eq("institution_id", input.institutionId).single();
    if (item.error) dbError(item.error);
    return success(item.data, 201);
  } catch (error) {
    return failure(error);
  }
}
