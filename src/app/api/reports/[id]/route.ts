import { uuid } from "@/types/contracts";
import { ApiError, dbError, failure, institutionParam, safeFields, scoped, success } from "@/lib/security/api";

// Read one report by its full ID, even when it is outside the 100-row list.
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const {id} = await ctx.params;
    if (!uuid.safeParse(id).success) throw new ApiError(400, "INVALID_INPUT", "Invalid report");
    const institutionId = institutionParam(req);
    const {db,user} = await scoped(institutionId, ["student"]);
    const {data,error} = await db.from("lost_reports").select(safeFields)
      .eq("id",id).eq("institution_id",institutionId).eq("owner_id",user.id).maybeSingle();
    if(error) dbError(error);
    if(!data) throw new ApiError(404,"NOT_FOUND","Report not available");
    return success(data);
  } catch(e) { return failure(e); }
}
