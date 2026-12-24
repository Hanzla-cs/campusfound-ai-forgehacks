import { MatchInput } from "../../types/contracts";
import type { EligibleItem, MatchingEngine, MatchingRequest, MatchingResult } from "./contract";
import {
  DEFAULT_THRESHOLDS,
  DEFAULT_TIME_WINDOW,
  DEFAULT_WEIGHTS,
  MAX_PHOTO_CHECKS,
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
import { brandsConflict } from "./attributes";
import { rankByRules, tokenizeDescription } from "./rules";
import {
  cosineSimilarity,
  filterEligibleItems,
  needsPhotoCheck,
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
  /** Items withheld because both sides have a photo and the photos could not be compared. */
  photoCheckIncompleteCount: number;
  photoErrorCode?: ProviderError["code"] | "UNKNOWN";
  providerAttempts: ProviderAttemptDiagnostic[];
  breakdowns: ComponentBreakdown[];
}

const PHOTO_CHECK_INCOMPLETE: MatchingResult = {
  state: "unavailable",
  candidates: [],
  message: "Photos could not be compared, so no match is suggested. Your report is still saved.",
};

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
 *    A pair with photos on both sides is withheld on every path unless the photos were compared.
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

    // A vague report never reaches a provider (the same two-word minimum as cf_ai_match_context).
    // Rules may still judge it, because they have their own specificity check.
    const tooVague = tokenizeDescription(safeLost.description).length < 2;
    const providers = tooVague ? [] : this.providers;

    // Nothing to compare. No provider is called, so the answer is not labeled as AI.
    if (eligible.length === 0 || (tooVague && this.providers.length > 0 && !this.allowRulesFallback)) {
      if (this.providers.length === 0 && !this.allowRulesFallback) {
        return {
          result: {
            state: "unavailable",
            candidates: [],
            message: "Matching service is not configured. Your report is saved.",
          },
          eligibleCount: eligible.length,
          inputCandidateCount: request.candidates.length,
          latencyMs: roundMs(performance.now() - start),
          usedFallback: false,
          visualAttempted: false,
          visualAppliedCount: 0,
          photoCheckIncompleteCount: 0,
          providerAttempts,
          breakdowns: [],
        };
      }

      return {
        result: { state: "no_match", candidates: [], method: "rules_only", version: RULES_VERSION },
        eligibleCount: eligible.length,
        inputCandidateCount: request.candidates.length,
        latencyMs: roundMs(performance.now() - start),
        usedFallback: this.providers.length === 0,
        visualAttempted: false,
        visualAppliedCount: 0,
        photoCheckIncompleteCount: 0,
        providerAttempts,
        breakdowns: [],
      };
    }

    for (const provider of providers) {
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
          photoCheckIncompleteCount: outcome.breakdowns.filter((b) => b.photoCheckIncomplete).length,
          photoErrorCode: outcome.photoErrorCode,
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

    const uncheckedPhotos = eligible.filter((item) => needsPhotoCheck(safeLost, item) && !brandsConflict(safeLost.description, item.features.description, safeLost.category)).length;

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
        photoCheckIncompleteCount: uncheckedPhotos,
        providerAttempts,
        breakdowns: [],
      };
    }

    // Rules cannot see photos, so they may not vouch for a pair whose photos were never compared.
    const fallbackVersion =
      this.providers.length > 0 ? RULES_FALLBACK_VERSION : RULES_VERSION;
    const rulesResult = rankByRules(safeLost, eligible.filter((item) => !needsPhotoCheck(safeLost, item)), {
      version: fallbackVersion,
      minScore: this.thresholds.rulesMinScore,
      timeWindow: this.timeWindow,
      locationLabels: this.locationLabels,
    });

    return {
      result: rulesResult.state === "no_match" && uncheckedPhotos > 0 ? PHOTO_CHECK_INCOMPLETE : rulesResult,
      eligibleCount: eligible.length,
      inputCandidateCount: request.candidates.length,
      latencyMs: roundMs(performance.now() - start),
      usedFallback: true,
      visualAttempted: false,
      visualAppliedCount: 0,
      photoCheckIncompleteCount: uncheckedPhotos,
      providerAttempts,
      breakdowns: [],
    };
  }

  private async rankWithProvider(
    provider: EmbeddingProvider,
    lost: MatchInput,
    eligible: readonly EligibleItem[],
  ): Promise<{
    result: MatchingResult;
    photoErrorCode?: ProviderError["code"] | "UNKNOWN";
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

    const semantic = candidateTextVecs.map((vec) => cosineSimilarity(lostTextVecs[0], vec));
    const visualScores = new Map<string, number>();
    let visualAttempted = false;
    let photoErrorCode: ProviderError["code"] | "UNKNOWN" | undefined;

    if (
      provider.supportsImages &&
      provider.embedImages &&
      lost.imageRef &&
      this.imageResolver
    ) {
      // An item whose words are too far off, or that names another maker, is refused whatever its photo shows, so its photo is not sent.
      const candidateRefs = eligible
        .map((item, idx) => ({ id: item.id, ref: item.features.imageRef, semantic: semantic[idx],
          otherBrand: brandsConflict(lost.description, item.features.description, lost.category) }))
        .filter((entry): entry is { id: string; ref: string; semantic: number; otherBrand: boolean } =>
          Boolean(entry.ref) && entry.semantic >= this.thresholds.minSemanticSimilarity && !entry.otherBrand)
        .sort((a, b) => b.semantic - a.semantic)
        .slice(0, MAX_PHOTO_CHECKS);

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
        } catch (err) {
          // Pairs without a photo still rank on text. Pairs with two photos are withheld by scoring.
          photoErrorCode = toSafeErrorCode(err);
          visualScores.clear();
        }
      }
    }

    const scoredInputs = eligible.map((item, idx) => ({
      item,
      semanticSimilarity: semantic[idx],
      visualSimilarity: visualScores.has(item.id) ? (visualScores.get(item.id) ?? null) : null,
    }));

    const { candidates, breakdowns } = rankScoredCandidates(lost, scoredInputs, {
      version: provider.version,
      weights: this.weights,
      thresholds: this.thresholds,
      timeWindow: this.timeWindow,
      locationLabels: this.locationLabels,
    });

    // One stored label covers the whole list, so "multimodal" requires a photo check on every item.
    const version = provider.version;
    let result: MatchingResult;
    if (candidates.length > 0) {
      const method = candidates.every((c) => c.method === "multimodal") ? "multimodal" : "semantic";
      result = { state: "matched", candidates, method, version };
    } else if (breakdowns.some((b) => b.photoCheckIncomplete)) {
      result = PHOTO_CHECK_INCOMPLETE;
    } else {
      result = { state: "no_match", candidates: [], method: visualScores.size > 0 ? "multimodal" : "semantic", version };
    }

    return {
      result,
      photoErrorCode,
      visualAttempted,
      visualAppliedCount: visualScores.size,
      breakdowns,
    };
  }
}

function roundMs(value: number): number {
  return Math.round(value * 100) / 100;
}
