# Integration contracts

> **Working note from December 20 to 23, kept for the record.** Its status and migration lists are out of date. For the final release, see [release evidence](RELEASE_EVIDENCE.md).

What each teammate needs to connect to the backend on `feat/core-recovery-engine`. The recovery endpoints are described in [CORE_RECOVERY_API.md](CORE_RECOVERY_API.md). Shared types are in [contracts.ts](../src/types/contracts.ts) and [recovery.ts](../src/types/recovery.ts).

All four migrations are on the hosted development database since 2026-12-21. The API is not deployed.

## Before merging

- `integration/release-candidate` merges `feat/ai-matching` (`cd5789b`) and `feat/mobile-web-ui` (`7280fe8`) into the backend without conflicts. It adds the one-line `unverified` label the build needs.
- Use merge commits, not squash or rebase. Both branches started from `d9233fd`, and rewriting the backend history would bring back the old migration file names.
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

To include a photo, send the raw JPEG, PNG or WebP bytes (up to 4 MB) with `?institutionId=…` in the URL. The photo is compared and never stored. `503 PHOTO_NOT_COMPARED` means nothing was suggested because the comparison did not finish. `422 REPORT_TOO_VAGUE` means the report names nothing specific to compare. `503 NOT_CONFIGURED` means photo matching is off. `429 RATE_LIMITED` means this student has to wait.

Rules matching is now `rules-v2`. Words that only repeat the category or colour no longer count, so a report saying "wallet" lists nothing. A match needs two shared specific words, or one plus the same colour or location. If a student gets `no_match` on a short description, suggest adding a brand, material or distinctive mark.

## Member 2: AI

The server connection is built and off by default. Results are in [LIVE_AI_VALIDATION.md](LIVE_AI_VALIDATION.md).

1. Fixed: the contradiction case below, and photos that fail to load. Keep AI off until [LIVE_AI_VALIDATION.md](LIVE_AI_VALIDATION.md) has a passing live result. The original finding: in `scoring.ts`, a wallet description with an unrelated photo (semantic 0.95, visual 0.10) scores 0.53 and passes the 0.48 threshold, because the content gate accepts text **or** photo. The [fixture](../tests/fixtures/multimodal-contradiction.json) requires `no_match`. When a visual score exists, require it to reach `minVisualSimilarity` as well as the semantic floor, and add the fixture as a test.
2. The engine is connected in `src/lib/matching/engine.ts` and runs only when `CF_AI_MATCHING=on` and a provider key exists.
3. Set `SUPABASE_SERVICE_ROLE_KEY` on the server only. Without it the route uses rules matching. The key is used for two RPCs and to read the photos of the items being compared, and must never have a `NEXT_PUBLIC_` name.

What the server does around the engine:

- It sends category, description, colour, location ID and time for up to 192 available items in the same institution and category. Items sharing specific words with the report come first, then the closest in time. It sends no private evidence and no user IDs. A vague report is never sent.
- It checks every returned item again. One ineligible item discards the whole result.
- It uses rules matching when the engine throws, is unavailable, or returns `rules_only`. With a student photo it returns `PHOTO_NOT_COMPARED` instead.
- It stores suggestions only. The engine has no way to create or approve a claim, change an item, or issue a pickup code.

Still open: accuracy on independent photographs, a run against hosted Supabase, and a spending limit that holds across server instances. The 96.2% figure measures the rules matcher, so do not present it as AI accuracy.

## Member 3: UI

The `unverified` label in `src/features/staff/screens.tsx` is already on the release candidate. Take it from there.

Replace the `planned` methods in `src/features/recovery/client.ts`:

| Client method | Backend call | What has to change |
| --- | --- | --- |
| `locations` | `GET /api/locations` | Currently returns an empty list |
| `matches` | `GET`, then `POST /api/reports/:id/matches` on request | None to the view |
| `submitClaim` | `POST /api/recovery/claims` | Send `privateEvidence: { details, context?, provenance? }`. One text box is not enough for medium and high risk. Use `RecoveryRiskByCategory` to choose the fields |
| `claims` | `GET /api/recovery/claims` | Returns IDs, status, risk and dates. Join to inventory on the staff side. There is no `competing` count |
| `claimById` | `GET /api/recovery/claims/:id` | `evidence` has three fields. Use `flags` for competing claims. `otherClaimIds` and match reasons are not returned |
| `decide` | `POST /api/recovery/claims/:id/actions` | Approve needs `checks`. Reject needs one of three fixed reasons. Replace the free-text reason with checkboxes and a list. Add `verify` for the first reviewer of a high-risk claim, and of a bag or clothing claim when the approver recorded the item |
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

The manual test plan is not part of this copy.
