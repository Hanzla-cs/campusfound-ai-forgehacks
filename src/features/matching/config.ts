export interface SignalWeights {
  visual: number;
  semantic: number;
  location: number;
  time: number;
  color: number;
}

export interface MatchingThresholds {
  /** Minimum combined score for semantic/multimodal candidates to be returned. */
  aiMinScore: number;
  /** Anti-fishing floor: minimum raw text cosine similarity in semantic mode. */
  minSemanticSimilarity: number;
  /** Anti-fishing floor: minimum raw visual cosine similarity to satisfy content gate in multimodal mode. */
  minVisualSimilarity: number;
  /** Minimum combined score for rules_only candidates (aligned with DB cf_run_rules_match). */
  rulesMinScore: number;
}

export interface TimeWindowConfig {
  /** Found items discovered more than this many ms before the loss are ineligible. */
  maxBeforeLossMs: number;
  /** Found items discovered more than this many ms after the loss are ineligible. */
  maxAfterLossMs: number;
  /** Linear decay horizon for the time proximity signal. */
  decayHorizonMs: number;
}

export const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Experimental starting weights from the CampusFound ForgeHacks Blueprint (Section 09).
 * Active signals are renormalized dynamically whenever optional signals (photo, location, color) are absent.
 */
export const DEFAULT_WEIGHTS: Readonly<SignalWeights> = Object.freeze({
  visual: 0.4,
  semantic: 0.3,
  location: 0.15,
  time: 0.1,
  color: 0.05,
});

export const DEFAULT_THRESHOLDS: Readonly<MatchingThresholds> = Object.freeze({
  aiMinScore: 0.48,
  minSemanticSimilarity: 0.38,
  minVisualSimilarity: 0.45,
  rulesMinScore: 0.45,
});

export const DEFAULT_TIME_WINDOW: Readonly<TimeWindowConfig> = Object.freeze({
  maxBeforeLossMs: 1 * DAY_MS,
  maxAfterLossMs: 60 * DAY_MS,
  decayHorizonMs: 14 * DAY_MS,
});

export const MAX_CANDIDATES = 3;
/**
 * Photos compared per search, closest descriptions first. With the student's own photo that is five
 * images, the trial key's limit for a minute. Items past this are withheld, not suggested on text.
 */
export const MAX_PHOTO_CHECKS = 4;
export const MAX_REASONS = 5;
export const DEFAULT_EMBEDDING_DIMENSION = 512;
export const DEFAULT_PROVIDER_TIMEOUT_MS = 8_000;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // Matches campusfound-items private bucket limit (5 MB)

/** Inputs per HTTP request. Three 5 MB photos stay under Cohere's 20 MB request limit once base64 encoded. */
export const TEXTS_PER_REQUEST = 96;
export const IMAGES_PER_REQUEST = 3;

export const RULES_VERSION = "rules-v1";
export const RULES_FALLBACK_VERSION = "rules-v1-fallback";
export const COHERE_EMBED_MODEL = "embed-v4.0";
export const OPENAI_EMBED_MODEL = "text-embedding-3-small";

export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
] as const);

export type AllowedImageMimeType = "image/jpeg" | "image/png" | "image/webp";
