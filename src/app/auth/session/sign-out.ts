"use server";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
export async function signOut(){
 let failed=false;
 try{const db=await supabaseServer();const {error}=await db.auth.signOut();failed=!!error;}catch{failed=true;}
 if(failed) redirect("/auth/session?error=signout");
 redirect("/auth/sign-in");
}
