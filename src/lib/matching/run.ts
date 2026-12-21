import { z } from "zod";
import type { MatchingEngine } from "../../features/matching/contract";
import { MatchInput, uuid } from "../../types/contracts";

export type MatchRpc = (name: "cf_ai_match_context" | "cf_store_ai_matches", args: Record<string, unknown>) =>
  PromiseLike<{ data: unknown; error: { code?: string } | null }>;
export interface MatchScope { institutionId: string; reportId: string; studentId: string }

const Row = z.object({
  category: z.string(), description: z.string(), color: z.string().nullable(),
  location_id: z.string().nullable(), occurred_at: z.string(),
});
const Context = z.object({ report: Row, items: z.array(Row.extend({ id: uuid })).max(50) });
const features = (row: z.infer<typeof Row>) => MatchInput.parse({
  category: row.category, description: row.description, color: row.color,
  locationId: row.location_id, occurredAt: row.occurred_at, imageRef: null,
});

/**
 * Asks the AI engine for suggestions and stores them through the server-only RPC.
 * Returns null whenever the AI result is missing or untrustworthy, and the caller runs the rules
 * matcher instead. Nothing here can create a claim, approve one, or change an item.
 */
export async function runAiMatch(engine: MatchingEngine, rpc: MatchRpc, scope: MatchScope) {
  const target = { p_institution_id: scope.institutionId, p_report_id: scope.reportId, p_student_id: scope.studentId };
  try {
    const context = await rpc("cf_ai_match_context", target);
    if (context.error) return null;
    const { report, items } = Context.parse(context.data);
    if (!items.length) return null;
    const result = await engine.rank({
      lost: features(report),
      candidates: items.map((item) => ({ id: item.id, features: features(item) })),
    });
    if (result.state === "unavailable" || result.method === "rules_only") return null;
    const stored = await rpc("cf_store_ai_matches", {
      ...target,
      p_method: result.method,
      p_version: result.version,
      p_candidates: result.candidates.map(({ id, score, reasons }) => ({ found_item_id: id, score, reasons })),
    });
    if (stored.error) return null;
    return { state: result.state, method: result.method, version: result.version };
  } catch {
    // Provider errors can quote inputs, so they are neither logged nor returned.
    return null;
  }
}
