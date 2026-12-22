import { LocationList } from "@/types/contracts";
import { dbError, failure, institutionParam, scoped, success } from "@/lib/security/api";

// Campus locations for report/intake pickers. Any active member of the institution.
export async function GET(req: Request) {
  try {
    const institutionId = institutionParam(req);
    const { db } = await scoped(institutionId, ["student", "staff", "institution_admin"]);
    const { data, error } = await db
      .from("campus_locations")
      .select("id,name")
      .eq("institution_id", institutionId)
      .order("name");
    if (error) dbError(error);
    return success(LocationList.parse(data ?? []));
  } catch (e) {
    return failure(e);
  }
}
