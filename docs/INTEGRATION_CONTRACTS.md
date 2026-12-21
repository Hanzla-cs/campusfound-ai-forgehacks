# Integration contracts

What each teammate needs to connect to the backend on `feat/core-recovery-engine`. The recovery endpoints are described in [CORE_RECOVERY_API.md](CORE_RECOVERY_API.md). Shared types are in [contracts.ts](../src/types/contracts.ts) and [recovery.ts](../src/types/recovery.ts).

Two migrations are not on the hosted database yet: `20261221072112_core_recovery_engine.sql` and `20261221210000_recovery_hardening_and_dropoff.sql`. Until they are applied, use a local Supabase stack or labeled demo data. Apply the migrations before deploying this API code, because the inventory routes read the new columns.

## Before merging

- `feat/ai-matching` and `feat/mobile-web-ui` were merged with this branch in a throwaway clone. Git reported no conflicts, and all 89 unit tests and lint passed.
- The combined tree fails `npm run typecheck` and `npm run build` until the UI labels the new `unverified` status. See [Member 3](#member-3-ui).
- Both branches started before the foundation migration was renamed. After each merge, `supabase/migrations` must contain exactly these four files. If `202612200001_foundation.sql` reappears, stop: it would replay the foundation.

```text
20261220183702_campusfound_foundation.sql
20261220183703_rules_matching.sql
20261221072112_core_recovery_engine.sql
20261221210000_recovery_hardening_and_dropoff.sql
```

## Quick Drop-off API

Staff receive the item in person. The finder needs no account, and no finder details are stored. All routes use the signed-in session and the usual `{ data, error }` envelope.

| Method and path | Who | Request | Success |
| --- | --- | --- | --- |
| `GET /api/dropoff-locations?institutionId=…` | Any member | None | `[{ id, name }]`, authorized desks only |
| `POST /api/inventory/quick-intake` | Staff, institution admin | Required: `institutionId`, `category`, `receivedLocationId`, `custodyConfirmed: true`. Optional: `color`, `description`, `foundLocationId`, `foundAt`, `storageLocation` | `201` inventory record with status `unverified` |
| `POST /api/inventory/:id/images?institutionId=…` | Staff, institution admin | Raw JPEG, PNG or WebP bytes, up to 4 MB, not a form. Three photos per item | `201 { id }` |
| `GET /api/inventory/:id/images?institutionId=…` | Staff, institution admin | None | `[{ id, url, created_at }]`. Links expire after 60 seconds |
| `POST /api/inventory/:id/verify` | Staff, institution admin | Required: `institutionId`, `description`, `privateEvidence`, `storageLocation`. Optional: `category`, `color`, `foundLocationId`, `custodyNote` | `{ status: "available" }`. A second call returns 409 |
| `GET /api/inventory?institutionId=…&status=unverified` | Staff, institution admin | Optional status filter | Latest 100 inventory records |

An inventory record is the existing `InventorySummary` plus `reference`, `received_at`, `received_location_id` and `storage_location`. The server sets the reference and the receipt time. Leave `foundLocationId` out when the finder does not know where the item was found.

An `unverified` item cannot be matched, claimed or collected. Verification is the step that makes it available.

A location becomes an authorized desk when `campus_locations.is_dropoff` is true. There is no screen or endpoint for this yet, so it is set by a reviewed SQL statement.

## Matching API

`POST /api/reports/:id/matches` with `{ institutionId }` returns `{ state, method, version, candidates }`. `state` is `matched` or `no_match`. `method` is `rules_only`, `semantic` or `multimodal`. Call it only when the student asks. `GET` on the same path returns stored candidates and never runs matching.

Rules matching is now `rules-v2`. Words that only repeat the category or colour no longer count, so a report saying "wallet" lists nothing. A match needs two shared specific words, or one plus the same colour or location. If a student gets `no_match` on a short description, suggest adding a brand, material or distinctive mark.

## Member 2: AI

The server connection is built and tested with a stub engine. No AI provider has been called through it.

1. Fix the contradiction case first. In `scoring.ts`, a wallet description with an unrelated photo (semantic 0.95, visual 0.10) scores 0.53 and passes the 0.48 threshold, because the content gate accepts text **or** photo. The [fixture](../tests/fixtures/multimodal-contradiction.json) requires `no_match`. When a visual score exists, require it to reach `minVisualSimilarity` as well as the semantic floor, and add the fixture as a test.
2. After the merge, connect the engine in `src/lib/matching/engine.ts`:

```ts
import { createServerMatchingEngine } from "@/features/matching/server";

export function matchingEngine() {
  const configured = process.env.COHERE_API_KEY || process.env.OPENAI_API_KEY;
  return configured ? createServerMatchingEngine({ allowRulesFallback: false }) : null;
}
```

3. Set `SUPABASE_SERVICE_ROLE_KEY` on the server only. Without it the route uses rules matching. The key is used for two RPCs and must never have a `NEXT_PUBLIC_` name.

What the server does around the engine:

- It sends category, description, colour, location ID and time for up to 50 available items in the same institution and category. It sends no private evidence and no user IDs. A vague report is never sent.
- It checks every returned item again. One ineligible item discards the whole result.
- It uses rules matching when the engine throws, is unavailable, or returns `rules_only`.
- It stores suggestions only. The engine has no way to create or approve a claim, change an item, or issue a pickup code.

`imageRef` is always `null` for now, because students cannot upload a photo with a lost report. Live matching is therefore text-only, and photo matching cannot be demonstrated end to end.

Still open: a live provider run, threshold calibration on real embeddings, and a limit on repeated paid calls. The published evaluation numbers measure the rules matcher, so do not present them as AI accuracy.

## Member 3: UI

Add the new status label at `src/features/staff/screens.tsx:180`, which the build needs:

```ts
{ unverified: "Needs checking", available: "At the desk", reserved: "Reserved", returned: "Returned" }[i.status]
```

Then replace the `planned` methods in `src/features/recovery/client.ts`:

| Client method | Backend call | What has to change |
| --- | --- | --- |
| `locations` | `GET /api/locations` | Currently returns an empty list |
| `matches` | `GET`, then `POST /api/reports/:id/matches` on request | None to the view |
| `submitClaim` | `POST /api/recovery/claims` | Send `privateEvidence: { details, context?, provenance? }`. One text box is not enough for medium and high risk. Use `RecoveryRiskByCategory` to choose the fields |
| `claims` | `GET /api/recovery/claims` | Returns IDs, status, risk and dates. Join to inventory on the staff side. There is no `competing` count |
| `claimById` | `GET /api/recovery/claims/:id` | `evidence` has three fields. Use `flags` for competing claims. `otherClaimIds` and match reasons are not returned |
| `decide` | `POST /api/recovery/claims/:id/actions` | Approve needs `checks`. Reject needs one of three fixed reasons. Replace the free-text reason with checkboxes and a list. Add `verify` for the first reviewer of a high-risk claim |
| `issuePickup` | Same path, `action: "issue_pickup"` | **The student calls this, not staff.** Move the button to the student pickup page. The token is returned once and lasts ten minutes |
| `handover` | `POST /api/recovery/pickup/redeem` | Staff must confirm identity first. Send `identityChecked: true` only after they tick it |
| `analytics` | `GET /api/recovery/analytics` | Returns counts and a median in seconds, not a list of return times |
| `suggestions`, `history` | No institution-wide endpoint | Keep as "not connected". Case history is in the claim detail |

Show success only after the server confirms it. On 409, reload the record and show its current state.

### Quick Drop-off screens

1. **Receive:** category, desk, and "I am holding this item". Colour, photo and note are optional. Remember the desk between items. Show the returned reference in large type so staff can label the item.
2. **Needs checking:** list `status=unverified`. Open one, add the description, private detail and storage place, then confirm.

### Text for visitors and new students

This is static text. Load the desk list from `GET /api/dropoff-locations`, which needs a signed-in member, so a public page must list the desks by hand.

> **Found something?** Take it to one of the desks below. You do not need an account, and we do not ask for your name.
>
> **Lost something?** Sign in with your campus account and report it. Describe a brand, material or mark that others would miss. Keep one detail private, because staff will ask for it. If you are a visitor without an account, ask at a desk.

## Member 4: QA

Use invented people and items only. Never photograph a real ID, card, key or name.

1. Take plain photos of about ten ordinary items, including one blurry photo.
2. Time Quick Drop-off once the screen exists. Start the stopwatch when staff take the item and stop when the reference appears. Do ten runs with at least two people. Record every time, then report the median and slowest. The 30-second target is **not measured yet**.
3. Try the five required cases: blurry photo with a contradictory description, two people claiming one item, a student opening private evidence, staff from another campus opening a record, and a used pickup code. Record steps, expected result, actual result and a screenshot.
