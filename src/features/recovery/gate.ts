import "server-only";
import { redirect } from "next/navigation";
import { ApiError, identity } from "@/lib/security/api";
import { ConfigurationError } from "@/lib/supabase/server";
import type { Role } from "@/types/contracts";
import { DEMO_INSTITUTION } from "./demo";

export type Gate =
  | { state: "ok"; demo: boolean; institutionId: string }
  | { state: "forbidden" | "not_configured" | "unavailable" | "error" };

export const isDemo = () => process.env.NEXT_PUBLIC_CF_DEMO === "1";

/** Decides who sees an area. Every API route checks the role again, so this is not the only lock. */
export async function gate(roles: Role[]): Promise<Gate> {
  if (isDemo()) return { state: "ok", demo: true, institutionId: DEMO_INSTITUTION };
  let signedOut = false;
  try {
    const { db, user } = await identity();
    const { data, error } = await db.from("memberships").select("institution_id,role").eq("user_id", user.id).eq("active", true);
    if (error) return { state: "error" };
    const match = (data as { institution_id: string; role: Role }[]).find((m) => roles.includes(m.role));
    return match ? { state: "ok", demo: false, institutionId: match.institution_id } : { state: "forbidden" };
  } catch (e) {
    if (e instanceof ConfigurationError) return { state: "not_configured" };
    if (e instanceof ApiError && e.status === 401) signedOut = true;
    else if (e instanceof ApiError) return { state: e.status === 503 ? "unavailable" : "error" };
    else throw e;
  }
  if (signedOut) redirect("/auth/sign-in");
  return { state: "error" };
}
