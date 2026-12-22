import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Candidate, type MatchInput } from "../src/types/contracts";
import {
  CachedEmbeddingProvider,
  CampusFoundMatchingEngine,
  CohereEmbedV4Provider,
  OpenAIEmbeddingProvider,
  ProviderError,
  RULES_FALLBACK_VERSION,
  RULES_VERSION,
  VectorCache,
  computeColorSimilarity,
  cosineSimilarity,
  filterEligibleItems,
  rankByRules,
  rankScoredCandidates,
  validateResolvedImage,
  type EligibleItem,
  type EmbeddingProvider,
  type FetchLike,
  type ResolvedImage,
} from "../src/features/matching";
import {
  EVAL_LOCATION_LABELS,
  EVAL_LOCATIONS,
  HELD_OUT_CASES,
  HELD_OUT_INVENTORY,
} from "../src/features/matching/eval/fixtures";
import { evaluateEngine } from "../src/features/matching/eval/metrics";

const LOC_LIB = EVAL_LOCATIONS.mainLibrary;
const LOC_ENG = EVAL_LOCATIONS.engineering;

const BASE_LOST: MatchInput = {
  category: "electronics",
  description: "Over-ear wireless headphones in soft zip pouch",
  color: "silver",
  locationId: LOC_LIB,
  occurredAt: "2026-12-18T12:00:00Z",
  imageRef: null,
};

function makeItem(id: string, patch: Partial<MatchInput>): EligibleItem {
  return {
    id,
    features: {
      category: "electronics",
      description: "Over-ear wireless headphones in a soft case",
      color: "silver",
      locationId: LOC_LIB,
      occurredAt: "2026-12-18T15:00:00Z",
      imageRef: null,
      ...patch,
    },
  };
}

/** Deterministic stub provider keyed by text/image substrings for repeatable unit tests. */
class StubEmbeddingProvider implements EmbeddingProvider {
  readonly name: string;
  readonly model: string;
  readonly dimension = 4;
  readonly supportsImages: boolean;
  readonly version: string;
  textCalls = 0;
  imageCalls = 0;

  constructor(
    private readonly config: {
      name?: string;
      model?: string;
      supportsImages?: boolean;
      textMap: Record<string, number[]>;
      imageMap?: Record<string, number[]>;
      failText?: ProviderError;
      failImages?: ProviderError;
    },
  ) {
    this.name = config.name ?? "stub";
    this.model = config.model ?? "stub-v1";
    this.supportsImages = config.supportsImages ?? Boolean(config.imageMap);
    this.version = `${this.name}-${this.model}-d4`;
  }

  async embedTexts(texts: readonly string[]): Promise<number[][]> {
    this.textCalls += 1;
    if (this.config.failText) throw this.config.failText;
    return texts.map((text) => {
      for (const [needle, vec] of Object.entries(this.config.textMap)) {
        if (text.toLowerCase().includes(needle.toLowerCase())) {
          return [...vec];
        }
      }
      return [0, 0, 0, 1];
    });
  }

  async embedImages(images: readonly ResolvedImage[]): Promise<number[][]> {
    this.imageCalls += 1;
    if (this.config.failImages) throw this.config.failImages;
    return images.map((img) => {
      const vec = this.config.imageMap?.[img.base64];
      return vec ? [...vec] : [0, 0, 0, 1];
    });
  }
}

describe("matching contracts, pre-filters, and pure scoring", () => {
  test("rejects hidden evidence or identity fields in lost input", async () => {
    const engine = new CampusFoundMatchingEngine({ providers: [] });
    const badLost = {
      ...BASE_LOST,
      privateEvidence: "Scratched initials J.R.",
      userId: "student-123",
    } as unknown as MatchInput;

    await assert.rejects(() => engine.rank({ lost: badLost, candidates: [] }));
  });

  test("filters out mismatched category, invalid UUID, malformed features, and out-of-window timestamps", () => {
    const candidates: EligibleItem[] = [
      makeItem("a0000000-0000-4000-8000-000000000001", {}),
      makeItem("a0000000-0000-4000-8000-000000000002", { category: "bags" }),
      makeItem("not-a-uuid", {}),
      // Found 2 days BEFORE loss (outside 1-day tolerance)
      makeItem("a0000000-0000-4000-8000-000000000003", { occurredAt: "2026-12-16T10:00:00Z" }),
      // Found 65 days AFTER loss (outside 60-day window)
      makeItem("a0000000-0000-4000-8000-000000000004", { occurredAt: "2027-02-22T12:00:00Z" }),
      // Duplicate ID should be deduplicated
      makeItem("a0000000-0000-4000-8000-000000000001", {}),
    ];

    const eligible = filterEligibleItems(BASE_LOST, candidates);
    assert.equal(eligible.length, 1);
    assert.equal(eligible[0].id, "a0000000-0000-4000-8000-000000000001");
  });

  test("renormalizes weights when photo, color, and location are unknown without excluding item", () => {
    const lostNoContext: MatchInput = {
      ...BASE_LOST,
      color: null,
      locationId: null,
      imageRef: null,
    };
    const item = makeItem("a0000000-0000-4000-8000-000000000010", {
      color: null,
      locationId: null,
      occurredAt: "2026-12-18T12:00:00Z", // exact same time -> time=1.0
    });

    const { candidates, breakdowns } = rankScoredCandidates(
      lostNoContext,
      [{ item, semanticSimilarity: 0.8, visualSimilarity: null }],
      { method: "semantic", version: "test-v1" },
    );

    assert.equal(candidates.length, 1);
    // Active weights: semantic 0.30, time 0.10 -> normalized 0.75 and 0.25 -> 0.75*0.8 + 0.25*1.0 = 0.85
    assert.equal(breakdowns[0].effectiveWeights.semantic, 0.75);
    assert.equal(breakdowns[0].effectiveWeights.time, 0.25);
    assert.equal(breakdowns[0].effectiveWeights.visual, undefined);
    assert.equal(breakdowns[0].effectiveWeights.location, undefined);
    assert.equal(breakdowns[0].effectiveWeights.color, undefined);
    assert.equal(candidates[0].score, 0.85);
  });

  test("enforces anti-match-fishing content floor even when color, location, and time are perfect", () => {
    const item = makeItem("a0000000-0000-4000-8000-000000000011", {
      description: "Graphing calculator",
      color: "silver",
      locationId: LOC_LIB,
      occurredAt: BASE_LOST.occurredAt,
    });

    const { candidates, breakdowns } = rankScoredCandidates(
      BASE_LOST,
      [{ item, semanticSimilarity: 0.12, visualSimilarity: null }],
      { method: "semantic", version: "test-v1" },
    );

    assert.equal(breakdowns[0].passedContentGate, false);
    assert.equal(candidates.length, 0);
  });

  test("caps ranked output at top 3 with deterministic tie-breaking and valid Candidate schemas", () => {
    const items = [
      makeItem("a0000000-0000-4000-8000-000000000004", {}),
      makeItem("a0000000-0000-4000-8000-000000000002", {}),
      makeItem("a0000000-0000-4000-8000-000000000001", {}),
      makeItem("a0000000-0000-4000-8000-000000000003", {}),
    ];

    const { candidates } = rankScoredCandidates(
      BASE_LOST,
      items.map((item) => ({ item, semanticSimilarity: 0.82, visualSimilarity: null })),
      { method: "semantic", version: "test-v1", locationLabels: EVAL_LOCATION_LABELS },
    );

    assert.equal(candidates.length, 3);
    assert.deepEqual(
      candidates.map((c) => c.id),
      [
        "a0000000-0000-4000-8000-000000000001",
        "a0000000-0000-4000-8000-000000000002",
        "a0000000-0000-4000-8000-000000000003",
      ],
    );
    assert.deepEqual(
      candidates.map((c) => c.rank),
      [1, 2, 3],
    );
    for (const c of candidates) {
      assert.equal(Candidate.safeParse(c).success, true);
      assert.equal(c.locationLabel, "Main Library");
    }
  });

  test("color and cosine helpers handle aliases, nulls, and zero vectors safely", () => {
    assert.equal(computeColorSimilarity("grey", "gray"), 1);
    assert.equal(computeColorSimilarity("navy", "blue"), 0.7);
    assert.equal(computeColorSimilarity("red", "green"), 0);
    assert.equal(computeColorSimilarity(null, "black"), null);
    assert.equal(cosineSimilarity([1, 0], [1, 0]), 1);
    assert.equal(cosineSimilarity([1, 0], [-1, 0]), 0);
    assert.equal(cosineSimilarity([0, 0], [1, 0]), 0);
    assert.equal(cosineSimilarity([1, 0], [1, 0, 0]), 0);
  });
});

describe("rules_only baseline", () => {
  test("blocks category+color match fishing when description has zero keyword overlap", () => {
    const lostFishing: MatchInput = {
      category: "electronics",
      description: "silver zzz qqq",
      color: "silver",
      locationId: LOC_LIB,
      occurredAt: "2026-12-18T15:00:00Z",
      imageRef: null,
    };
    const res = rankByRules(lostFishing, [
      makeItem("a0000000-0000-4000-8000-000000000001", {
        description: "Over-ear wireless headphones in a soft case",
        color: "silver",
      }),
    ]);
    assert.equal(res.state, "no_match");
    assert.equal(res.method, "rules_only");
    assert.equal(res.version, RULES_VERSION);
  });

  test("matches overlapping descriptions and labels method honestly", () => {
    const res = rankByRules(
      BASE_LOST,
      [
        makeItem("a0000000-0000-4000-8000-000000000001", {
          description: "Over-ear wireless headphones in a soft case",
        }),
        makeItem("a0000000-0000-4000-8000-000000000002", {
          description: "Graphing calculator",
          color: "black",
          locationId: LOC_ENG,
        }),
      ],
      { locationLabels: EVAL_LOCATION_LABELS },
    );

    assert.equal(res.state, "matched");
    assert.equal(res.method, "rules_only");
    assert.equal(res.candidates.length, 1);
    assert.equal(res.candidates[0].id, "a0000000-0000-4000-8000-000000000001");
    assert.equal(res.candidates[0].locationLabel, "Main Library");
  });
});

describe("semantic, multimodal, caching, and provider failover", () => {
  test("ranks paraphrased semantic matches and separates near-lookalikes", async () => {
    const provider = new StubEmbeddingProvider({
      name: "cohere",
      model: "embed-v4.0",
      supportsImages: true,
      textMap: {
        earcups: [0.95, 0.31, 0, 0],
        headphones: [0.97, 0.24, 0, 0],
        speaker: [0.08, 0.15, 0.98, 0],
      },
    });

    const engine = new CampusFoundMatchingEngine({
      providers: [provider],
      allowRulesFallback: false,
      locationLabels: EVAL_LOCATION_LABELS,
    });

    const res = await engine.rank({
      lost: { ...BASE_LOST, description: "Bluetooth earcups in zip pouch" },
      candidates: [
        makeItem("a0000000-0000-4000-8000-000000000001", {
          description: "Over-ear wireless headphones in a soft case",
        }),
        makeItem("a0000000-0000-4000-8000-000000000002", {
          description: "Compact portable bluetooth speaker",
        }),
      ],
    });

    assert.equal(res.state, "matched");
    assert.equal(res.method, "semantic");
    assert.equal(res.candidates.length, 1);
    assert.equal(res.candidates[0].id, "a0000000-0000-4000-8000-000000000001");
  });

  test("combines visual (40%) + semantic (30%) in multimodal mode and degrades safely to semantic when photo fails", async () => {
    const provider = new StubEmbeddingProvider({
      name: "cohere",
      model: "embed-v4.0",
      supportsImages: true,
      textMap: {
        headphones: [0.85, 0.52, 0, 0],
        headset: [0.85, 0.52, 0, 0],
      },
      imageMap: {
        LOST_IMG: [1, 0, 0, 0],
        MATCH_IMG: [0.98, 0.19, 0, 0],
        MODERATE_IMG: [0.6, 0.8, 0, 0],
      },
    });

    const resolver = async (ref: string): Promise<ResolvedImage | null> => {
      if (ref === "lost/photo1.jpg") return { mimeType: "image/jpeg", base64: "LOST_IMG" };
      if (ref === "found/item1.jpg") return { mimeType: "image/jpeg", base64: "MATCH_IMG" };
      if (ref === "found/item2.jpg") return { mimeType: "image/jpeg", base64: "MODERATE_IMG" };
      return null;
    };

    const engine = new CampusFoundMatchingEngine({
      providers: [provider],
      imageResolver: resolver,
      allowRulesFallback: false,
    });

    const res = await engine.rank({
      lost: { ...BASE_LOST, description: "Wireless headphones", imageRef: "lost/photo1.jpg" },
      candidates: [
        makeItem("a0000000-0000-4000-8000-000000000002", {
          description: "Wireless headset",
          imageRef: "found/item2.jpg",
        }),
        makeItem("a0000000-0000-4000-8000-000000000001", {
          description: "Wireless headset",
          imageRef: "found/item1.jpg",
        }),
      ],
    });

    assert.equal(res.state, "matched");
    assert.equal(res.method, "multimodal");
    assert.equal(res.candidates[0].id, "a0000000-0000-4000-8000-000000000001");
    assert.ok(res.candidates[0].score > res.candidates[1].score);
    assert.ok(res.candidates[0].reasons.some((r) => r.toLowerCase().includes("visual")));

    // Now test graceful fallback when image embedding throws -> text-only semantic still works!
    const failingImgProvider = new StubEmbeddingProvider({
      name: "cohere",
      model: "embed-v4.0",
      supportsImages: true,
      textMap: { headphones: [1, 0, 0, 0], headset: [0.95, 0.31, 0, 0] },
      failImages: new ProviderError("cohere", "TIMEOUT", "image call timed out"),
    });
    const resilientEngine = new CampusFoundMatchingEngine({
      providers: [failingImgProvider],
      imageResolver: resolver,
      allowRulesFallback: false,
    });
    const degraded = await resilientEngine.rank({
      lost: { ...BASE_LOST, description: "Wireless headphones", imageRef: "lost/photo1.jpg" },
      candidates: [
        makeItem("a0000000-0000-4000-8000-000000000001", {
          description: "Wireless headset",
          imageRef: "found/item1.jpg",
        }),
      ],
    });
    assert.equal(degraded.state, "matched");
    assert.equal(degraded.method, "semantic");
  });

  test("falls back Cohere -> OpenAI -> honestly labeled rules_only, or returns unavailable when fallback disabled", async () => {
    const failingCohere = new StubEmbeddingProvider({
      name: "cohere",
      model: "embed-v4.0",
      textMap: {},
      failText: new ProviderError("cohere", "RATE_LIMIT", "429", 429),
    });
    const workingOpenAI = new StubEmbeddingProvider({
      name: "openai",
      model: "text-embedding-3-small",
      supportsImages: false,
      textMap: { headphones: [1, 0, 0, 0] },
    });

    // 1) Cohere fails -> OpenAI succeeds
    const failoverEngine = new CampusFoundMatchingEngine({
      providers: [failingCohere, workingOpenAI],
      allowRulesFallback: true,
    });
    const diag1 = await failoverEngine.rankWithDiagnostics({
      lost: BASE_LOST,
      candidates: [makeItem("a0000000-0000-4000-8000-000000000001", {})],
    });
    assert.equal(diag1.result.state, "matched");
    assert.equal(diag1.result.method, "semantic");
    assert.equal(diag1.usedFallback, true);
    assert.equal(diag1.providerAttempts.length, 2);
    assert.equal(diag1.providerAttempts[0].errorCode, "RATE_LIMIT");
    assert.equal(diag1.providerAttempts[1].status, "succeeded");

    // 2) All providers fail -> labeled rules_only fallback
    const failingOpenAI = new StubEmbeddingProvider({
      name: "openai",
      model: "text-embedding-3-small",
      textMap: {},
      failText: new ProviderError("openai", "TIMEOUT", "timeout"),
    });
    const rulesFallbackEngine = new CampusFoundMatchingEngine({
      providers: [failingCohere, failingOpenAI],
      allowRulesFallback: true,
    });
    const fallbackRes = await rulesFallbackEngine.rank({
      lost: BASE_LOST,
      candidates: [makeItem("a0000000-0000-4000-8000-000000000001", {})],
    });
    assert.equal(fallbackRes.state, "matched");
    assert.equal(fallbackRes.method, "rules_only");
    assert.equal(fallbackRes.version, RULES_FALLBACK_VERSION);

    // 3) All providers fail + fallback disabled -> explicit unavailable (never fake no_match)
    const strictEngine = new CampusFoundMatchingEngine({
      providers: [failingCohere, failingOpenAI],
      allowRulesFallback: false,
    });
    const unavailableRes = await strictEngine.rank({
      lost: BASE_LOST,
      candidates: [makeItem("a0000000-0000-4000-8000-000000000001", {})],
    });
    assert.equal(unavailableRes.state, "unavailable");
    assert.deepEqual(unavailableRes.candidates, []);
  });

  test("vector cache prevents redundant embedding provider calls", async () => {
    const inner = new StubEmbeddingProvider({
      name: "cohere",
      model: "embed-v4.0",
      textMap: { headphones: [1, 0, 0, 0] },
    });
    const cache = new VectorCache(32);
    const cached = new CachedEmbeddingProvider(inner, cache);

    await cached.embedTexts(["Silver headphones", "Black calculator"], "search_document");
    await cached.embedTexts(["Silver headphones", "Black calculator"], "search_document");

    assert.equal(inner.textCalls, 1);
    assert.equal(cache.stats().hits, 2);
    assert.equal(cache.stats().misses, 2);
  });

  test("Cohere and OpenAI HTTP wire clients send expected payloads and validate dimensions", async () => {
    const cohereCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const mockCohereFetch: FetchLike = async (url, init) => {
      cohereCalls.push({
        url: String(url),
        body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
      });
      return new Response(
        JSON.stringify({ embeddings: { float: [new Array(512).fill(0.1)] } }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const cohere = new CohereEmbedV4Provider({
      apiKey: "test-cohere-key",
      dimension: 512,
      fetchImpl: mockCohereFetch,
    });
    const textVecs = await cohere.embedTexts(["Silver headphones"], "search_query");
    assert.equal(textVecs[0].length, 512);
    assert.equal(cohereCalls[0].url, "https://api.cohere.com/v2/embed");
    assert.equal(cohereCalls[0].body.model, "embed-v4.0");
    assert.equal(cohereCalls[0].body.output_dimension, 512);
    assert.equal(cohereCalls[0].body.input_type, "search_query");

    const imgVecs = await cohere.embedImages([{ mimeType: "image/jpeg", base64: "AQID" }]);
    assert.equal(imgVecs[0].length, 512);
    assert.equal(cohereCalls[1].body.input_type, "image");
    assert.deepEqual(cohereCalls[1].body.images, ["data:image/jpeg;base64,AQID"]);

    // Reject oversized or unsupported image payloads before network call
    assert.throws(() =>
      validateResolvedImage({
        mimeType: "image/gif" as unknown as "image/jpeg",
        base64: "AQID",
      }),
    );

    const openaiCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const mockOpenAIFetch: FetchLike = async (url, init) => {
      openaiCalls.push({
        url: String(url),
        body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
      });
      return new Response(
        JSON.stringify({
          data: [
            { index: 1, embedding: new Array(512).fill(0.2) },
            { index: 0, embedding: new Array(512).fill(0.9) },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const openai = new OpenAIEmbeddingProvider({
      apiKey: "test-openai-key",
      dimension: 512,
      fetchImpl: mockOpenAIFetch,
    });
    const oaiVecs = await openai.embedTexts(["first", "second"], "search_document");
    assert.equal(openaiCalls[0].url, "https://api.openai.com/v1/embeddings");
    assert.equal(openaiCalls[0].body.model, "text-embedding-3-small");
    assert.equal(openaiCalls[0].body.dimensions, 512);
    // Ordered properly by index despite out-of-order response array
    assert.equal(oaiVecs[0][0], 0.9);
    assert.equal(oaiVecs[1][0], 0.2);
  });
});

describe("held-out synthetic evaluation harness (80 held-out / 100 total cases)", () => {
  test("rules_only baseline achieves 0% false suggestions on no-match and anti-fishing held-out cases", async () => {
    const engine = new CampusFoundMatchingEngine({
      providers: [],
      allowRulesFallback: true,
      locationLabels: EVAL_LOCATION_LABELS,
    });

    const summary = await evaluateEngine({
      label: "Rules baseline",
      split: "held_out",
      engine,
      inventory: HELD_OUT_INVENTORY,
      cases: HELD_OUT_CASES,
    });

    assert.equal(summary.totalCases, 80);
    assert.equal(summary.falseSuggestions, 0);
    assert.equal(summary.antiFishingBlockRate, 1);
    assert.ok(summary.top1Recall >= 0.7, `Expected >=70% rules top-1 recall, got ${summary.top1Recall}`);
    assert.deepEqual(summary.methodsObserved, ["rules_only"]);
  });
});
