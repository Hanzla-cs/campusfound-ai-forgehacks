"use server";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { z } from "zod";
const credentials=z.object({email:z.email().max(254),password:z.string().min(1).max(256)});
export async function signIn(form:FormData){
 const parsed=credentials.safeParse({email:form.get("email"),password:form.get("password")});
 if(!parsed.success) redirect("/auth/sign-in?error=invalid");
 let failed=false;
 try{const db=await supabaseServer();const {error}=await db.auth.signInWithPassword(parsed.data);failed=!!error;}catch{failed=true;}
 if(failed) redirect("/auth/sign-in?error=failed");
 redirect("/auth/session");
}
