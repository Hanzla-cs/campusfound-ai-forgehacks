import "server-only";
import type { MatchingEngine } from "@/features/matching/contract";
import type { ImageResolver } from "@/features/matching/providers";
import { createServerMatchingEngine } from "@/features/matching/server";

const set = (name: string) => Boolean(process.env[name]?.trim());

/** AI matching is off unless CF_AI_MATCHING is exactly "on" and a provider key exists. */
const enabled = () => process.env.CF_AI_MATCHING === "on" && (set("COHERE_API_KEY") || set("OPENAI_API_KEY"));

/** Returns null while AI matching is off, which keeps the rules matcher. */
export function matchingEngine(imageResolver?: ImageResolver): MatchingEngine | null {
  return enabled() ? createServerMatchingEngine({ imageResolver, allowRulesFallback: false }) : null;
}

/** Photos need Cohere, because OpenAI's embeddings cannot read them, and the server credential to load the desk's photos. */
export function photoMatchingReady(): boolean {
  return enabled() && set("COHERE_API_KEY") && set("SUPABASE_SERVICE_ROLE_KEY") && set("NEXT_PUBLIC_SUPABASE_URL");
}
