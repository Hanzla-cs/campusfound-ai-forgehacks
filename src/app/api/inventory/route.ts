import { FoundItemInput, InventoryStatus } from "@/types/contracts";
import { ApiError, dbError, failure, institutionParam, inventoryFields, jsonBody, requestKey, scoped, success } from "@/lib/security/api";
export async function GET(req:Request){
 try{const institutionId=institutionParam(req);const {db}=await scoped(institutionId,["staff","institution_admin"]);
 const status=new URL(req.url).searchParams.get("status");
 // Unchecked drop-offs are work to do, so the longest wait comes first and can never fall off the list.
 const oldestFirst=status==="unverified";
 let query=db.from("found_items").select(inventoryFields).eq("institution_id",institutionId);
 if(status!==null){const parsed=InventoryStatus.safeParse(status);if(!parsed.success) throw new ApiError(400,"INVALID_INPUT","Invalid status");query=query.eq("status",parsed.data);}
 const {data,error}=await query.order("created_at",{ascending:oldestFirst}).limit(100);
 if(error) dbError(error);return success(data);}catch(e){return failure(e);}
}
export async function POST(req:Request){
 try{const parsed=FoundItemInput.safeParse(await jsonBody(req));if(!parsed.success) throw new ApiError(400,"INVALID_INPUT","Invalid inventory fields");
 const x=parsed.data,key=requestKey(req);const {db}=await scoped(x.institutionId,["staff","institution_admin"]);
 const {data:id,error}=await db.rpc("cf_register_found_item",{p_institution_id:x.institutionId,p_category:x.category,p_description:x.description,p_color:x.color??null,p_location_id:x.locationId??null,p_occurred_at:x.occurredAt,p_private_evidence:x.privateEvidence,p_custody_note:x.custodyNote??null,p_request_key:key});
 if(error) dbError(error);
 const r=await db.from("found_items").select(inventoryFields).eq("id",id).eq("institution_id",x.institutionId).single();
 if(r.error) dbError(r.error);return success(r.data,201);}catch(e){return failure(e);}
}
