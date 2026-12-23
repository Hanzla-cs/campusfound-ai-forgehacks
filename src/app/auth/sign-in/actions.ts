"use server";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { inTime, refusedByAuth } from "@/lib/supabase/auth-check";
import { z } from "zod";
const credentials=z.object({email:z.email().max(254),password:z.string().min(1).max(256)});
export async function signIn(form:FormData){
 const parsed=credentials.safeParse({email:form.get("email"),password:form.get("password")});
 if(!parsed.success) redirect("/auth/sign-in?error=invalid");
 let problem:"failed"|"busy"|"unavailable"|null=null;
 try{const db=await supabaseServer();const {error}=await inTime(db.auth.signInWithPassword(parsed.data),10_000);
  if(error) problem=error.status===429?"busy":refusedByAuth(error)?"failed":"unavailable";
 }catch{problem="unavailable";}
 if(problem) redirect("/auth/sign-in?error="+problem);
 redirect("/auth/session");
}
