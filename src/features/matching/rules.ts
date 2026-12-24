import { Candidate, type MatchInput } from "../../types/contracts";
import type { EligibleItem, MatchingResult } from "./contract";
import { brandsConflict, colorContradictions } from "./attributes";
import {
  DEFAULT_THRESHOLDS,
  DEFAULT_TIME_WINDOW,
  MAX_CANDIDATES,
  MAX_REASONS,
  RULES_VERSION,
  type TimeWindowConfig,
} from "./config";

const NON_ALNUM = /[^a-z0-9]+/;
const STOPWORDS = new Set([
  "the", "and", "for", "with", "from", "into", "onto", "that", "this", "these", "those",
  "lost", "found", "item", "has", "have", "had", "was", "were", "are", "its", "their",
  "near", "inside", "outside", "containing", "holding", "kept", "made",
  "front", "back", "side", "top", "bottom", "small", "large", "medium",
  "something", "thing", "stuff", "object", "pair",
]);
// Color words are scored separately by the color signal and must not satisfy the
// anti-fishing description overlap gate when staff also mention color in the description.
const COLOR_WORDS = new Set([
  "black", "white", "gray", "grey", "silver", "blue", "navy", "red", "maroon", "crimson",
  "green", "olive", "yellow", "gold", "orange", "purple", "violet", "pink", "brown",
  "tan", "beige", "cream", "teal", "cyan", "charcoal", "matte", "dark", "light",
]);

// Category-echo words alone (e.g. "wallet", "bag", "keys") must not satisfy the
// rules-v2 specificity gate so a bare category report returns `no_match`.
const CATEGORY_WORDS = new Set([
  "electronic", "electronics", "device", "gadget",
  "bag", "bags",
  "wallet", "wallets",
  "key", "keys",
  "clothing", "clothes", "garment", "apparel",
  "stationery", "supply", "supplies",
  "bottle", "bottles",
  "other", "misc",
]);

/**
 * Extracts distinct lowercase alphanumeric specific content tokens (length >= 3, excluding
 * common stopwords, standalone color adjectives, and bare category-echo words) so generic
 * probes ("wallet", "black zzz") cannot satisfy the anti-fishing description overlap gate.
 */
export function tokenizeDescription(text: string): string[] {
  const seen = new Set<string>();
  for (const part of text.toLowerCase().split(NON_ALNUM)) {
    if (
      part.length >= 3 &&
      !STOPWORDS.has(part) &&
      !COLOR_WORDS.has(part) &&
      !CATEGORY_WORDS.has(part)
    ) {
      seen.add(part);
    }
  }
  return [...seen];
}

export function isWithinTimeWindow(
  lostOccurredAt: string,
  foundOccurredAt: string,
  window: TimeWindowConfig = DEFAULT_TIME_WINDOW,
): boolean {
  const lostMs = Date.parse(lostOccurredAt);
  const foundMs = Date.parse(foundOccurredAt);
  if (!Number.isFinite(lostMs) || !Number.isFinite(foundMs)) {
    return false;
  }
  const delta = foundMs - lostMs;
  return delta >= -window.maxBeforeLossMs && delta <= window.maxAfterLossMs;
}

export function computeTimeProximity(
  lostOccurredAt: string,
  foundOccurredAt: string,
  window: TimeWindowConfig = DEFAULT_TIME_WINDOW,
): number {
  const lostMs = Date.parse(lostOccurredAt);
  const foundMs = Date.parse(foundOccurredAt);
  if (!Number.isFinite(lostMs) || !Number.isFinite(foundMs)) {
    return 0;
  }
  return Math.max(0, 1 - Math.abs(foundMs - lostMs) / window.decayHorizonMs);
}

export function roundScore(score: number): number {
  const clamped = Math.min(1, Math.max(0, score));
  return Math.round(clamped * 10_000) / 10_000;
}

export interface RulesRankOptions {
  version?: string;
  minScore?: number;
  timeWindow?: TimeWindowConfig;
  locationLabels?: Readonly<Record<string, string>>;
}

/**
 * Deterministic rules-only matching baseline aligned with `cf_run_rules_match` in SQL:
 * - Same category and plausible time window required.
 * - Description token overlap (> 0) is mandatory (measured strictly on description, NOT color)
 *   to block category+color inventory fishing.
 * - Score = 0.30 category + 0.30 description overlap + 0.15 color + 0.10 location + 0.15 time.
 */
export function rankByRules(
  lost: MatchInput,
  candidates: readonly EligibleItem[],
  options: RulesRankOptions = {},
): Extract<MatchingResult, { state: "matched" | "no_match" }> {
  const version = options.version ?? RULES_VERSION;
  const minScore = options.minScore ?? DEFAULT_THRESHOLDS.rulesMinScore;
  const timeWindow = options.timeWindow ?? DEFAULT_TIME_WINDOW;
  const locationLabels = options.locationLabels;

  const lostTokens = tokenizeDescription(lost.description);
  const lostColor = lost.color?.trim().toLowerCase() ?? null;

  interface ScoredRuleItem {
    item: EligibleItem;
    score: number;
    overlap: number;
    colorMatch: boolean;
    locationMatch: boolean;
    timeScore: number;
    otherColors: number;
  }

  const scored: ScoredRuleItem[] = [];

  for (const item of candidates) {
    const found = item.features;
    if (found.category !== lost.category) continue;
    if (!isWithinTimeWindow(lost.occurredAt, found.occurredAt, timeWindow)) continue;

    const foundTokenSet = new Set(tokenizeDescription(found.description));
    const sharedCount = lostTokens.filter((token) => foundTokenSet.has(token)).length;
    const overlap = lostTokens.length === 0 ? 0 : sharedCount / lostTokens.length;

    const foundColor = found.color?.trim().toLowerCase() ?? null;
    const colorMatch = lostColor !== null && foundColor !== null && lostColor === foundColor;
    const locationMatch = lost.locationId !== null && lost.locationId === found.locationId;

    // Anti-fishing & rules-v2 specificity gate:
    // Require meaningful content overlap (>= 20%) AND either >= 2 shared specific words
    // or >= 1 shared specific word corroborated by matching color or campus location.
    const passesSpecificity =
      sharedCount >= 2 || (sharedCount >= 1 && (colorMatch || locationMatch));
    if (overlap < 0.2 || !passesSpecificity) continue;
    // The same contradictions the AI path refuses. Most of the report's words must match to outweigh one color. Nothing outweighs two.
    if (brandsConflict(lost.description, found.description, lost.category)) continue;
    const otherColors = colorContradictions(lost, found);
    if (otherColors > 1 || (otherColors === 1 && overlap < 0.5)) continue;

    const timeScore = computeTimeProximity(lost.occurredAt, found.occurredAt, timeWindow);

    const rawScore =
      0.3 +
      0.3 * overlap +
      (colorMatch ? 0.15 : 0) +
      (locationMatch ? 0.1 : 0) +
      0.15 * timeScore;

    const score = roundScore(rawScore);
    if (score < minScore) continue;

    scored.push({ item, score, overlap, colorMatch, locationMatch, timeScore, otherColors });
  }

  scored.sort((a, b) => {
    if (a.otherColors !== b.otherColors) return a.otherColors - b.otherColors;
    if (b.score !== a.score) return b.score - a.score;
    return a.item.id.localeCompare(b.item.id);
  });

  const top = scored.slice(0, MAX_CANDIDATES).map((entry, idx) => {
    const reasons: string[] = ["Same category"];
    if (entry.overlap >= 0.5) {
      reasons.push("Description closely matches keywords");
    } else {
      reasons.push("Description partially matches keywords");
    }
    if (entry.colorMatch) reasons.push("Matching color");
    if (entry.locationMatch) reasons.push("Found at the reported campus location");
    if (entry.timeScore >= 0.7) reasons.push("Found within a few days of the reported loss");

    const locId = entry.item.features.locationId;
    const locationLabel = locId && locationLabels ? (locationLabels[locId] ?? null) : null;

    return Candidate.parse({
      id: entry.item.id,
      rank: idx + 1,
      score: entry.score,
      description: entry.item.features.description,
      category: entry.item.features.category,
      color: entry.item.features.color,
      locationLabel,
      reasons: reasons.slice(0, MAX_REASONS),
      method: "rules_only",
      version,
    });
  });

  if (top.length === 0) {
    return { state: "no_match", candidates: [], method: "rules_only", version };
  }
  return { state: "matched", candidates: top, method: "rules_only", version };
}
