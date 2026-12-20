import { identity, success, failure, dbError } from "@/lib/security/api";
export async function GET(){
  try {const {db,user}=await identity();const {data,error}=await db.from("memberships").select("institution_id,role,institutions(name)").eq("user_id",user.id).eq("active",true);
  if(error) dbError(error);return success({id:user.id,memberships:data});}catch(e){return failure(e);}
}
