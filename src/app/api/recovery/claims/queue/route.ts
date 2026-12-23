import { dbError, failure, institutionParam, inventoryFields, scoped, success } from "@/lib/security/api";
import { recoveryResult, recoveryStaff } from "@/lib/security/recovery";
import { claimQueue } from "@/lib/recovery-queue";
import type { InventoryRecord } from "@/types/contracts";
import { StaffClaimDetail } from "@/types/recovery";

const LIMIT = 100, AT_ONCE = 20;

/** The staff lists: claims waiting for a decision or for pickup, longest wait first. Private proof is read here and left here. */
export async function GET(req: Request) {
  try {
    const institutionId = institutionParam(req);
    const { db } = await scoped(institutionId, recoveryStaff);
    const lists = await Promise.all((["submitted", "approved"] as const).map((status) => db.from("claims").select("id")
      .eq("institution_id", institutionId).eq("status", status).order("created_at").order("id").limit(LIMIT)));
    const ids = lists.flatMap(({ data, error }) => { if (error) dbError(error); return data ?? []; }).map((c) => c.id as string);
    const details: StaffClaimDetail[] = [];
    for (let i = 0; i < ids.length; i += AT_ONCE) {
      details.push(...await Promise.all(ids.slice(i, i + AT_ONCE).map(async (id) => {
        const { data, error } = await db.rpc("cf_claim_staff_detail", { p_institution_id: institutionId, p_claim_id: id });
        return recoveryResult(StaffClaimDetail, data, error);
      })));
    }
    if (!details.length) return success([]);
    const { data, error } = await db.from("found_items").select(inventoryFields).eq("institution_id", institutionId)
      .in("id", [...new Set(details.map((d) => d.itemId))]);
    if (error) dbError(error);
    return success(claimQueue(details, data as unknown as InventoryRecord[]));
  } catch (error) {
    return failure(error);
  }
}
