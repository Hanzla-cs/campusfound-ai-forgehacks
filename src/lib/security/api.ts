import "server-only";
import { NextResponse } from "next/server";
import { ConfigurationError, supabaseServer } from "../supabase/server";
import type { ErrorCode, Role } from "../../types/contracts";
import { uuid } from "../../types/contracts";
import { inTime, refusedByAuth } from "@/lib/supabase/auth-check";
export class ApiError extends Error {
  constructor(public status:number,public code:ErrorCode,message:string){super(message);}
}
export function success<T>(data:T,status=200){return NextResponse.json({data,error:null},{status,headers:{"Cache-Control":"no-store"}});}
export function failure(err:unknown){
  const e=err instanceof ApiError?err:err instanceof ConfigurationError?new ApiError(503,"NOT_CONFIGURED","Development backend not configured"):new ApiError(500,"INTERNAL","Request could not be completed");
  return NextResponse.json({data:null,error:{code:e.code,message:e.message}},{status:e.status,headers:{"Cache-Control":"no-store"}});
}
export async function identity(){
  const db=await supabaseServer();
  // An outage must never look like being signed out.
  const {data,error}=await inTime(db.auth.getUser()).catch(()=>{throw new ApiError(503,"UNAVAILABLE","Sign-in service is unavailable");});
  if(error && !refusedByAuth(error)) throw new ApiError(503,"UNAVAILABLE","Sign-in service is unavailable");
  if(error || !data.user) throw new ApiError(401,"UNAUTHENTICATED","Sign in required");
  return {db,user:data.user};
}
export async function scoped(institutionId:string,roles:Role[]){
  if(!uuid.safeParse(institutionId).success) throw new ApiError(400,"INVALID_INPUT","Invalid institution");
  const {db,user}=await identity();
  const {data,error}=await db.from("memberships").select("role").eq("user_id",user.id).eq("institution_id",institutionId).eq("active",true).maybeSingle();
  if(error) throw new ApiError(500,"INTERNAL","Membership check failed");
  if(!data || !roles.includes(data.role)) throw new ApiError(403,"FORBIDDEN","Access denied");
  return {db,user};
}
export function institutionParam(req:Request){return new URL(req.url).searchParams.get("institutionId")??"";}
export function sameOrigin(req:Request){
  const origin=req.headers.get("origin");
  if(origin && origin!==new URL(req.url).origin) throw new ApiError(403,"FORBIDDEN","Cross-origin mutation denied");
}
export async function boundedBody(req:Request,max:number){
  if(Number(req.headers.get("content-length")??0)>max) throw new ApiError(400,"INVALID_INPUT","Request too large");
  const reader=req.body?.getReader(); if(!reader) throw new ApiError(400,"INVALID_INPUT","Request body required");
  const chunks:Uint8Array[]=[]; let count=0;
  while(true){const {done,value}=await reader.read();if(done)break;count+=value.byteLength;if(count>max){await reader.cancel();throw new ApiError(400,"INVALID_INPUT","Request too large");}chunks.push(value);}
  return Buffer.concat(chunks);
}
export async function jsonBody(req:Request){
  sameOrigin(req);
  if(!req.headers.get("content-type")?.toLowerCase().startsWith("application/json")) throw new ApiError(400,"INVALID_INPUT","JSON required");
  const body=await boundedBody(req,16_384);
  try{return JSON.parse(body.toString("utf8")) as unknown;}catch{throw new ApiError(400,"INVALID_INPUT","Invalid JSON");}
}
/** One key per form, sent again with every retry, so the database saves the form once. A caller can't leave it out. */
export function requestKey(req:Request){
  const key=uuid.safeParse(req.headers.get("idempotency-key"));
  if(!key.success) throw new ApiError(400,"INVALID_INPUT","Idempotency-Key header required");
  return key.data;
}
export function dbError(error:{code?:string}):never{
 if(error.code==="42501") throw new ApiError(403,"FORBIDDEN","Access denied");
 if(error.code==="CF422") throw new ApiError(409,"ALREADY_SAVED","This form was already saved with other details");
 if(error.code==="CF429") throw new ApiError(429,"RATE_LIMITED","Too many reports. Try again later");
 if(error.code==="23505") throw new ApiError(409,"CONFLICT","Record conflicts with existing state");
 if(["23503","23514","23502","22023","22P02"].includes(error.code??"")) throw new ApiError(400,"INVALID_INPUT","Some of these details weren’t accepted. Check them and try again.");
 throw new ApiError(500,"INTERNAL","Database operation failed");
}
export const safeFields="id,institution_id,category,description,color,location_id,occurred_at,status,created_at";
export const inventoryFields = safeFields+",reference,received_at,received_location_id,storage_location";
