import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { MatchInput } from "../src/types/contracts";
import {
  CampusFoundMatchingEngine,
  CohereEmbedV4Provider,
  OpenAIEmbeddingProvider,
  ProviderError,
  ProviderRateLimiter,
  RateLimitedEmbeddingProvider,
  VectorCache,
  buildProviderChain,
  type EligibleItem,
  type EmbeddingProvider,
  type FetchLike,
  type ImageResolver,
} from "../src/features/matching";
import { evaluateEngine } from "../src/features/matching/eval/metrics";
import { PhotoManifest, photoCases } from "../src/features/matching/eval/photos";

// Stub providers: these check safety behavior, not the accuracy of any AI provider.
const WALLET = "c0000000-0000-4000-8000-000000000001";
const NO_PHOTO = "c0000000-0000-4000-8000-000000000002";
const lost: MatchInput = {
  category: "wallets",
  description: "Black leather wallet with a brass snap and three card slots",
  color: "black",
  locationId: null,
  occurredAt: "2026-12-20T12:00:00Z",
  imageRef: "lost.jpg",
};
const item = (id: string, imageRef: string | null): EligibleItem => ({
  id,
  features: { ...lost, occurredAt: "2026-12-20T14:00:00Z", imageRef },
});

function provider(patch: Partial<EmbeddingProvider> = {}): EmbeddingProvider {
  return {
    name: "cohere", model: "embed-v4.0", dimension: 2, supportsImages: true, version: "stub-d2",
    embedTexts: async (texts) => texts.map(() => [1, 0]),
    embedImages: async (images) => images.map(() => [1, 0]),
    ...patch,
  };
}
const resolves: ImageResolver = async (ref) => ({ mimeType: "image/jpeg", base64: Buffer.from(ref).toString("base64") });

describe("a photo comparison that cannot finish never becomes a text-only match", () => {
  const down = async () => { throw new ProviderError("cohere", "TIMEOUT", "timed out"); };
  const cases: Array<[string, EmbeddingProvider[], ImageResolver | undefined]> = [
    ["the student's photo fails to load", [provider()], async (ref) => (ref === "lost.jpg" ? null : resolves(ref))],
    ["the item's photo fails to load", [provider()], async (ref) => { if (ref !== "lost.jpg") throw new Error("storage"); return resolves(ref); }],
    ["the provider fails to process the photos", [provider({ embedImages: down })], resolves],
    ["no photo loader is configured", [provider()], undefined],
    ["the fallback provider cannot read photos", [provider({ embedTexts: down }), provider({ name: "openai", supportsImages: false, embedImages: undefined })], resolves],
    ["every provider is down", [provider({ embedTexts: down })], resolves],
  ];
  for (const [name, providers, imageResolver] of cases) {
    for (const allowRulesFallback of [true, false]) {
      test(`${name} (rules fallback ${allowRulesFallback ? "on" : "off"})`, async () => {
        const engine = new CampusFoundMatchingEngine({ providers, imageResolver, allowRulesFallback });
        const { result } = await engine.rankWithDiagnostics({ lost, candidates: [item(WALLET, "found.jpg")] });
        assert.equal(result.state, "unavailable");
        assert.deepEqual(result.candidates, []);
      });
    }
  }

  test("only the unchecked item is withheld, and the reason is recorded", async () => {
    const engine = new CampusFoundMatchingEngine({ providers: [provider({ embedImages: down })], imageResolver: resolves, allowRulesFallback: false });
    const diag = await engine.rankWithDiagnostics({ lost, candidates: [item(WALLET, "found.jpg"), item(NO_PHOTO, null)] });
    assert.deepEqual(diag.result.candidates.map((c) => c.id), [NO_PHOTO]);
    assert.equal(diag.photoCheckIncompleteCount, 1);
    assert.equal(diag.photoErrorCode, "TIMEOUT");
  });
});

test("an item whose words are too far off is refused without sending its photo", async () => {
  const engine = new CampusFoundMatchingEngine({
    providers: [provider({ embedTexts: async (texts, type) => texts.map(() => (type === "search_query" ? [1, 0] : [0, 1])), embedImages: async () => assert.fail("photo sent") })],
    imageResolver: resolves, allowRulesFallback: false,
  });
  const diag = await engine.rankWithDiagnostics({ lost, candidates: [item(WALLET, "found.jpg")] });
  assert.equal(diag.result.state, "no_match");
  assert.equal(diag.photoCheckIncompleteCount, 0);
});

test("one search compares at most four desk photos and withholds the rest", async () => {
  let sent = 0;
  const engine = new CampusFoundMatchingEngine({
    providers: [provider({ embedImages: async (images) => { sent += images.length; return images.map((_, n) => (n ? [0, 1] : [1, 0])); } })],
    imageResolver: resolves, allowRulesFallback: false,
  });
  const candidates = Array.from({ length: 6 }, (_, n) => item(`a0000000-0000-4000-8000-00000000001${n}`, `found-${n}.jpg`));
  const diag = await engine.rankWithDiagnostics({ lost, candidates });
  assert.equal(sent, 5);
  assert.equal(diag.photoCheckIncompleteCount, 2);
  assert.equal(diag.result.state, "unavailable", "four mismatches do not prove there is no match");
});

describe("result labels say what was actually compared", () => {
  test("each candidate carries its own method and a mixed list is not called multimodal", async () => {
    const engine = new CampusFoundMatchingEngine({ providers: [provider()], imageResolver: resolves, allowRulesFallback: false });
    const mixed = await engine.rank({ lost, candidates: [item(WALLET, "found.jpg"), item(NO_PHOTO, null)] });
    assert.ok(mixed.state === "matched");
    assert.deepEqual(Object.fromEntries(mixed.candidates.map((c) => [c.id, c.method])), { [WALLET]: "multimodal", [NO_PHOTO]: "semantic" });
    assert.equal(mixed.method, "semantic");
    const photos = await engine.rank({ lost, candidates: [item(WALLET, "found.jpg")] });
    assert.ok(photos.state === "matched");
    assert.equal(photos.method, "multimodal");
  });

  test("a vague or category-only report never reaches a provider and is not labeled as AI", async () => {
    let calls = 0;
    const engine = new CampusFoundMatchingEngine({
      providers: [provider({ embedTexts: async (texts) => { calls += 1; return texts.map(() => [1, 0]); } })],
      allowRulesFallback: false,
    });
    for (const description of ["wallet", "black wallet", "lost my wallet", "leather wallet"]) {
      const result = await engine.rank({ lost: { ...lost, description, imageRef: null }, candidates: [item(WALLET, null)] });
      assert.equal(result.state, "no_match", description);
      assert.ok(result.state === "no_match" && result.method === "rules_only");
    }
    assert.equal(calls, 0);
  });

  test("rules can still match one specific word backed by the right color", async () => {
    const engine = new CampusFoundMatchingEngine({ providers: [provider({ embedTexts: async () => assert.fail("provider called") })] });
    const result = await engine.rank({ lost: { ...lost, description: "leather wallet", imageRef: null }, candidates: [item(WALLET, null)] });
    assert.ok(result.state === "matched");
    assert.equal(result.method, "rules_only");
  });
});

describe("provider budgets and responses", () => {
  const ok: FetchLike = async (url, init) => {
    const body = JSON.parse(String(init?.body));
    const vector = new Array(512).fill(0.1);
    return Response.json(String(url).includes("cohere")
      ? { embeddings: { float: (body.texts ?? body.images).map(() => vector) } }
      : { data: body.input.map((_: string, index: number) => ({ index, embedding: vector })) });
  };

  test("using up Cohere's budget leaves OpenAI's untouched", async () => {
    const one = () => new ProviderRateLimiter({ windows: [{ maxCalls: 1, windowMs: 60_000 }] });
    const [cohere, openai] = buildProviderChain({
      cohereApiKey: "test", openaiApiKey: "test", cache: new VectorCache(8), fetchImpl: ok,
      rateLimiters: { cohere: one(), openai: one() },
    });
    await cohere.embedTexts(["first"], "search_query");
    await assert.rejects(cohere.embedTexts(["second"], "search_query"), { code: "RATE_LIMIT" });
    assert.equal((await openai.embedTexts(["second"], "search_query")).length, 1);
  });

  test("default budgets are separate per provider", () => {
    const [cohere, openai] = buildProviderChain({ cohereApiKey: "test", openaiApiKey: "test" });
    assert.deepEqual([cohere.name, openai.name], ["cohere", "openai"]);
    assert.deepEqual(buildProviderChain({}), []);
  });

  test("the budget counts real HTTP requests, not batches", async () => {
    let requests = 0;
    const limiter = new ProviderRateLimiter();
    const limited = new RateLimitedEmbeddingProvider(
      new CohereEmbedV4Provider({ apiKey: "test", fetchImpl: (url, init) => { requests += 1; return ok(url, init); } }), limiter);
    await limited.embedTexts(Array.from({ length: 100 }, (_, i) => `item ${i}`), "search_document");
    await limited.embedImages(Array.from({ length: 7 }, () => ({ mimeType: "image/jpeg" as const, base64: "AQID" })));
    assert.equal(requests, 5);
    assert.equal(limiter.recentCalls(), requests);
  });

  test("a response body that stalls is reported as a timeout", async () => {
    const stalled: FetchLike = async (_url, init) => new Response(new ReadableStream({
      start(controller) { init?.signal?.addEventListener("abort", () => controller.error(new DOMException("Aborted", "AbortError"))); },
    }));
    const cohere = new CohereEmbedV4Provider({ apiKey: "test", timeoutMs: 20, fetchImpl: stalled });
    await assert.rejects(cohere.embedTexts(["text"], "search_query"), { code: "TIMEOUT" });
  });

  test("OpenAI vectors with missing or repeated positions are refused", async () => {
    for (const indexes of [[0, 0], [undefined, 1], [1, 2]]) {
      const openai = new OpenAIEmbeddingProvider({
        apiKey: "test", dimension: 2,
        fetchImpl: async () => Response.json({ data: indexes.map((index) => ({ index, embedding: [1, 0] })) }),
      });
      await assert.rejects(openai.embedTexts(["a", "b"], "search_document"), { code: "INVALID_RESPONSE" });
    }
  });
});

test("the photo evaluation pairs each description with its own photo and with an unrelated one", () => {
  const entry = (n: number) => ({
    id: `c0000000-0000-4000-8000-00000000000${n}`, category: "wallets", color: null,
    foundDescription: `found ${n}`, lostDescription: `lost ${n}`, foundPhoto: `found-${n}.jpg`, lostPhoto: `lost-${n}.jpg`,
  });
  const { inventory, cases } = photoCases(PhotoManifest.parse({ preparedBy: "test", items: [entry(1), entry(2)] }));
  assert.equal(inventory.length, 2);
  assert.deepEqual(cases.map((c) => [c.lost.description, c.lost.imageRef, c.expectedItemId]), [
    ["lost 1", "lost-1.jpg", entry(1).id], ["lost 1", "lost-2.jpg", null],
    ["lost 2", "lost-2.jpg", entry(2).id], ["lost 2", "lost-1.jpg", null],
  ]);
});

test("the benchmark never counts an outage as a correct rejection", async () => {
  const summary = await evaluateEngine({
    label: "outage", split: "dev", inventory: [],
    engine: { rank: async () => ({ state: "unavailable", candidates: [], message: "down" }) },
    cases: [{ id: "n", split: "dev", kind: "anti_fishing", title: "n", lost, expectedItemId: null }],
  });
  assert.equal(summary.unavailableCount, 1);
  assert.equal(summary.answeredNegativeCases, 0);
  assert.equal(summary.byKind.anti_fishing?.passed, 0);
  assert.equal(summary.antiFishingBlocked, 0);
});
