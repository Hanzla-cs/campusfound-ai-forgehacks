import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import type { MatchingEngine, MatchingRequest, MatchingResult } from "../src/features/matching/contract";
import { matchPhotos, type PhotoRow, type PhotoStore } from "../src/lib/matching/photos";
import { StudentSearchLimit } from "../src/lib/matching/student-limit";
import { PHOTO_NOT_COMPARED, runAiMatch, type MatchRpc } from "../src/lib/matching/run";

// Stub engine and stub database: these check the wiring, not the accuracy of any AI provider.
const scope = { institutionId: "11111111-1111-4111-8111-111111111111", reportId: "22222222-2222-4222-8222-222222222222", studentId: "33333333-3333-4333-8333-333333333333" };
const wallet = "44444444-4444-4444-8444-444444444444";
const row = { category: "wallets", description: "Black leather wallet with a brass snap", color: "black", location_id: null, occurred_at: "2026-12-20T16:00:00+00:00" };
const candidate = { id: wallet, rank: 1, score: 0.99, description: row.description, category: "wallets" as const, color: "black", locationLabel: null, reasons: ["Similar photo"], method: "multimodal" as const, version: "stub-1" };
const matched: MatchingResult = { state: "matched", method: "multimodal", version: "stub-1", candidates: [candidate] };

const jpeg = (text: string) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from(text)]);
const photoPath = `${scope.institutionId}/${wallet}/55555555-5555-4555-8555-555555555555.jpg`;
const stored = (rows: PhotoRow[] = [{ found_item_id: wallet, object_path: photoPath }], read: PhotoStore["read"] = async () => jpeg("desk")): PhotoStore => ({ list: async () => rows, read });
const photosFrom = (store: PhotoStore) => matchPhotos(store, scope.institutionId, jpeg("student"));

function setup(answer: MatchingResult | Error, options: { items?: unknown[]; storeError?: string; contextError?: string; photos?: PhotoStore } = {}) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const seen: MatchingRequest[] = [];
  const engine: MatchingEngine = { rank: async (request) => { seen.push(request); if (answer instanceof Error) throw answer; return answer; } };
  const rpc: MatchRpc = async (name, args) => {
    calls.push({ name, args });
    if (name === "cf_store_ai_matches") return { data: 1, error: options.storeError ? { code: options.storeError } : null };
    return { data: { report: { ...row, owner_id: "leak" }, items: options.items ?? [{ ...row, id: wallet, status: "available", private_evidence: "leak" }] },
      error: options.contextError ? { code: options.contextError } : null };
  };
  return { calls, seen, run: () => runAiMatch(engine, rpc, scope, options.photos && photosFrom(options.photos)) };
}

test("AI candidates are stored through the server RPC and labeled", async () => {
  const { calls, seen, run } = setup(matched);
  assert.deepEqual(await run(), { state: "matched", method: "multimodal", version: "stub-1" });
  assert.deepEqual(calls.map(({ name }) => name), ["cf_ai_match_context", "cf_store_ai_matches"]);
  assert.deepEqual(calls[1].args.p_candidates, [{ found_item_id: wallet, score: 0.99, reasons: ["Similar photo"] }]);
  assert.ok(!JSON.stringify(seen).includes("leak"), "only public features reach the engine");
  assert.ok(!JSON.stringify(seen).includes(scope.studentId));
});

test("contradictory photo and description stores no suggestion and nothing else happens", async () => {
  const fixture = JSON.parse(await readFile("tests/fixtures/multimodal-contradiction.json", "utf8"));
  const { calls, run } = setup({ state: fixture.expected.state, candidates: [], method: "multimodal", version: "stub-1" });
  assert.deepEqual(await run(), { state: "no_match", method: "multimodal", version: "stub-1" });
  assert.deepEqual(calls[1].args.p_candidates, fixture.expected.candidates);
  assert.equal(calls.length, 2);
});

test("every unusable AI outcome falls back to the rules matcher", async () => {
  const cases = [
    setup(new Error("provider down")),
    setup({ state: "unavailable", candidates: [], message: "down" }),
    setup({ state: "no_match", candidates: [], method: "rules_only", version: "rules-v1" }),
    setup(matched, { storeError: "22023" }),
    setup(matched, { contextError: "42501" }),
  ];
  for (const { run } of cases) assert.equal(await run(), null);
});

test("no eligible items means the provider is never called", async () => {
  const { seen, run } = setup(matched, { items: [] });
  assert.equal(await run(), null);
  assert.equal(seen.length, 0);
});

test("with a photo, no unusable outcome falls back to rules, which cannot see it", async () => {
  const photos = stored();
  const down: MatchingResult = { state: "unavailable", candidates: [], message: "down" };
  const cases: Record<string, ReturnType<typeof setup>> = {
    "engine throws": setup(new Error("provider down"), { photos }),
    "photos not compared": setup(down, { photos }),
    "engine used rules": setup({ state: "no_match", candidates: [], method: "rules_only", version: "rules-v1" }, { photos }),
    "result refused by the database": setup(matched, { photos, storeError: "22023" }),
    "context unavailable": setup(matched, { photos, contextError: "XX000" }),
    "vague report or nothing to compare": setup(matched, { photos, items: [] }),
    "photo list unavailable": setup(matched, { photos: { list: async () => { throw new Error("storage"); }, read: async () => jpeg("desk") } }),
  };
  for (const [name, { run }] of Object.entries(cases)) assert.equal(await run(), PHOTO_NOT_COMPARED, name);
});

test("with a photo but no desk photos, or a report that refuses matching, the rules matcher still answers", async () => {
  assert.equal(await setup(new Error("provider down"), { photos: stored([]) }).run(), null);
  for (const contextError of ["42501", "23505", "22023"]) assert.equal(await setup(matched, { photos: stored(), contextError }).run(), null);
});

test("photo references reach the engine, and never the stored result", async () => {
  const { calls, seen, run } = setup(matched, { photos: stored() });
  assert.deepEqual(await run(), { state: "matched", method: "multimodal", version: "stub-1" });
  assert.equal(seen[0].lost.imageRef, "student-photo");
  assert.equal(seen[0].candidates[0].features.imageRef, photoPath);
  assert.ok(!JSON.stringify(calls).includes(photoPath) && !JSON.stringify(calls).includes("student-photo"));
});

test("only photos this search looked up, in the item's own campus folder, can be read", async () => {
  const other = "66666666-6666-4666-8666-666666666666", read: string[] = [];
  const foreign = `${other}/${wallet}/x.jpg`, second = photoPath.replace("5555.jpg", "6666.jpg");
  const photos = photosFrom(stored([
    { found_item_id: wallet, object_path: photoPath }, { found_item_id: wallet, object_path: second },
    { found_item_id: scope.reportId, object_path: foreign }, { found_item_id: other, object_path: `${scope.institutionId}/${other}/y.jpg` },
  ], async (path) => { read.push(path); return jpeg("desk"); }));
  assert.equal(await photos.resolve(photoPath), null, "not looked up yet");
  // The first photo of each item counts. The foreign path stays a photo that cannot be compared, so its item is withheld.
  assert.deepEqual([...await photos.itemRefs([wallet, scope.reportId])], [[wallet, photoPath], [scope.reportId, foreign]]);
  for (const ref of [foreign, second, "../secret", `${scope.institutionId}/${other}/y.jpg`]) assert.equal(await photos.resolve(ref), null, ref);
  assert.deepEqual(read, []);
  assert.equal((await photos.resolve(photoPath))?.mimeType, "image/jpeg");
  assert.deepEqual(read, [photoPath]);
  assert.equal((await photos.resolve("student-photo"))?.base64, jpeg("student").toString("base64"));
});

test("a stored file that is not a photo is not sent to the provider", async () => {
  const photos = photosFrom(stored(undefined, async () => Buffer.from("<svg onload=alert(1)>")));
  await photos.itemRefs([wallet]);
  assert.equal(await photos.resolve(photoPath), null);
});

test("each student has their own limit on AI searches, and it frees up again", () => {
  let now = 0;
  const limit = new StudentSearchLimit(() => now);
  const allowed = (id: string, tries: number) => Array.from({ length: tries }, () => limit.allow(id)).filter(Boolean).length;
  assert.equal(allowed("ana", 5), 3);
  assert.equal(allowed("ben", 1), 1);
  for (let minute = 1; minute <= 5; minute++) { now = minute * 60_001; allowed("ana", 3); }
  assert.equal(allowed("ana", 1), 0, "ten in the hour are used");
  now += 3_600_001;
  assert.equal(allowed("ana", 1), 1);
});
