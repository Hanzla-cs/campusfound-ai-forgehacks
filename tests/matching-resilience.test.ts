import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import type { InventorySummary, MatchInput, ReportSummary } from "../src/types/contracts";
import {
  buildMatchingRequestFromRows,
  CachedEmbeddingProvider,
  CampusFoundMatchingEngine,
  CohereEmbedV4Provider,
  OpenAIEmbeddingProvider,
  ProviderError,
  RULES_FALLBACK_VERSION,
  RULES_VERSION,
  toMatchCandidatePersistenceRows,
  VectorCache,
  type EligibleItem,
  type EmbeddingProvider,
  type FetchLike,
  type ResolvedImage,
} from "../src/features/matching";
import { createLocalEvalImageResolver } from "../src/features/matching/eval/images";
import {
  DEV_CASES,
  DEV_INVENTORY,
  EVAL_LOCATIONS,
  HELD_OUT_CASES,
  HELD_OUT_INVENTORY,
} from "../src/features/matching/eval/fixtures";

const LOC_LIB = EVAL_LOCATIONS.mainLibrary;
const SAMPLE_LOST: MatchInput = {
  category: "electronics",
  description: "Over-ear wireless headphones in soft case",
  color: "silver",
  locationId: LOC_LIB,
  occurredAt: "2026-12-18T12:00:00Z",
  imageRef: null,
};

const SAMPLE_CANDIDATE: EligibleItem = {
  id: "a0000000-0000-4000-8000-000000000001",
  features: {
    category: "electronics",
    description: "Over-ear wireless headphones in a soft zip case",
    color: "silver",
    locationId: LOC_LIB,
    occurredAt: "2026-12-18T14:00:00Z",
    imageRef: null,
  },
};

describe("no-match and zero-quota edge cases", () => {
  test("empty inventory returns explicit no_match without calling embedding provider", async () => {
    let called = false;
    const provider: EmbeddingProvider = {
      name: "cohere",
      model: "embed-v4.0",
      dimension: 4,
      supportsImages: true,
      version: "cohere-embed-v4.0-d4",
      async embedTexts() {
        called = true;
        return [];
      },
    };
    const engine = new CampusFoundMatchingEngine({
      providers: [provider],
      allowRulesFallback: false,
    });
    const res = await engine.rank({ lost: SAMPLE_LOST, candidates: [] });
    assert.equal(res.state, "no_match");
    assert.deepEqual(res.candidates, []);
    assert.equal(res.method, "rules_only");
    assert.equal(called, false);
  });

  test("all candidates filtered out by category/time returns no_match without calling provider", async () => {
    let called = false;
    const provider: EmbeddingProvider = {
      name: "cohere",
      model: "embed-v4.0",
      dimension: 4,
      supportsImages: true,
      version: "cohere-embed-v4.0-d4",
      async embedTexts() {
        called = true;
        return [];
      },
    };
    const engine = new CampusFoundMatchingEngine({
      providers: [provider],
      allowRulesFallback: false,
    });
    const res = await engine.rank({
      lost: SAMPLE_LOST,
      candidates: [
        {
          id: "a0000000-0000-4000-8000-000000000002",
          features: { ...SAMPLE_CANDIDATE.features, category: "bags" },
        },
        {
          id: "a0000000-0000-4000-8000-000000000003",
          features: { ...SAMPLE_CANDIDATE.features, occurredAt: "2026-12-10T12:00:00Z" },
        },
      ],
    });
    assert.equal(res.state, "no_match");
    assert.equal(called, false);
  });

  test("unconfigured engine with allowRulesFallback=false returns unavailable instead of fake no_match", async () => {
    const engine = new CampusFoundMatchingEngine({
      providers: [],
      allowRulesFallback: false,
    });
    const res = await engine.rank({ lost: SAMPLE_LOST, candidates: [SAMPLE_CANDIDATE] });
    assert.equal(res.state, "unavailable");
    assert.deepEqual(res.candidates, []);
    assert.ok(res.message.length > 0);
  });
});

describe("provider HTTP outage, timeout, malformed payload, and secret-safety tests", () => {
  const SECRET_KEY = "sk-super-secret-never-leak-token-999";

  const failureCases: Array<{
    name: string;
    expectedCode: ProviderError["code"];
    fetchImpl: FetchLike;
  }> = [
    {
      name: "HTTP 401 unauthorized",
      expectedCode: "AUTH",
      fetchImpl: async () => new Response("Unauthorized: " + SECRET_KEY, { status: 401 }),
    },
    {
      name: "HTTP 403 forbidden",
      expectedCode: "AUTH",
      fetchImpl: async () => new Response("Forbidden", { status: 403 }),
    },
    {
      name: "HTTP 429 rate limit",
      expectedCode: "RATE_LIMIT",
      fetchImpl: async () => new Response("Too many requests", { status: 429 }),
    },
    {
      name: "HTTP 503 upstream outage",
      expectedCode: "HTTP_ERROR",
      fetchImpl: async () => new Response("Service Unavailable", { status: 503 }),
    },
    {
      name: "invalid JSON body",
      expectedCode: "INVALID_RESPONSE",
      fetchImpl: async () => new Response("<html>bad gateway</html>", { status: 200 }),
    },
    {
      name: "wrong embedding dimension",
      expectedCode: "INVALID_RESPONSE",
      fetchImpl: async () =>
        new Response(JSON.stringify({ embeddings: { float: [[0.1, 0.2]] } }), { status: 200 }),
    },
    {
      name: "wrong embedding vector count",
      expectedCode: "INVALID_RESPONSE",
      fetchImpl: async () =>
        new Response(JSON.stringify({ embeddings: { float: [] } }), { status: 200 }),
    },
    {
      name: "non-finite NaN/null values in vector",
      expectedCode: "INVALID_RESPONSE",
      fetchImpl: async () =>
        new Response(JSON.stringify({ embeddings: { float: [new Array(512).fill(null)] } }), {
          status: 200,
        }),
    },
    {
      name: "network transport rejection",
      expectedCode: "HTTP_ERROR",
      fetchImpl: async () => {
        throw new Error(`ECONNREFUSED with ${SECRET_KEY}`);
      },
    },
    {
      name: "request timeout abort",
      expectedCode: "TIMEOUT",
      fetchImpl: async (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            const err = new Error("Aborted");
            err.name = "AbortError";
            reject(err);
          });
        }),
    },
  ];

  for (const tc of failureCases) {
    test(`Cohere failure (${tc.name}) sanitizes error, never leaks API key, and falls back honestly`, async () => {
      const cohere = new CohereEmbedV4Provider({
        apiKey: SECRET_KEY,
        timeoutMs: 25,
        fetchImpl: tc.fetchImpl,
      });

      // Fallback enabled -> honestly labeled rules_only
      const fallbackEngine = new CampusFoundMatchingEngine({
        providers: [cohere],
        allowRulesFallback: true,
      });
      const diag = await fallbackEngine.rankWithDiagnostics({
        lost: SAMPLE_LOST,
        candidates: [SAMPLE_CANDIDATE],
      });

      assert.equal(diag.usedFallback, true);
      assert.equal(diag.providerAttempts[0].status, "failed");
      assert.equal(diag.providerAttempts[0].errorCode, tc.expectedCode);
      assert.equal(diag.result.state, "matched");
      assert.equal(diag.result.method, "rules_only");
      assert.equal(diag.result.version, RULES_FALLBACK_VERSION);
      assert.equal(JSON.stringify(diag).includes(SECRET_KEY), false);

      // Fallback disabled -> explicit unavailable without leaking secret
      const strictEngine = new CampusFoundMatchingEngine({
        providers: [cohere],
        allowRulesFallback: false,
      });
      const unavailable = await strictEngine.rank({
        lost: SAMPLE_LOST,
        candidates: [SAMPLE_CANDIDATE],
      });
      assert.equal(unavailable.state, "unavailable");
      assert.equal(JSON.stringify(unavailable).includes(SECRET_KEY), false);
    });
  }

  test("OpenAI malformed response fails cleanly to rules_only fallback", async () => {
    const brokenOpenAI = new OpenAIEmbeddingProvider({
      apiKey: SECRET_KEY,
      fetchImpl: async () => new Response(JSON.stringify({ data: "bad" }), { status: 200 }),
    });
    const engine = new CampusFoundMatchingEngine({
      providers: [brokenOpenAI],
      allowRulesFallback: true,
    });
    const diag = await engine.rankWithDiagnostics({
      lost: SAMPLE_LOST,
      candidates: [SAMPLE_CANDIDATE],
    });
    assert.equal(diag.providerAttempts[0].errorCode, "INVALID_RESPONSE");
    assert.equal(diag.result.state, "matched");
    assert.equal(diag.result.method, "rules_only");
    assert.equal(JSON.stringify(diag).includes(SECRET_KEY), false);
  });
});

describe("partial image availability, determinism, and concurrency safety", () => {
  test("handles mixed candidate photos (valid + missing + resolver error) with per-pair weight renormalization", async () => {
    const provider: EmbeddingProvider = {
      name: "cohere",
      model: "embed-v4.0",
      dimension: 4,
      supportsImages: true,
      version: "cohere-embed-v4.0-d4",
      async embedTexts(texts) {
        return texts.map(() => [0.9, 0.43, 0, 0]);
      },
      async embedImages(images) {
        return images.map((img) =>
          img.base64 === "LOST" || img.base64 === "GOOD" ? [1, 0, 0, 0] : [0, 1, 0, 0],
        );
      },
    };

    const resolver = async (ref: string): Promise<ResolvedImage | null> => {
      if (ref === "lost.jpg") return { mimeType: "image/jpeg", base64: "LOST" };
      if (ref === "good.jpg") return { mimeType: "image/jpeg", base64: "GOOD" };
      if (ref === "broken.jpg") throw new Error("storage read failed");
      return null;
    };

    const engine = new CampusFoundMatchingEngine({
      providers: [provider],
      imageResolver: resolver,
      allowRulesFallback: false,
    });

    const diag = await engine.rankWithDiagnostics({
      lost: { ...SAMPLE_LOST, imageRef: "lost.jpg" },
      candidates: [
        {
          id: "a0000000-0000-4000-8000-000000000001",
          features: { ...SAMPLE_CANDIDATE.features, imageRef: "good.jpg" },
        },
        {
          id: "a0000000-0000-4000-8000-000000000002",
          features: { ...SAMPLE_CANDIDATE.features, imageRef: "broken.jpg" },
        },
        {
          id: "a0000000-0000-4000-8000-000000000003",
          features: { ...SAMPLE_CANDIDATE.features, imageRef: null },
        },
      ],
    });

    assert.equal(diag.result.state, "matched");
    assert.equal(diag.result.method, "semantic");
    assert.equal(diag.visualAttempted, true);
    assert.equal(diag.visualAppliedCount, 1);
    // Candidate 2's photo failed to load, so it is withheld instead of passing on text alone
    assert.deepEqual(diag.result.candidates.map((c) => c.id.slice(-1)), ["1", "3"]);
    assert.equal(diag.photoCheckIncompleteCount, 1);
    const b1 = diag.breakdowns.find((b) => b.itemId.endsWith("0001"));
    const b2 = diag.breakdowns.find((b) => b.itemId.endsWith("0002"));
    assert.equal(b1?.effectiveWeights.visual, 0.4);
    assert.equal(b2?.effectiveWeights.visual, undefined);
  });

  test("concurrent rank() calls sharing a VectorCache produce deterministic identical outputs", async () => {
    const inner: EmbeddingProvider = {
      name: "stub",
      model: "v1",
      dimension: 4,
      supportsImages: false,
      version: "stub-v1-d4",
      async embedTexts(texts) {
        await new Promise((r) => setTimeout(r, 5));
        return texts.map((t) => (t.includes("headphones") ? [1, 0, 0, 0] : [0, 1, 0, 0]));
      },
    };
    const cache = new VectorCache(64);
    const engine = new CampusFoundMatchingEngine({
      providers: [new CachedEmbeddingProvider(inner, cache)],
      allowRulesFallback: false,
    });

    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        engine.rank({ lost: SAMPLE_LOST, candidates: [SAMPLE_CANDIDATE] }),
      ),
    );

    for (const r of results) {
      assert.deepEqual(r, results[0]);
    }
    assert.equal(results[0].state, "matched");
  });
});

describe("DB-row integration adapter, local eval image resolver, and dataset split hygiene", () => {
  test("buildMatchingRequestFromRows strips non-available items, owner/staff IDs, and private evidence", () => {
    const reportRow = {
      id: "b0000000-0000-4000-8000-000000000001",
      institution_id: "11111111-1111-4111-8111-111111111111",
      owner_id: "99999999-9999-4999-8999-999999999999",
      category: "electronics",
      description: "Silver over-ear headphones",
      color: "silver",
      location_id: LOC_LIB,
      occurred_at: "2026-12-18T12:00:00Z",
      status: "open",
      created_at: "2026-12-18T12:05:00Z",
    } as ReportSummary & { owner_id: string };

    const inventoryRows = [
      {
        id: "a0000000-0000-4000-8000-000000000001",
        institution_id: "11111111-1111-4111-8111-111111111111",
        category: "electronics",
        description: "Silver over-ear headphones in soft case",
        color: "silver",
        location_id: LOC_LIB,
        occurred_at: "2026-12-18T14:00:00Z",
        status: "available",
        created_at: "2026-12-18T14:10:00Z",
        privateEvidence: "SECRET_INITIALS_JR",
        custody_note: "Front desk drawer 2",
      },
      {
        id: "a0000000-0000-4000-8000-000000000002",
        institution_id: "11111111-1111-4111-8111-111111111111",
        category: "electronics",
        description: "Already reserved headphones",
        color: "silver",
        location_id: LOC_LIB,
        occurred_at: "2026-12-18T14:00:00Z",
        status: "reserved",
        created_at: "2026-12-18T14:10:00Z",
      },
    ] as Array<InventorySummary & { privateEvidence?: string; custody_note?: string }>;

    const req = buildMatchingRequestFromRows({ report: reportRow, inventory: inventoryRows });
    assert.equal(req.candidates.length, 1);
    assert.equal(req.candidates[0].id, "a0000000-0000-4000-8000-000000000001");
    assert.equal(JSON.stringify(req).includes("SECRET_INITIALS_JR"), false);
    assert.equal(JSON.stringify(req).includes("owner_id"), false);
    assert.equal(JSON.stringify(req).includes("custody_note"), false);

    const persistence = toMatchCandidatePersistenceRows({
      state: "matched",
      method: "rules_only",
      version: RULES_VERSION,
      candidates: [
        {
          id: "a0000000-0000-4000-8000-000000000001",
          rank: 1,
          score: 0.85,
          description: "Silver over-ear headphones in soft case",
          category: "electronics",
          color: "silver",
          locationLabel: null,
          reasons: ["Same category"],
          method: "rules_only",
          version: RULES_VERSION,
        },
      ],
    });
    assert.equal(persistence.length, 1);
    assert.equal(persistence[0].found_item_id, "a0000000-0000-4000-8000-000000000001");
    assert.equal(persistence[0].rank, 1);
  });

  test("local eval image resolver loads valid PNG and blocks path traversal or unsupported MIME", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "cf-eval-img-"));
    try {
      await writeFile(path.join(dir, "sample.png"), Buffer.from([137, 80, 78, 71]));
      await writeFile(path.join(dir, "notes.txt"), "not an image");

      const resolver = createLocalEvalImageResolver(dir);
      const ok = await resolver("sample.png");
      assert.equal(ok?.mimeType, "image/png");
      assert.equal(ok?.base64, Buffer.from([137, 80, 78, 71]).toString("base64"));

      // Path traversal and unsupported extension blocked
      assert.equal(await resolver("../package.json"), null);
      assert.equal(await resolver("notes.txt"), null);
      assert.equal(await resolver("missing.jpg"), null);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("dev and held-out evaluation splits have zero overlapping physical items and cover all 8 categories", () => {
    const devIds = new Set(DEV_INVENTORY.map((i) => i.id));
    for (const item of HELD_OUT_INVENTORY) {
      assert.equal(devIds.has(item.id), false, `Item ${item.id} leaked between dev and held_out`);
    }
    const categories = new Set(HELD_OUT_INVENTORY.map((i) => i.features.category));
    assert.equal(categories.size, 8);
    assert.equal(DEV_CASES.length, 20);
    assert.equal(HELD_OUT_CASES.length, 80);
    assert.equal(DEV_CASES.length + HELD_OUT_CASES.length, 100);
  });
});
