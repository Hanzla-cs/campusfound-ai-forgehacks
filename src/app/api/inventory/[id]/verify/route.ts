import { failure, jsonBody, scoped, success } from "@/lib/security/api";
import { recoveryId, recoveryInput, recoveryResult, recoveryStaff } from "@/lib/security/recovery";
import { InventoryStatus, VerifyDepositInput } from "@/types/contracts";

// Completes a drop-off record. Only after this can the item be matched, claimed and released.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const id = recoveryId((await params).id);
    const input = recoveryInput(VerifyDepositInput, await jsonBody(req));
    const { db } = await scoped(input.institutionId, recoveryStaff);
    const { data, error } = await db.rpc("cf_verify_deposit", {
      p_institution_id: input.institutionId,
      p_item_id: id,
      p_description: input.description,
      p_private_evidence: input.privateEvidence,
      p_storage_location: input.storageLocation,
      p_category: input.category ?? null,
      p_color: input.color ?? null,
      p_found_location_id: input.foundLocationId ?? null,
      p_custody_note: input.custodyNote ?? null,
    });
    return success({ status: recoveryResult(InventoryStatus, data, error) });
  } catch (error) {
    return failure(error);
  }
}
