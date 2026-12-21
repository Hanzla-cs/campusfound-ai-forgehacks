import { MatchInput } from "../../types/contracts";
import type { EligibleItem, MatchingEngine, MatchingRequest, MatchingResult } from "./contract";
import {
  DEFAULT_THRESHOLDS,
  DEFAULT_TIME_WINDOW,
  DEFAULT_WEIGHTS,
  RULES_FALLBACK_VERSION,
  RULES_VERSION,
  type MatchingThresholds,
  type SignalWeights,
  type TimeWindowConfig,
} from "./config";
import {
  ProviderError,
  type EmbeddingProvider,
  type ImageResolver,
  type ResolvedImage,
} from "./providers";
import { rankByRules } from "./rules";
import {
  cosineSimilarity,
  filterEligibleItems,
  rankScoredCandidates,
  type ComponentBreakdown,
} from "./scoring";

export interface MatchingEngineOptions {
  /** Ordered list of embedding providers (e.g. [CohereEmbedV4, OpenAI]). */
  providers?: readonly EmbeddingProvider[];
  /** Optional trusted callback to resolve private storage image references. */
  imageResolver?: ImageResolver;
  /** Optional campus location UUID -> display label map. */
  locationLabels?: Readonly<Record<string, string>>;
  weights?: SignalWeights;
  thresholds?: MatchingThresholds;
  timeWindow?: TimeWindowConfig;
  /**
   * When true (default), falls back to honestly labeled `rules_only` matching if all embedding
   * providers fail or are unconfigured. Set false to return explicit `{ state: "unavailable" }`.
   */
  allowRulesFallback?: boolean;
}

export interface ProviderAttemptDiagnostic {
  provider: string;
  status: "succeeded" | "failed";
  errorCode?: ProviderError["code"] | "UNKNOWN";
  durationMs: number;
}

export interface MatchingDiagnostics {
  result: MatchingResult;
  eligibleCount: number;
  inputCandidateCount: number;
  latencyMs: number;
  usedFallback: boolean;
  visualAttempted: boolean;
  visualAppliedCount: number;
  providerAttempts: ProviderAttemptDiagnostic[];
  breakdowns: ComponentBreakdown[];
}

function toSafeErrorCode(err: unknown): ProviderError["code"] | "UNKNOWN" {
  if (err instanceof ProviderError) return err.code;
  return "UNKNOWN";
}

async function safeResolveImage(
  resolver: ImageResolver,
  imageRef: string,
): Promise<ResolvedImage | null> {
  try {
    return await resolver(imageRef);
  } catch {
    return null;
  }
}

/**
 * Server-side CampusFound matching engine implementing `MatchingEngine`:
 * 1. Validates inputs against strict `MatchInput` schemas (rejects identities/private evidence).
 * 2. Enforces same-category and plausible time-window pre-ranking gates.
 * 3. Runs Cohere Embed v4.0 (multimodal or semantic) -> OpenAI semantic fallback -> labeled `rules_only` fallback.
 * 4. Applies dynamic signal weight renormalization, anti-fishing content floors, and top-3 capping.
 */
export class CampusFoundMatchingEngine implements MatchingEngine {
  private readonly providers: readonly EmbeddingProvider[];
  private readonly imageResolver?: ImageResolver;
  private readonly locationLabels?: Readonly<Record<string, string>>;
  private readonly weights: SignalWeights;
  private readonly thresholds: MatchingThresholds;
  private readonly timeWindow: TimeWindowConfig;
  private readonly allowRulesFallback: boolean;

  constructor(options: MatchingEngineOptions = {}) {
    this.providers = options.providers ?? [];
    this.imageResolver = options.imageResolver;
    this.locationLabels = options.locationLabels;
    this.weights = options.weights ?? DEFAULT_WEIGHTS;
    this.thresholds = options.thresholds ?? DEFAULT_THRESHOLDS;
    this.timeWindow = options.timeWindow ?? DEFAULT_TIME_WINDOW;
    this.allowRulesFallback = options.allowRulesFallback ?? true;
  }

  async rank(request: MatchingRequest): Promise<MatchingResult> {
    const diagnostics = await this.rankWithDiagnostics(request);
    return diagnostics.result;
  }

  async rankWithDiagnostics(request: MatchingRequest): Promise<MatchingDiagnostics> {
    const start = performance.now();
    const safeLost = MatchInput.parse(request.lost);
    const eligible = filterEligibleItems(safeLost, request.candidates, this.timeWindow);
    const providerAttempts: ProviderAttemptDiagnostic[] = [];

    // Zero eligible candidates -> honest no_match without wasting provider quota.
    if (eligible.length === 0) {
      if (this.providers.length === 0 && !this.allowRulesFallback) {
        return {
          result: {
            state: "unavailable",
            candidates: [],
            message: "Matching service is not configured. Your report is saved.",
          },
          eligibleCount: 0,
          inputCandidateCount: request.candidates.length,
          latencyMs: roundMs(performance.now() - start),
          usedFallback: false,
          visualAttempted: false,
          visualAppliedCount: 0,
          providerAttempts,
          breakdowns: [],
        };
      }

      const primary = this.providers[0];
      const method = primary
        ? primary.supportsImages && safeLost.imageRef && this.imageResolver
          ? "multimodal"
          : "semantic"
        : "rules_only";
      const version = primary ? primary.version : RULES_VERSION;

      return {
        result: { state: "no_match", candidates: [], method, version },
        eligibleCount: 0,
        inputCandidateCount: request.candidates.length,
        latencyMs: roundMs(performance.now() - start),
        usedFallback: this.providers.length === 0,
        visualAttempted: false,
        visualAppliedCount: 0,
        providerAttempts,
        breakdowns: [],
      };
    }

    for (const provider of this.providers) {
      const attemptStart = performance.now();
      try {
        const outcome = await this.rankWithProvider(provider, safeLost, eligible);
        providerAttempts.push({
          provider: provider.name,
          status: "succeeded",
          durationMs: roundMs(performance.now() - attemptStart),
        });
        return {
          result: outcome.result,
          eligibleCount: eligible.length,
          inputCandidateCount: request.candidates.length,
          latencyMs: roundMs(performance.now() - start),
          usedFallback: providerAttempts.length > 1,
          visualAttempted: outcome.visualAttempted,
          visualAppliedCount: outcome.visualAppliedCount,
          providerAttempts,
          breakdowns: outcome.breakdowns,
        };
      } catch (err) {
        providerAttempts.push({
          provider: provider.name,
          status: "failed",
          errorCode: toSafeErrorCode(err),
          durationMs: roundMs(performance.now() - attemptStart),
        });
      }
    }

    if (!this.allowRulesFallback) {
      return {
        result: {
          state: "unavailable",
          candidates: [],
          message:
            this.providers.length === 0
              ? "Matching provider is not configured. Your report is still saved."
              : "Matching provider is temporarily unavailable. Your report is still saved.",
        },
        eligibleCount: eligible.length,
        inputCandidateCount: request.candidates.length,
        latencyMs: roundMs(performance.now() - start),
        usedFallback: false,
        visualAttempted: false,
        visualAppliedCount: 0,
        providerAttempts,
        breakdowns: [],
      };
    }

    const fallbackVersion =
      this.providers.length > 0 ? RULES_FALLBACK_VERSION : RULES_VERSION;
    const rulesResult = rankByRules(safeLost, eligible, {
      version: fallbackVersion,
      minScore: this.thresholds.rulesMinScore,
      timeWindow: this.timeWindow,
      locationLabels: this.locationLabels,
    });

    return {
      result: rulesResult,
      eligibleCount: eligible.length,
      inputCandidateCount: request.candidates.length,
      latencyMs: roundMs(performance.now() - start),
      usedFallback: true,
      visualAttempted: false,
      visualAppliedCount: 0,
      providerAttempts,
      breakdowns: [],
    };
  }

  private async rankWithProvider(
    provider: EmbeddingProvider,
    lost: MatchInput,
    eligible: readonly EligibleItem[],
  ): Promise<{
    result: Extract<MatchingResult, { state: "matched" | "no_match" }>;
    visualAttempted: boolean;
    visualAppliedCount: number;
    breakdowns: ComponentBreakdown[];
  }> {
    // Embed pure descriptions (without color/category prefixes) so semantic cosine similarity
    // cleanly distinguishes items within the same category and enforces the anti-fishing floor.
    const [lostTextVecs, candidateTextVecs] = await Promise.all([
      provider.embedTexts([lost.description.trim()], "search_query"),
      provider.embedTexts(
        eligible.map((item) => item.features.description.trim()),
        "search_document",
      ),
    ]);

    const lostTextVec = lostTextVecs[0];
    const visualScores = new Map<string, number>();
    let visualAttempted = false;

    // Optional photo matching must never block the text path.
    if (
      provider.supportsImages &&
      provider.embedImages &&
      lost.imageRef &&
      this.imageResolver
    ) {
      const candidateRefs = eligible
        .map((item) => ({ id: item.id, ref: item.features.imageRef }))
        .filter((entry): entry is { id: string; ref: string } => Boolean(entry.ref));

      if (candidateRefs.length > 0) {
        visualAttempted = true;
        try {
          const [lostImg, resolvedCandidates] = await Promise.all([
            safeResolveImage(this.imageResolver, lost.imageRef),
            Promise.all(
              candidateRefs.map(async ({ id, ref }) => ({
                id,
                image: await safeResolveImage(this.imageResolver!, ref),
              })),
            ),
          ]);

          const validCandidates = resolvedCandidates.filter(
            (entry): entry is { id: string; image: ResolvedImage } => entry.image !== null,
          );

          if (lostImg && validCandidates.length > 0) {
            const allImageVecs = await provider.embedImages([
              lostImg,
              ...validCandidates.map((entry) => entry.image),
            ]);
            const lostImgVec = allImageVecs[0];
            for (let i = 0; i < validCandidates.length; i += 1) {
              visualScores.set(
                validCandidates[i].id,
                cosineSimilarity(lostImgVec, allImageVecs[i + 1]),
              );
            }
          }
        } catch {
          // Graceful degradation: drop back to text-only semantic ranking if image embedding fails.
          visualScores.clear();
        }
      }
    }

    const method: "semantic" | "multimodal" =
      visualScores.size > 0 ? "multimodal" : "semantic";

    const scoredInputs = eligible.map((item, idx) => ({
      item,
      semanticSimilarity: cosineSimilarity(lostTextVec, candidateTextVecs[idx]),
      visualSimilarity: visualScores.has(item.id) ? (visualScores.get(item.id) ?? null) : null,
    }));

    const { candidates, breakdowns } = rankScoredCandidates(lost, scoredInputs, {
      method,
      version: provider.version,
      weights: this.weights,
      thresholds: this.thresholds,
      timeWindow: this.timeWindow,
      locationLabels: this.locationLabels,
    });

    const result: Extract<MatchingResult, { state: "matched" | "no_match" }> =
      candidates.length > 0
        ? { state: "matched", candidates, method, version: provider.version }
        : { state: "no_match", candidates: [], method, version: provider.version };

    return {
      result,
      visualAttempted,
      visualAppliedCount: visualScores.size,
      breakdowns,
    };
  }
}

function roundMs(value: number): number {
  return Math.round(value * 100) / 100;
}
