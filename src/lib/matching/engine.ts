import "server-only";
import type { MatchingEngine } from "@/features/matching/contract";

/**
 * Integration point for the AI matching branch. Returning null keeps the rules matcher.
 * See docs/INTEGRATION_CONTRACTS.md before connecting a provider.
 */
export function matchingEngine(): MatchingEngine | null {
  return null;
}
