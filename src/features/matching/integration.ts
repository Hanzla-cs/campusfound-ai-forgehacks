import { MatchInput, uuid, type InventorySummary, type ReportSummary } from "../../types/contracts";
import type { EligibleItem, MatchingRequest, MatchingResult } from "./contract";

/**
 * Minimal safe projection accepted from `lost_reports` or `found_items` rows.
 * Intentionally excludes owner/staff IDs, restricted evidence, custody notes, and secrets.
 */
export type SafeReportRow = Pick<
  ReportSummary,
  "category" | "description" | "color" | "location_id" | "occurred_at"
>;

export type SafeInventoryRow = Pick<
  InventorySummary,
  "id" | "category" | "description" | "color" | "location_id" | "occurred_at" | "status"
>;

/**
 * Converts a database `lost_reports` row into a strict `MatchInput`, stripping any
 * extra fields (such as `owner_id`, `institution_id`, or `status`) before validation.
 */
export function reportRowToMatchInput(
  row: SafeReportRow,
  imageRef: string | null = null,
): MatchInput {
  return MatchInput.parse({
    category: row.category,
    description: row.description,
    color: row.color ?? null,
    locationId: row.location_id ?? null,
    occurredAt: row.occurred_at,
    imageRef,
  });
}

/**
 * Converts database `found_items` rows into safe `EligibleItem[]` records:
 * - Only keeps items with `status === "available"`.
 * - Explicitly projects only safe matching attributes (never evidence, custody notes, or staff IDs).
 */
export function inventoryRowsToEligibleItems(
  rows: readonly SafeInventoryRow[],
  imageRefsByItemId?: Readonly<Record<string, string | null | undefined>>,
): EligibleItem[] {
  const items: EligibleItem[] = [];
  for (const row of rows) {
    if (row.status !== "available") continue;
    if (!uuid.safeParse(row.id).success) continue;

    const parsed = MatchInput.safeParse({
      category: row.category,
      description: row.description,
      color: row.color ?? null,
      locationId: row.location_id ?? null,
      occurredAt: row.occurred_at,
      imageRef: imageRefsByItemId?.[row.id] ?? null,
    });
    if (!parsed.success) continue;

    items.push({ id: row.id, features: parsed.data });
  }
  return items;
}

/**
 * Builds a strict, privacy-safe `MatchingRequest` directly from DB report and inventory rows.
 */
export function buildMatchingRequestFromRows(params: {
  report: SafeReportRow;
  inventory: readonly SafeInventoryRow[];
  reportImageRef?: string | null;
  inventoryImageRefs?: Readonly<Record<string, string | null | undefined>>;
}): MatchingRequest {
  return {
    lost: reportRowToMatchInput(params.report, params.reportImageRef ?? null),
    candidates: inventoryRowsToEligibleItems(params.inventory, params.inventoryImageRefs),
  };
}

export interface PersistedCandidateRow {
  found_item_id: string;
  rank: number;
  score: number;
  method: "semantic" | "multimodal" | "rules_only";
  version: string;
  reasons: string[];
}

/**
 * Maps a `MatchingResult` into the exact safe column payload expected by the core server
 * when persisting into `public.match_candidates` (no direct DB writes happen here).
 */
export function toMatchCandidatePersistenceRows(
  result: MatchingResult,
): PersistedCandidateRow[] {
  if (result.state !== "matched") return [];
  return result.candidates.map((candidate) => ({
    found_item_id: candidate.id,
    rank: candidate.rank,
    score: candidate.score,
    method: candidate.method,
    version: candidate.version,
    reasons: [...candidate.reasons],
  }));
}
