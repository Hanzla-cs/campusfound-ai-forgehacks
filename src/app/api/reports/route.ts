import { LostReportInput } from "@/types/contracts";
import { ApiError, dbError, failure, institutionParam, jsonBody, requestKey, safeFields, scoped, success } from "@/lib/security/api";
export async function GET(req:Request){
 try{const institutionId=institutionParam(req);const {db,user}=await scoped(institutionId,["student"]);
 const {data,error}=await db.from("lost_reports").select(safeFields).eq("institution_id",institutionId).eq("owner_id",user.id).order("created_at",{ascending:false}).limit(100);
 if(error) dbError(error);return success(data);}catch(e){return failure(e);}
}
export async function POST(req:Request){
 try{const parsed=LostReportInput.safeParse(await jsonBody(req));if(!parsed.success) throw new ApiError(400,"INVALID_INPUT","Invalid report fields");
 const x=parsed.data,key=requestKey(req);const {db,user}=await scoped(x.institutionId,["student"]);
 const {data:id,error}=await db.rpc("cf_create_lost_report",{p_institution_id:x.institutionId,p_category:x.category,p_description:x.description,p_color:x.color??null,p_location_id:x.locationId??null,p_occurred_at:x.occurredAt,p_request_key:key});
 if(error) dbError(error);
 const r=await db.from("lost_reports").select(safeFields).eq("id",id).eq("institution_id",x.institutionId).eq("owner_id",user.id).single();
 if(r.error) dbError(r.error); return success(r.data,201);}catch(e){return failure(e);}
}
