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
| `rate-limit.ts` | In-memory sliding-window `ProviderRateLimiter` + `RateLimitedEmbeddingProvider` placed beneath `CachedEmbeddingProvider` so cache hits stay free while outbound HTTP requests are capped (default 30/min, 200/hr per provider). |
| `provider-chain.ts` | Builds the ordered Cohere then OpenAI chain with a separate call budget for each. |
| `scoring.ts` | Strict `MatchInput` pre-filter, cosine similarity, color alias/family scoring, dynamic weight renormalization over available signals, multimodal contradiction + anti-fishing content floor, top-3 cap, and factual `reasons[]`. |
| `attributes.ts` | Makers and colors named in a description, and whether two descriptions contradict each other. The same lists are in `20261224075000`; `tests/attributes.test.ts` compares them. |
| `rules.ts` | Deterministic `rules_only` baseline (`rules-v1` / `rules-v1-fallback`) aligned with `rules-v2` specificity (excludes stopwords, color adjectives, and bare category-echo words; requires >=2 shared specific words or 1 + color/location). |
| `engine.ts` | `CampusFoundMatchingEngine` orchestrating `Cohere -> OpenAI -> rules_only` (or explicit `unavailable`), withholding any pair with photos on both sides that could not be compared. |
| `integration.ts` | Safe DB-row projection adapters (`buildMatchingRequestFromRows`, `toMatchCandidatePersistenceRows`) that strip non-available items, user IDs, and private evidence without performing DB writes. |
| `server.ts` | `server-only`-guarded factory reading `COHERE_API_KEY` / `OPENAI_API_KEY` from server environment variables plus `verifyServerProviders()`. |
| `eval/` | Disjoint synthetic `dev` (20 cases) and `held_out` (80 cases) fixtures (**100 cases total** across all 8 categories), metrics aggregator, dev-only threshold calibrator (`calibrate.ts`), sandboxed local image loader, and CLI runner (`eval/run.ts`). |

## Provider Contingency Chain

1. **Preferred — Cohere Embed v4.0** (`embed-v4.0`, `output_dimension: 512`, `POST /v2/embed`):
   - Runs **`multimodal`** (`visual` + `semantic` + context) when both the lost report and at least one eligible candidate have resolved photos via `imageResolver`.
   - Runs **`semantic`** (text + context) for pairs where either side has no photo. If both sides have a photo and the comparison fails, the item is withheld on every path, including OpenAI and rules.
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

- **Contradicting attributes:** place, time and color used to carry a pair with weak text (0.40 to 0.43) over the total. A red Nike hoodie was suggested for a navy Adidas one that way. The thresholds and weights are unchanged. Instead:
  - Two descriptions that each name a maker, with none in common, never match. "Maybe Nike", "not Nike" and "Nike sticker" name no maker, and neither does what is inside a bag.
  - Clearly different colors refuse a pair unless the text (0.72 or more) or the photo (0.70 or more) is strong. Near colors such as navy and black, or silver and gray, don't contradict.
  - A maker on one side only changes nothing. The lists cover common makers, so an unlisted one is judged by similarity alone.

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
npx tsx src/features/matching/eval/calibrate.ts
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

> **Disclosure:** The metrics below measure the deterministic `rules_only` baseline only — do **not** present them as live AI/embedding accuracy. Live Cohere results are in [docs/LIVE_AI_VALIDATION.md](../../../docs/LIVE_AI_VALIDATION.md).

### Provider Live Verification Status
- **Cohere Embed v4.0 (`COHERE_API_KEY`):** **PASS** on December 22, 2026, held-out text. Independent photos **NOT RUN**.
- **OpenAI `text-embedding-3-small` (`OPENAI_API_KEY`):** **FAIL (`RATE_LIMIT` / HTTP 429)** in local shell environment; error sanitized cleanly with zero key leakage.

### Offline Synthetic Evaluation (100 cases, disjoint physical items across all 8 categories)

| Engine | Split | Method(s) | Top-1 Recall | Top-3 Recall | False Sugg. Rate | Anti-Fishing Blocked | Avg Latency | P95 Latency |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Rules baseline | `dev` (20) | `rules_only` | 12/13 (92.3%) | 12/13 (92.3%) | 0/7 (0%) | 2/2 (100%) | 0.69 ms | 0.50 ms |
| Rules baseline | `held_out` (80) | `rules_only` | 50/52 (96.2%) | 50/52 (96.2%) | 0/28 (0%) | 8/8 (100%) | 0.27 ms | 0.59 ms |

- **Held-out breakdown (`rules_only`, 80 cases):** `direct_match` 21/21 (100%), `paraphrase_match` 6/8 (75.0%), `lookalike_match` 10/10 (100%), `unknown_context_match` 13/13 (100%), `no_match` 16/16 (100%), `anti_fishing` 8/8 (100%), `out_of_window` 4/4 (100%).
- **Observed misses:** `dev-02`, `ho-02`, and `ho-46` are zero-keyword-overlap paraphrases (e.g., `"wall charger brick and woven type-C cord"` vs `"USB-C laptop power adapter with braided charging cable"`), the gap semantic embeddings close: live Cohere matched all three.

## Known Limitations
- Live validation status, key setup and the photo evaluation are in [docs/LIVE_AI_VALIDATION.md](../../../docs/LIVE_AI_VALIDATION.md).
- OpenAI semantic evaluation has not been run. No OpenAI key is configured.
- Multimodal image-to-image accuracy has been verified with deterministic mocked embeddings and wire-format tests, but **real paired-photo evaluation** requires independent synthetic item photos (e.g., from Member 4 `docs/qa`).
- All fixtures are synthetic text descriptions; real campus deployment requires institutional approval, privacy review, and live calibration on real desk workflows.
