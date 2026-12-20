import type { MatchInput, Candidate } from "../../types/contracts";
// The core server filters candidates before calling a provider. Never pass evidence or identities.
export interface EligibleItem { id:string; features:MatchInput }
export interface MatchingRequest { lost:MatchInput; candidates:readonly EligibleItem[] }
export type MatchingResult =
  | { state:"matched"; candidates:Candidate[]; method:"semantic"|"multimodal"|"rules_only"; version:string }
  | { state:"no_match"; candidates:[]; method:"semantic"|"multimodal"|"rules_only"; version:string }
  | { state:"unavailable"; candidates:[]; message:string };
export interface MatchingEngine { rank(request:MatchingRequest):Promise<MatchingResult> }
