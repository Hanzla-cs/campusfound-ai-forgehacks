import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import sharp from "sharp";
import type { MatchingEngine, MatchingRequest, MatchingResult } from "../src/features/matching/contract";
import { matchPhotos, type PhotoRow, type PhotoStore } from "../src/lib/matching/photos";
import { cleanPhoto } from "../src/lib/photo";
import { StudentSearchLimit } from "../src/lib/matching/student-limit";
import { MAX_COMPARED, PHOTO_NOT_COMPARED, REPORT_TOO_VAGUE, runAiMatch, type MatchRpc } from "../src/lib/matching/run";

// Stub engine and stub database: these check the wiring, not the accuracy of any AI provider.
const scope = { institutionId: "11111111-1111-4111-8111-111111111111", reportId: "22222222-2222-4222-8222-222222222222", studentId: "33333333-3333-4333-8333-333333333333" };
const wallet = "44444444-4444-4444-8444-444444444444";
const row = { category: "wallets", description: "Black leather wallet with a brass snap", color: "black", location_id: null, occurred_at: "2026-12-20T16:00:00+00:00" };
const candidate = { id: wallet, rank: 1, score: 0.99, description: row.description, category: "wallets" as const, color: "black", locationLabel: null, reasons: ["Similar photo"], method: "multimodal" as const, version: "stub-1" };
const matched: MatchingResult = { state: "matched", method: "multimodal", version: "stub-1", candidates: [candidate] };

const picture = (background: string) => sharp({ create: { width: 64, height: 48, channels: 3, background } });
const desk = await picture("#c9ccd4").jpeg().toBuffer(), student = await picture("#5b3318").jpeg().toBuffer(), damaged = desk.subarray(0, desk.length - 200);
const photoPath = `${scope.institutionId}/${wallet}/55555555-5555-4555-8555-555555555555.jpg`;
const stored = (rows: PhotoRow[] = [{ found_item_id: wallet, object_path: photoPath }], read: PhotoStore["read"] = async () => desk): PhotoStore => ({ list: async () => rows, read });
const photosFrom = (store: PhotoStore) => matchPhotos(store, scope.institutionId, student);

function setup(answer: MatchingResult | Error, options: { description?: string; items?: unknown[]; storeError?: string; contextError?: string; photos?: PhotoStore } = {}) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const seen: MatchingRequest[] = [];
  const engine: MatchingEngine = { rank: async (request) => { seen.push(request); if (answer instanceof Error) throw answer; return answer; } };
  const rpc: MatchRpc = async (name, args) => {
    calls.push({ name, args });
    if (name === "cf_store_ai_matches") return { data: 1, error: options.storeError ? { code: options.storeError } : null };
    return { data: { report: { ...row, description: options.description ?? row.description, owner_id: "leak" }, items: options.items ?? [{ ...row, id: wallet, status: "available", private_evidence: "leak" }] },
      error: options.contextError ? { code: options.contextError } : null };
  };
  return { calls, seen, run: () => runAiMatch(engine, rpc, scope, options.photos && photosFrom(options.photos)) };
}

test("AI candidates are stored through the server RPC and labeled", async () => {
  const { calls, seen, run } = setup(matched);
  assert.deepEqual(await run(), { state: "matched", method: "multimodal", version: "stub-1" });
  assert.deepEqual(calls.map(({ name }) => name), ["cf_ai_match_context", "cf_store_ai_matches"]);
  assert.equal(calls[0].args.p_limit, 192);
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

test("a full search is compared in one go, and more than was asked for is not trusted", async () => {
  const items = (count: number) => Array.from({ length: count }, (_, n) => ({ ...row, id: wallet.slice(0, -3) + String(n).padStart(3, "0") }));
  const full = setup(matched, { items: items(MAX_COMPARED) });
  assert.ok(await full.run());
  assert.equal(full.seen[0].candidates.length, 192);
  assert.equal(await setup(matched, { items: items(MAX_COMPARED + 1) }).run(), null);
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
    "photo list unavailable": setup(matched, { photos: { list: async () => { throw new Error("storage"); }, read: async () => desk } }),
  };
  for (const [name, { run }] of Object.entries(cases)) assert.equal(await run(), PHOTO_NOT_COMPARED, name);
});

test("with a photo but no desk photos, or a report that refuses matching, the rules matcher still answers", async () => {
  assert.equal(await setup(new Error("provider down"), { photos: stored([]) }).run(), null);
  for (const contextError of ["42501", "23505", "22023"]) assert.equal(await setup(matched, { photos: stored(), contextError }).run(), null);
});

test("a photo with a vague report asks for more words, and with nothing at the desk is an honest no match", async () => {
  const vague = setup(matched, { photos: stored(), items: [], description: "My black wallet" });
  assert.equal(await vague.run(), REPORT_TOO_VAGUE);
  assert.equal(await setup(matched, { items: [], description: "My black wallet" }).run(), null, "without a photo the rules answer");
  assert.equal(await setup(matched, { photos: stored(), items: [] }).run(), null);
  assert.equal(vague.seen.length, 0);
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
  ], async (path) => { read.push(path); return desk; }));
  assert.equal(await photos.resolve(photoPath), null, "not looked up yet");
  // The first photo of each item counts. The foreign path stays a photo that cannot be compared, so its item is withheld.
  assert.deepEqual([...await photos.itemRefs([wallet, scope.reportId])], [[wallet, photoPath], [scope.reportId, foreign]]);
  for (const ref of [foreign, second, "../secret", `${scope.institutionId}/${other}/y.jpg`]) assert.equal(await photos.resolve(ref), null, ref);
  assert.deepEqual(read, []);
  assert.equal((await photos.resolve(photoPath))?.mimeType, "image/jpeg");
  assert.deepEqual(read, [photoPath]);
  assert.equal((await photos.resolve("student-photo"))?.base64, (await cleanPhoto(student))!.toString("base64"));
});

test("a stored file that is not a photo is not sent to the provider", async () => {
  const photos = photosFrom(stored(undefined, async () => Buffer.from("<svg onload=alert(1)>")));
  await photos.itemRefs([wallet]);
  assert.equal(await photos.resolve(photoPath), null);
});

test("a damaged desk photo gives way to the item's next one", async () => {
  const next = photoPath.replace("5555.jpg", "6666.jpg"), rows = [photoPath, next].map((object_path) => ({ found_item_id: wallet, object_path }));
  const photos = photosFrom(stored(rows, async (path) => path === next ? desk : damaged));
  assert.deepEqual([...await photos.itemRefs([wallet])], [[wallet, photoPath]]);
  assert.equal((await photos.resolve(photoPath))?.base64, (await cleanPhoto(desk))!.toString("base64"));
  const none = photosFrom(stored(rows, async () => damaged));
  await none.itemRefs([wallet]);
  assert.equal(await none.resolve(photoPath), null);
});

test("photos are decoded in full, made smaller and lose their hidden data", async () => {
  assert.equal(await cleanPhoto(damaged), null);
  assert.equal(await cleanPhoto(Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3])), null);
  const withPlace = await sharp({ create: { width: 3000, height: 1000, channels: 3, background: "red" } })
    .withExif({ IFD0: { Copyright: "hidden-owner" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "33/1 25/1 0/1" } }).jpeg().toBuffer();
  assert.ok(withPlace.includes("hidden-owner"));
  const clean = (await cleanPhoto(withPlace))!, info = await sharp(clean).metadata();
  assert.deepEqual([info.format, info.width, info.height, info.exif], ["jpeg", 1600, 533, undefined]);
  assert.ok(!clean.includes("hidden-owner"));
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
