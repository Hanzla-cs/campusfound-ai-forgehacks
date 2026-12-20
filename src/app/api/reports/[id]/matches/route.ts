import { z } from "zod";
import { Candidate, uuid } from "@/types/contracts";
import { ApiError, dbError, failure, institutionParam, jsonBody, scoped, success } from "@/lib/security/api";

type Ctx = { params: Promise<{ id: string }> };
const RunInput = z.object({ institutionId: uuid }).strict();

async function readCandidates(db: Awaited<ReturnType<typeof scoped>>["db"], institutionId: string, reportId: string) {
  const { data, error } = await db.rpc("cf_report_candidates", { p_institution_id: institutionId, p_report_id: reportId });
  if (error) dbError(error);
  const rows = (data ?? []) as Array<Record<string, unknown>>;
  return rows.map((r) =>
    Candidate.parse({
      id: r.id,
      rank: r.rank,
      score: Number(r.score),
      description: r.description,
      category: r.category,
      color: r.color ?? null,
      locationLabel: r.location_label ?? null,
      reasons: r.reasons,
      method: r.method,
      version: r.version,
    }),
  );
}

function reportId(raw: string) {
  if (!uuid.safeParse(raw).success) throw new ApiError(400, "INVALID_INPUT", "Invalid report");
  return raw;
}

// GET: stored candidates for a report (owner student or scoped staff).
export async function GET(req: Request, ctx: Ctx) {
  try {
    const id = reportId((await ctx.params).id);
    const institutionId = institutionParam(req);
    const { db } = await scoped(institutionId, ["student", "staff", "institution_admin"]);
    return success(await readCandidates(db, institutionId, id));
  } catch (e) {
    return failure(e);
  }
}

// POST: owner student (re)runs matching. Phase 1 uses the database rules engine only;
// the AI engine will plug in server-side and keep rules_only as a labeled fallback.
export async function POST(req: Request, ctx: Ctx) {
  try {
    const id = reportId((await ctx.params).id);
    const parsed = RunInput.safeParse(await jsonBody(req));
    if (!parsed.success) throw new ApiError(400, "INVALID_INPUT", "Invalid match request");
    const { institutionId } = parsed.data;
    const { db } = await scoped(institutionId, ["student"]);
    const { error } = await db.rpc("cf_run_rules_match", { p_institution_id: institutionId, p_report_id: id });
    if (error) dbError(error);
    const candidates = await readCandidates(db, institutionId, id);
    return success({
      state: candidates.length ? "matched" : "no_match",
      method: "rules_only",
      version: "rules-v1",
      candidates,
    });
  } catch (e) {
    return failure(e);
  }
}
