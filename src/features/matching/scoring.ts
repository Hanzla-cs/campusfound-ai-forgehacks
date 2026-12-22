import { Candidate, MatchInput, uuid } from "../../types/contracts";
import type { EligibleItem } from "./contract";
import {
  DEFAULT_THRESHOLDS,
  DEFAULT_TIME_WINDOW,
  DEFAULT_WEIGHTS,
  MAX_CANDIDATES,
  MAX_REASONS,
  type MatchingThresholds,
  type SignalWeights,
  type TimeWindowConfig,
} from "./config";
import { computeTimeProximity, isWithinTimeWindow, roundScore } from "./rules";

const COLOR_ALIASES: Readonly<Record<string, string>> = {
  grey: "gray",
  charcoal: "gray",
  slate: "gray",
  graphite: "gray",
  navy: "blue",
  cobalt: "blue",
  teal: "blue",
  cyan: "blue",
  turquoise: "blue",
  sky: "blue",
  crimson: "red",
  maroon: "red",
  burgundy: "red",
  scarlet: "red",
  rose: "pink",
  magenta: "pink",
  violet: "purple",
  lavender: "purple",
  lilac: "purple",
  tan: "brown",
  beige: "brown",
  khaki: "brown",
  camel: "brown",
  cream: "white",
  ivory: "white",
  offwhite: "white",
  olive: "green",
  emerald: "green",
  mint: "green",
  sage: "green",
  lime: "green",
  gold: "yellow",
  mustard: "yellow",
  amber: "orange",
  peach: "orange",
  coral: "orange",
  stainless: "silver",
  metallic: "silver",
  chrome: "silver",
};

function normalizeColorToken(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/[^a-z]/g, "");
  return cleaned;
}

/**
 * Computes color similarity when both colors are known.
 * Returns `null` if either color is unknown/empty so callers can renormalize weights.
 */
export function computeColorSimilarity(
  lostColor: string | null,
  foundColor: string | null,
): number | null {
  if (!lostColor || !foundColor) return null;
  const a = normalizeColorToken(lostColor);
  const b = normalizeColorToken(foundColor);
  if (!a || !b) return null;
  if (a === b) return 1;

  const famA = COLOR_ALIASES[a] ?? a;
  const famB = COLOR_ALIASES[b] ?? b;
  if (famA === famB) {
    // Direct spelling equivalents like gray/grey count as exact; broader family counts as 0.7
    if ((a === "grey" && b === "gray") || (a === "gray" && b === "grey")) {
      return 1;
    }
    return 0.7;
  }
  return 0;
}

/**
 * Computes location compatibility when both campus location UUIDs are known.
 * Returns `null` when either location is unknown so unknown context never excludes an item.
 */
export function computeLocationSimilarity(
  lostLocationId: string | null,
  foundLocationId: string | null,
): number | null {
  if (!lostLocationId || !foundLocationId) return null;
  return lostLocationId === foundLocationId ? 1 : 0;
}

/**
 * Cosine similarity clamped to [0, 1] for non-negative ranking combination.
 * Returns 0 on mismatched dimensions or zero-norm vectors.
 */
export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    const va = a[i];
    const vb = b[i];
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  if (normA <= 0 || normB <= 0) return 0;
  const cos = dot / (Math.sqrt(normA) * Math.sqrt(normB));
  if (!Number.isFinite(cos)) return 0;
  return Math.min(1, Math.max(0, cos));
}

export interface ComponentBreakdown {
  itemId: string;
  visual: number | null;
  semantic: number;
  location: number | null;
  time: number;
  color: number | null;
  effectiveWeights: Partial<SignalWeights>;
  combinedScore: number;
  /** The words are close enough and both sides have a photo, but those were not compared, so the item is withheld. */
  photoCheckIncomplete: boolean;
  passedContentGate: boolean;
  passedThreshold: boolean;
}

export interface ScoreCandidateInput {
  item: EligibleItem;
  semanticSimilarity: number;
  /** Null when no comparison was made. If both sides have a photo, that withholds the item. */
  visualSimilarity: number | null;
}

export interface RankSemanticOptions {
  version: string;
  weights?: SignalWeights;
  thresholds?: MatchingThresholds;
  timeWindow?: TimeWindowConfig;
  locationLabels?: Readonly<Record<string, string>>;
}

export interface RankedOutput {
  candidates: Candidate[];
  breakdowns: ComponentBreakdown[];
}

/** A photo on both sides must be compared before the pair can be suggested. */
export function needsPhotoCheck(lost: MatchInput, item: EligibleItem): boolean {
  return Boolean(lost.imageRef && item.features.imageRef);
}

/**
 * Validates and filters eligible items strictly to safe MatchInput contracts,
 * matching category, and plausible discovery time window.
 */
export function filterEligibleItems(
  lost: MatchInput,
  candidates: readonly EligibleItem[],
  timeWindow: TimeWindowConfig = DEFAULT_TIME_WINDOW,
): EligibleItem[] {
  const safeLost = MatchInput.parse(lost);
  const seenIds = new Set<string>();
  const eligible: EligibleItem[] = [];

  for (const candidate of candidates) {
    if (!uuid.safeParse(candidate.id).success) continue;
    if (seenIds.has(candidate.id)) continue;

    const parsed = MatchInput.safeParse(candidate.features);
    if (!parsed.success) continue;

    const features = parsed.data;
    if (features.category !== safeLost.category) continue;
    if (!isWithinTimeWindow(safeLost.occurredAt, features.occurredAt, timeWindow)) continue;

    seenIds.add(candidate.id);
    eligible.push({ id: candidate.id, features });
  }

  return eligible;
}

/**
 * Combines visual, semantic text, location, time, and color signals using dynamic weight
 * renormalization over available signals, enforces the anti-match-fishing content gate,
 * caps results at top 3, and produces factual, non-sensitive reasons.
 *
 * Similarity scores are NEVER ownership probabilities or proof of ownership.
 */
export function rankScoredCandidates(
  lost: MatchInput,
  scoredItems: readonly ScoreCandidateInput[],
  options: RankSemanticOptions,
): RankedOutput {
  const weights = options.weights ?? DEFAULT_WEIGHTS;
  const thresholds = options.thresholds ?? DEFAULT_THRESHOLDS;
  const timeWindow = options.timeWindow ?? DEFAULT_TIME_WINDOW;
  const locationLabels = options.locationLabels;

  const breakdowns: ComponentBreakdown[] = [];
  const passing: Array<{
    item: EligibleItem;
    breakdown: ComponentBreakdown;
  }> = [];

  for (const entry of scoredItems) {
    const found = entry.item.features;
    const semantic = Math.min(1, Math.max(0, entry.semanticSimilarity));
    const visual =
      entry.visualSimilarity === null
        ? null
        : Math.min(1, Math.max(0, entry.visualSimilarity));
    const location = computeLocationSimilarity(lost.locationId, found.locationId);
    const time = computeTimeProximity(lost.occurredAt, found.occurredAt, timeWindow);
    const color = computeColorSimilarity(lost.color, found.color);

    // Renormalize weights strictly across signals present for this pair.
    const rawActive: Array<[keyof SignalWeights, number, number]> = [
      ["semantic", weights.semantic, semantic],
      ["time", weights.time, time],
    ];
    if (visual !== null) rawActive.push(["visual", weights.visual, visual]);
    if (location !== null) rawActive.push(["location", weights.location, location]);
    if (color !== null) rawActive.push(["color", weights.color, color]);

    const weightSum = rawActive.reduce((acc, [, w]) => acc + w, 0);
    const effectiveWeights: Partial<SignalWeights> = {};
    let weightedSum = 0;

    if (weightSum > 0) {
      for (const [key, w, value] of rawActive) {
        const normalized = w / weightSum;
        effectiveWeights[key] = Math.round(normalized * 10_000) / 10_000;
        weightedSum += normalized * value;
      }
    }

    const combinedScore = roundScore(weightedSum);

    // Anti-match-fishing & multimodal contradiction gate:
    // - Category + color + location + time alone can never surface inventory.
    // - When a visual similarity score exists, BOTH text and photo must meet their
    //   minimum similarity floors so a matching description paired with an unrelated
    //   (contradictory) photo returns `no_match` instead of leaking a candidate.
    // - When both sides have a photo but no score exists, the contradiction check did not run,
    //   so text alone is not enough.
    const passedText = semantic >= thresholds.minSemanticSimilarity;
    const photoCheckIncomplete = passedText && needsPhotoCheck(lost, entry.item) && visual === null;
    const passedContentGate =
      !photoCheckIncomplete &&
      passedText &&
      (visual === null || visual >= thresholds.minVisualSimilarity);

    const passedThreshold = passedContentGate && combinedScore >= thresholds.aiMinScore;

    const breakdown: ComponentBreakdown = {
      itemId: entry.item.id,
      visual: visual === null ? null : roundScore(visual),
      semantic: roundScore(semantic),
      location,
      time: roundScore(time),
      color,
      effectiveWeights,
      combinedScore,
      photoCheckIncomplete,
      passedContentGate,
      passedThreshold,
    };

    breakdowns.push(breakdown);
    if (passedThreshold) {
      passing.push({ item: entry.item, breakdown });
    }
  }

  passing.sort((a, b) => {
    if (b.breakdown.combinedScore !== a.breakdown.combinedScore) {
      return b.breakdown.combinedScore - a.breakdown.combinedScore;
    }
    return a.item.id.localeCompare(b.item.id);
  });

  const candidates = passing.slice(0, MAX_CANDIDATES).map((entry, idx) => {
    const b = entry.breakdown;
    const reasons: string[] = [];

    if (b.visual !== null && b.visual >= 0.7) {
      reasons.push("Strong visual similarity between item photos");
    } else if (b.visual !== null && b.visual >= thresholds.minVisualSimilarity) {
      reasons.push("Visual similarity between item photos");
    }

    if (b.semantic >= 0.72) {
      reasons.push("Closely related item description");
    } else if (b.semantic >= thresholds.minSemanticSimilarity) {
      reasons.push("Related item description");
    }

    reasons.push("Same category");

    if (b.location === 1) {
      reasons.push("Same campus location");
    }
    if (b.color === 1) {
      reasons.push("Matching color");
    } else if (b.color !== null && b.color >= 0.7) {
      reasons.push("Similar color family");
    }
    if (b.time >= 0.7) {
      reasons.push("Found within a few days of the reported loss");
    }

    const locId = entry.item.features.locationId;
    const locationLabel = locId && locationLabels ? (locationLabels[locId] ?? null) : null;

    return Candidate.parse({
      id: entry.item.id,
      rank: idx + 1,
      score: b.combinedScore,
      description: entry.item.features.description,
      category: entry.item.features.category,
      color: entry.item.features.color,
      locationLabel,
      reasons: reasons.slice(0, MAX_REASONS),
      method: b.visual === null ? "semantic" : "multimodal",
      version: options.version,
    });
  });

  return { candidates, breakdowns };
}
