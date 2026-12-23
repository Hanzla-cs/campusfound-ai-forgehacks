import { ApiError, dbError, failure, institutionParam, inventoryFields, scoped, success } from "@/lib/security/api";
import { recoveryId, recoveryStaff } from "@/lib/security/recovery";

/** One item, however old. The list holds only the newest ones. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const id = recoveryId((await params).id);
    const institutionId = institutionParam(req);
    const { db } = await scoped(institutionId, recoveryStaff);
    const { data, error } = await db.from("found_items").select(inventoryFields).eq("id", id).eq("institution_id", institutionId).maybeSingle();
    if (error) dbError(error);
    if (!data) throw new ApiError(404, "NOT_FOUND", "Item not found");
    return success(data);
  } catch (error) {
    return failure(error);
  }
}
