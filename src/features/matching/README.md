# CampusFound Matching Engine (`src/features/matching`)

Server-only item matching and ranking engine implementing `MatchingEngine` from `./contract.ts`.

> **Trust boundary:** AI suggests at most 3 candidates with factual reasons. AI never accesses private ownership clues (`found_evidence`, `claim_evidence`), user identities, roles, claim approvals, or handover authorization. Similarity scores in `[0, 1]` are **not** ownership probabilities.

## Architecture & Files

| File | Responsibility |
| --- | --- |
| `contract.ts` | Shared `EligibleItem`, `MatchingRequest`, `MatchingResult`, and `MatchingEngine` interface (lead-owned contract). |
| `config.ts` | Blueprint experimental starting weights (`40% visual / 30% semantic / 15% location / 10% time / 5% color`), thresholds, anti-fishing floors, `[lost - 1d, lost + 60d]` window, and `512`d defaults. |
| `cache.ts` | Bounded LRU `VectorCache` keyed by SHA-256 digests so raw item descriptions/images are never kept as cache keys and repeated calls conserve provider quota. |
| `providers.ts` | Zero-dependency HTTP embedding clients (`CohereEmbedV4Provider` on `/v2/embed`, `OpenAIEmbeddingProvider` on `/v1/embeddings`), `CachedEmbeddingProvider`, timeout/dimension validation, and safe `ImageResolver` callback. |
| `rate-limit.ts` | In-memory sliding-window `ProviderRateLimiter` + `RateLimitedEmbeddingProvider` placed beneath `CachedEmbeddingProvider` so cache hits stay free while outbound paid calls are capped (default 30/min, 200/hr). |
| `scoring.ts` | Strict `MatchInput` pre-filter, cosine similarity, color alias/family scoring, dynamic weight renormalization over available signals, multimodal contradiction + anti-fishing content floor, top-3 cap, and factual `reasons[]`. |
| `rules.ts` | Deterministic `rules_only` baseline (`rules-v1` / `rules-v1-fallback`) aligned with `rules-v2` specificity (excludes stopwords, color adjectives, and bare category-echo words; requires >=2 shared specific words or 1 + color/location). |
| `engine.ts` | `CampusFoundMatchingEngine` orchestrating `Cohere -> OpenAI -> rules_only` (or explicit `unavailable`), with graceful text-only degradation if photo retrieval/embedding fails. |
| `integration.ts` | Safe DB-row projection adapters (`buildMatchingRequestFromRows`, `toMatchCandidatePersistenceRows`) that strip non-available items, user IDs, and private evidence without performing DB writes. |
| `server.ts` | `server-only`-guarded factory reading `COHERE_API_KEY` / `OPENAI_API_KEY` from server environment variables plus `verifyServerProviders()`. |
| `eval/` | Disjoint synthetic `dev` (12 cases) and `held_out` (40 cases) fixtures, metrics aggregator, sandboxed local image loader, and CLI runner (`npx tsx src/features/matching/eval/run.ts`). |

## Provider Contingency Chain

1. **Preferred — Cohere Embed v4.0** (`embed-v4.0`, `output_dimension: 512`, `POST /v2/embed`):
   - Runs **`multimodal`** (`visual` + `semantic` + context) when both the lost report and at least one eligible candidate have resolved photos via `imageResolver`.
   - Runs **`semantic`** (text + context) when photos are absent or if image loading/embedding fails (optional photos never block the text path).
2. **Semantic Fallback — OpenAI** (`text-embedding-3-small`, `dimensions: 512`, `POST /v1/embeddings`):
   - Activated automatically if Cohere is unconfigured, rate-limited, times out, or errors.
3. **Last Resort — Deterministic Rules** (`rules_only`, `rules-v1-fallback`):
   - Visibly and honestly labeled `rules_only` when all embedding providers fail or are unconfigured (when `allowRulesFallback: true`, default).
   - When `allowRulesFallback: false`, returns explicit `{ state: "unavailable", candidates: [], message }` so callers never confuse an outage with a true `no_match`.

## Scoring, Weight Renormalization & Anti-Fishing

- **Hard pre-ranking gates:** valid UUID, strict `MatchInput` schema, same `category`, and `found.occurredAt` within `[lost - 1 day, lost + 60 days]`.
- **Dynamic weight renormalization:** starting weights are `0.40 visual`, `0.30 semantic`, `0.15 location`, `0.10 time`, `0.05 color`. Any missing/unknown optional signal (`imageRef === null`, `locationId === null`, `color === null`) is excluded from the denominator and the remaining active weights are renormalized to sum to `1.0`, so unknown context never automatically rules out a valid item.
- **Anti-match-fishing & multimodal contradiction gate:** category + color + location + time alone can never surface inventory, and a matching description paired with an unrelated photo must never pass.
  - `semantic` requires `semanticSimilarity >= 0.38` and `combinedScore >= 0.48`.
  - `multimodal` requires **both** `semanticSimilarity >= 0.38 && visualSimilarity >= 0.45` and `combinedScore >= 0.48` (verified against the `multimodal-contradiction.json` acceptance fixture in both candidate orderings).
  - `rules_only` strips stopwords, standalone color adjectives, and bare category-echo words (`"wallet"`, `"bag"`, etc.), then requires `>= 20%` description keyword overlap, `>= 2` shared specific words (or `>= 1` plus matching color or location), and `score >= 0.45`.

## Server Integration Guide (for Core Backend)

After merging `feat/ai-matching` into the release branch, connect `src/lib/matching/engine.ts` as specified in `docs/INTEGRATION_CONTRACTS.md`:

```ts
import "server-only";
import { createServerMatchingEngine } from "@/features/matching/server";

export function matchingEngine() {
  const configured = process.env.COHERE_API_KEY || process.env.OPENAI_API_KEY;
  return configured ? createServerMatchingEngine({ allowRulesFallback: false }) : null;
}
```

With `allowRulesFallback: false`, any provider outage or rate-limit cap returns `{ state: "unavailable" }`, and the server route cleanly falls back to PostgreSQL `rules-v2`.

## Running Tests & Evaluation

```bash
npm run typecheck
npm run lint
npm test
npx tsx src/features/matching/eval/run.ts --split=all
```

To run **QA Checklist Case #1** (contradictory blurry bottle photo + wallet description) with live Cohere Embed v4.0:

```bash
npx tsx src/features/matching/eval/run.ts --contradiction \
  --lost-image=docs/qa/blurry-bottle.jpg \
  --wallet-image=docs/qa/black-wallet.jpg \
  --bottle-image=docs/qa/blue-bottle.jpg
```

To test live embeddings, copy `.env.example` to `.env.local` (never commit `.env.local`) and set `COHERE_API_KEY` and/or `OPENAI_API_KEY`, then re-run `npx tsx src/features/matching/eval/run.ts --split=all`.

## Measured Results (22 December 2026)

> **Disclosure:** The metrics below measure the deterministic `rules_only` baseline only — do **not** present them as live AI/embedding accuracy. Live Cohere/OpenAI evaluation requires verified API credentials.

### Provider Live Verification Status
- **Cohere Embed v4.0 (`COHERE_API_KEY`):** **NOT RUN** — key not yet configured in local `.env.local`.
- **OpenAI `text-embedding-3-small` (`OPENAI_API_KEY`):** **FAIL (`RATE_LIMIT` / HTTP 429)** in local shell environment; error sanitized cleanly with zero key leakage.

### Offline Synthetic Evaluation (52 cases, disjoint physical items across all 8 categories)

| Engine | Split | Method(s) | Top-1 Recall | Top-3 Recall | False Sugg. Rate | Anti-Fishing Blocked | Avg Latency | P95 Latency |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Rules baseline | `dev` (12) | `rules_only` | 8/9 (88.9%) | 8/9 (88.9%) | 0/3 (0%) | 1/1 (100%) | 1.55 ms | 14.7 ms |
| Rules baseline | `held_out` (40) | `rules_only` | 25/26 (96.2%) | 25/26 (96.2%) | 0/14 (0%) | 4/4 (100%) | 0.26 ms | 0.54 ms |

- **Held-out breakdown (`rules_only`):** `direct_match` 9/9 (100%), `paraphrase_match` 5/6 (83.3%), `lookalike_match` 7/7 (100%), `unknown_context_match` 4/4 (100%), `no_match` 8/8 (100%), `anti_fishing` 4/4 (100%), `out_of_window` 2/2 (100%).
- **Observed misses:** `dev-02` and `ho-02` are zero-keyword-overlap paraphrases (e.g., `"wall charger brick and woven type-C cord"` vs `"USB-C laptop power adapter with braided charging cable"`), demonstrating the exact gap live semantic embeddings close once credentials are verified.

## Known Limitations
- Live Cohere Embed v4.0 and OpenAI semantic evaluation numbers are **pending verified API credentials** and are not claimed above.
- Multimodal image-to-image accuracy has been verified with deterministic mocked embeddings and wire-format tests, but **real paired-photo evaluation** requires independent synthetic item photos (e.g., from Member 4 `docs/qa`) plus live `COHERE_API_KEY`.
- All fixtures are synthetic text descriptions; real campus deployment requires institutional approval, privacy review, and live calibration on real desk workflows.
