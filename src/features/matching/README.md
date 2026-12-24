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
  - Two descriptions that each name a listed maker for the item itself, with none in common, don't match. A maker counts in the description of the item ("black Nike backpack") and, after "with" or "has", next to a mark ("with a Nike logo", "has Adidas stripes", "with Nike on the front").
  - "Maybe Nike", "not Nike" and "Nike sticker" name no maker. Neither do things inside or with the item ("with a MacBook inside", "with a hoodie with a Nike logo") or places ("in the Dell computer lab", "near the Nike store").
  - These are word rules, not understanding. A wording they don't know names no maker, and the pair is then judged by similarity and color as before.
  - The color of the item and the color of a part (zipper, strap, handle, lid, lace, lining, sole, trim, stripe, logo, button) are read apart. "Red backpack with a white zipper" is a red item with a white zipper.
  - Two contradicting colors always refuse a pair. One refuses it unless the text (0.72 or more) or the photo (0.70 or more) is strong, and then it is listed after every item without a contradiction. Near colors such as navy and black, blue and green, or silver and gray, don't contradict.
  - A color or part that one side doesn't name, or names with doubt ("maybe red"), changes nothing.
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

### Before and after the correction (24 December 2026)

Run with the same inputs on `355c2ee` and on this code. The text and photo similarities are **set by hand**, the first two worked back from scores the live search stored. No live AI was asked. "Rules" is the search without AI.

| Report / found item | Similarity | AI scoring before | after | Rules before | after |
| --- | --- | --- | --- | --- | --- |
| Red Nike, white zipper / navy Adidas, orange zipper (tag 469) | 0.432 | shown 0.63 | **refused** | shown 0.70 | **refused** |
| Black Puma / navy Adidas (tag 283) | 0.404 | shown 0.62 | **refused** | shown 0.65 | **refused** |
| As tag 469, no maker named | 0.432 | shown 0.63 | **refused** | shown 0.75 | **refused** |
| The same, near-identical words and photos | 0.95, photo 0.95 | shown 0.92 | **refused** | shown 0.75 | **refused** |
| Red / navy, nothing else known | 0.60 | shown 0.72 | **refused** | shown 0.85 | shown 0.85 |
| Red / navy, closely related words | 0.75 | shown 0.79 | shown 0.79 | shown 0.85 | shown 0.85 |
| Both green, white / black zipper | 0.60 | shown 0.80 | **refused** | shown 1.00 | shown 1.00 |
| Right: "Navy Adidas backpack, orange zip" | 0.814 | shown 0.82 | shown 0.88 | shown 0.75 | shown 0.75 |
| Right: "Dark blue backpack from Adidas" | 0.65 | shown 0.74 | shown 0.80 | shown 0.85 | shown 0.85 |
| Right: "Dark backpack with a bright zipper" | 0.50 | shown 0.73 | shown 0.73 | shown 0.75 | shown 0.75 |
| Right: maroon said for red | 0.60 | shown 0.78 | shown 0.78 | shown 0.85 | shown 0.85 |
| Right: Sony headphones | 0.808 | shown 0.90 | shown 0.90 | shown 0.85 | shown 0.85 |

The 100 synthetic cases give the same result before and after, by rules: 62 of 65 right items found, 0 of 35 wrong suggestions, 10 of 10 fishing attempts blocked. They hold no contradiction of this kind, so they show that nothing got worse, not that the correction works.

The search without AI, on a local PostgreSQL 17 with near-identical bags, in seconds per search:

| Report | Items | Before `20261224075000` | With it |
| --- | --- | --- | --- |
| Names a maker and a part color | 300 | 0.28 | 0.65 |
| | 900 | 0.73 | 1.9 |
| Names neither | 300 | 0.22 | 0.24 |
| | 900 | 0.64 | 0.70 |

One contradiction alone can still be shown, on purpose: people do get one color wrong. Staff decide on the evidence.
