import { LocationList } from "@/types/contracts";
import { failure, institutionParam, scoped, success } from "@/lib/security/api";
import { recoveryMembers, recoveryResult } from "@/lib/security/recovery";

// Desks authorized to receive found items. Students see where to go; staff pick the receiving desk.
export async function GET(req: Request) {
  try {
    const institutionId = institutionParam(req);
    const { db } = await scoped(institutionId, recoveryMembers);
    const { data, error } = await db.from("campus_locations").select("id,name")
      .eq("institution_id", institutionId).eq("is_dropoff", true).order("name");
    return success(recoveryResult(LocationList, data, error));
  } catch (error) {
    return failure(error);
  }
}
