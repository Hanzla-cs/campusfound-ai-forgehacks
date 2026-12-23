import { CandidateList, MatchRunResult, RulesMatchRequest, uuid } from "@/types/contracts";
import { MAX_PHOTO_BYTES } from "@/lib/images";
import { cleanPhoto } from "@/lib/photo";
import { matchingEngine, photoMatchingReady } from "@/lib/matching/engine";
import { matchPhotos } from "@/lib/matching/photos";
import { PHOTO_NOT_COMPARED, REPORT_TOO_VAGUE, runAiMatch } from "@/lib/matching/run";
import { StudentSearchLimit } from "@/lib/matching/student-limit";
import { matchingPhotoStore, supabaseMatchingAdmin } from "@/lib/supabase/admin";
import { ApiError, boundedBody, dbError, failure, institutionParam, jsonBody, sameOrigin, scoped, success } from "@/lib/security/api";

const searches = new StudentSearchLimit();
type Ctx = { params: Promise<{ id: string }> };
// Missing RPC/schema cache is a deployment blocker, never a "no match".
function matchingDbError(error: {code?:string}): never {
  if (error.code === "PGRST202" || error.code === "42883")
    throw new ApiError(503, "NOT_CONFIGURED", "Rules matching is not deployed. Your report is still saved.");
  return dbError(error);
}

async function readCandidates(db: Awaited<ReturnType<typeof scoped>>["db"], institutionId: string, reportId: string) {
  const { data, error } = await db.rpc("cf_report_candidates", { p_institution_id: institutionId, p_report_id: reportId });
  if (error) matchingDbError(error);
  const rows = (data ?? []) as Array<Record<string, unknown>>;
  return CandidateList.parse(rows.map((r) => ({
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
    })));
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

// POST: owner student (re)runs matching. A connected AI engine goes first and the database rules
// matcher covers every case where it is absent, unavailable or returns something ineligible.
// The body is JSON, or the raw photo with the institution in the query. The photo is compared and
// dropped, never stored. If it cannot be compared the search fails, because rules cannot see it.
export async function POST(req: Request, ctx: Ctx) {
  try {
    const id = reportId((await ctx.params).id);
    const withPhoto = req.headers.get("content-type")?.toLowerCase().startsWith("image/") ?? false;
    if (withPhoto) sameOrigin(req);
    const parsed = RulesMatchRequest.safeParse(withPhoto ? { institutionId: institutionParam(req) } : await jsonBody(req));
    if (!parsed.success) throw new ApiError(400, "INVALID_INPUT", "Invalid match request");
    const { institutionId } = parsed.data;
    const { db, user } = await scoped(institutionId, ["student"]);
    if (withPhoto && !photoMatchingReady()) throw new ApiError(503, "NOT_CONFIGURED", "Photo matching is not available");
    const photo = withPhoto ? await cleanPhoto(await boundedBody(req, MAX_PHOTO_BYTES)) : null;
    if (withPhoto && !photo) throw new ApiError(400, "INVALID_INPUT", "Use a JPEG, PNG or WebP photo");
    const admin = supabaseMatchingAdmin();
    const photos = admin && photo ? matchPhotos(matchingPhotoStore(admin), institutionId, photo) : undefined;
    let engine = matchingEngine(photos?.resolve);
    // Past the limit, a search without a photo still runs on rules.
    if (engine && !searches.allow(user.id)) {
      if (photo) throw new ApiError(429, "RATE_LIMITED", "Too many photo searches. Try again later");
      engine = null;
    }
    const ai = engine && admin
      ? await runAiMatch(engine, (name, args) => admin.rpc(name, args), { institutionId, reportId: id, studentId: user.id }, photos)
      : null;
    if (ai === PHOTO_NOT_COMPARED)
      throw new ApiError(503, "PHOTO_NOT_COMPARED", "We couldn’t compare your photo, so we aren’t suggesting anything from it. Try again, or search without the photo.");
    if (ai === REPORT_TOO_VAGUE)
      throw new ApiError(422, "REPORT_TOO_VAGUE", "Your description is too general to compare photos with. Search without the photo, or start a new report that names a brand, a material or something else you can see.");
    if (ai) {
      const candidates = await readCandidates(db, institutionId, id);
      // The student may already have claimed everything it found.
      return success(MatchRunResult.parse({ ...ai, state: candidates.length ? "matched" : "no_match", candidates }));
    }
    const { error } = await db.rpc("cf_run_rules_match", { p_institution_id: institutionId, p_report_id: id });
    if (error) matchingDbError(error);
    const candidates = await readCandidates(db, institutionId, id);
    return success(MatchRunResult.parse({
      state: candidates.length ? "matched" : "no_match",
      method: "rules_only",
      version: "rules-v2",
      candidates,
    }));
  } catch (e) {
    return failure(e);
  }
}
