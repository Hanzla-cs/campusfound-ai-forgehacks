export type { EligibleItem, MatchingEngine, MatchingRequest, MatchingResult } from "./contract";
export { VectorCache, type VectorCacheStats } from "./cache";
export {
  ALLOWED_IMAGE_MIME_TYPES,
  COHERE_EMBED_MODEL,
  DAY_MS,
  DEFAULT_EMBEDDING_DIMENSION,
  DEFAULT_PROVIDER_TIMEOUT_MS,
  DEFAULT_THRESHOLDS,
  DEFAULT_TIME_WINDOW,
  DEFAULT_WEIGHTS,
  MAX_CANDIDATES,
  MAX_IMAGE_BYTES,
  MAX_REASONS,
  OPENAI_EMBED_MODEL,
  RULES_FALLBACK_VERSION,
  RULES_VERSION,
  type AllowedImageMimeType,
  type MatchingThresholds,
  type SignalWeights,
  type TimeWindowConfig,
} from "./config";
export {
  CampusFoundMatchingEngine,
  type MatchingDiagnostics,
  type MatchingEngineOptions,
  type ProviderAttemptDiagnostic,
} from "./engine";
export {
  buildProviderChain,
  type ProviderChainOptions,
  type ProviderRateLimiters,
} from "./provider-chain";
export {
  CachedEmbeddingProvider,
  CohereEmbedV4Provider,
  OpenAIEmbeddingProvider,
  ProviderError,
  validateResolvedImage,
  type CohereProviderOptions,
  type EmbeddingInputType,
  type EmbeddingProvider,
  type FetchLike,
  type ImageResolver,
  type OpenAIProviderOptions,
  type ResolvedImage,
} from "./providers";
export {
  DEFAULT_PROVIDER_RATE_LIMITS,
  ProviderRateLimiter,
  RateLimitedEmbeddingProvider,
  type RateLimiterOptions,
  type RateLimitWindow,
} from "./rate-limit";
export {
  computeTimeProximity,
  isWithinTimeWindow,
  rankByRules,
  roundScore,
  tokenizeDescription,
  type RulesRankOptions,
} from "./rules";
export {
  buildMatchingRequestFromRows,
  inventoryRowsToEligibleItems,
  reportRowToMatchInput,
  toMatchCandidatePersistenceRows,
  type PersistedCandidateRow,
  type SafeInventoryRow,
  type SafeReportRow,
} from "./integration";
export {
  computeColorSimilarity,
  computeLocationSimilarity,
  cosineSimilarity,
  filterEligibleItems,
  rankScoredCandidates,
  type ComponentBreakdown,
  type RankedOutput,
  type RankSemanticOptions,
  type ScoreCandidateInput,
} from "./scoring";
