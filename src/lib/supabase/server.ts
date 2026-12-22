import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
export class ConfigurationError extends Error {}
export async function supabaseServer() {
  const url=process.env.NEXT_PUBLIC_SUPABASE_URL, key=process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if(!url || !key) throw new ConfigurationError("Supabase development configuration is missing");
  try { const parsed=new URL(url); if(!["https:","http:"].includes(parsed.protocol)) throw new Error(); } catch {throw new ConfigurationError("Invalid Supabase URL");}
  const jar=await cookies();
  return createServerClient(url,key,{cookies:{
    getAll:()=>jar.getAll(),
    setAll:(entries)=>{
      // Server Components cannot write cookies; src/proxy.ts refreshes the session instead.
      try{for(const {name,value,options} of entries) jar.set(name,value,options);}catch{}
    }
  }});
}
