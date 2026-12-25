# Core recovery API

The student PWA and staff dashboard share the Zod contracts in [src/types/recovery.ts](../src/types/recovery.ts). Requests use the existing same-origin Supabase session cookie. JSON responses use `{ data, error }` and `Cache-Control: no-store`. Resolve the active institution from `GET /api/me`. Send JSON bodies only to the same origin.

| Method and path | Who can use it | Request and success |
| --- | --- | --- |
| `GET /api/recovery/claims?institutionId=…&status=…` | Active student, staff, institution admin | Optional status filter. Students see their own claims. Staff see claims in their institution. Returns the latest 100 safe summaries, or the 100 oldest when `status` is `submitted` or `approved`. |
| `GET /api/recovery/claims/queue?institutionId=…` | Staff or institution admin | Claims waiting for a decision or for pickup, longest wait first, each with its item and the number of competing claims. Holds no proof. Use this for lists. |
| `GET /api/recovery/claims/history?institutionId=…` | Staff or institution admin | Every claim of the institution, the last change first, 25 per page. Optional: repeated `status`, `search` (three-digit tag, part of an item reference or of its description), and `beforeAt` with `beforeId` from the last row for the next page. Returns `{ claims, more }`. Holds no proof. |
| `GET /api/recovery/claims/:id/timeline?institutionId=…` | Staff or institution admin | Everything recorded about the claim, its item and its report, oldest first: `at`, `kind`, `by_student`, `by_you`, `actor_email` for staff, the rejection `reason`, and `stage` 1 or 2 for a check or approval. |
| `POST /api/recovery/claims` | Student | `{ institutionId, reportId, candidateId, privateEvidence: { details, context?, provenance? } }`. Returns `201 { id, status: "submitted" }`. |
| `GET /api/recovery/claims/:id?institutionId=…` | Staff or institution admin | Returns scoped evidence for both sides, current flags, verification history, and custody events. |
| `POST /api/recovery/claims/:id/actions` | Depends on action | Send `institutionId` and an action from the table below. |
| `POST /api/recovery/pickup/preview` | Staff or institution admin | `{ institutionId, token }`. Returns the item, where it is kept, the claimant's account email and `expires_at`. Changes nothing. Refuses every token that `redeem` would refuse. |
| `POST /api/recovery/pickup/redeem` | Staff or institution admin | `{ institutionId, token, identityChecked: true }`. Returns the committed receipt with `claim_id`, `report_id`, `item_id`, and `returned_at`. |
| `POST /api/reports/:id/dismissals` | Student who owns the report | `{ institutionId, action: "dismiss", candidateIds }` with one to three saved suggestions, or `{ institutionId, action: "restore" }`. Returns `{ count }`. 409 when a newer search replaced the suggestions or the report isn't open. |
| `GET /api/reports/:id/match-notes?institutionId=…` | Student who owns the report | `{ dismissed, claimed: [{ reportId, status }] }`: why the report shows fewer suggestions than were found. |
| `GET /api/tips?institutionId=…` | Student | `{ seen }`: whether this student has closed the safety tips, on any device. |
| `POST /api/tips` | Student | `{ institutionId }` and nothing else. Returns `{ seen: true }`, also when repeated. |
| `POST /api/reports/:id/close` | Student who owns the report | `{ institutionId }`. Returns `{ status: "closed" }` for an open report. |
| `GET /api/recovery/analytics?institutionId=…` | Staff or institution admin | Returns open reports, submitted claims, approved claims awaiting pickup, completed recoveries, and median seconds from report creation to successful handover. The median is `null` when no handover exists. Counts are current across the institution. |
| `GET /api/recovery/analytics/period?institutionId=…&from=…` | Staff or institution admin | `{ logged, returned, medianReturnSeconds, placeUnknown, places }` since `from`, or since the beginning without it. `logged` and `places` count by the time the desk received an item. `returned` and the median count by the time of the handover, whenever the item came in. `from` is included. Send the start of a day in the desk's own time zone. |

| Action | Who | Additional fields and success |
| --- | --- | --- |
| `verify` | Staff or institution admin | `checks` array. Records the actor's attestation and returns `{ status: "submitted" }`. |
| `approve` | Staff or institution admin | `checks` array. Returns `{ status: "approved" }` after ownership approval and item reservation commit. |
| `reject` | Staff or institution admin | `reason` is `evidence_mismatch`, `insufficient_evidence`, or `invalid_claim`. Returns `{ status: "rejected" }`. |
| `withdraw` | Student who submitted the claim | Returns `{ status: "withdrawn" }` for a submitted claim. |
| `revoke` | Staff or institution admin | Revokes an approved claim and any outstanding collection authorization. With `20261226000000`, claims that this approval closed return to `submitted`. Returns `{ status: "rejected" }`. |
| `reopen` | Staff or institution admin | Puts a rejected claim back to `submitted` while its item is available and its report is open. Approves nothing: earlier attestations stop counting. |
| `issue_pickup` | Student who owns the approved claim | Returns `201 { token, expires_at }`. A new token invalidates the previous one. |

## Evidence and review

| Risk | Categories | Student evidence | Approval checks |
| --- | --- | --- | --- |
| Low | Bottles, stationery | Distinguishing details | `details_match` |
| Medium | Bags, clothing | Details and contextual facts | `details_match`, `context_match`, plus independent verification when the reviewer recorded the item |
| High | Electronics, wallets, keys, other | Details, context, and a description of proof of ownership | `details_match`, `context_match`, `provenance_verified`, plus independent verification |

Use `RecoveryRiskByCategory` to guide the form. The database sets risk from the actual found item and checks the required fields. The detail form accepts 8–1000 characters, context 10–1000, and provenance 15–1000. Collect a description of the proof. Keep ID numbers, account credentials, key cuts, and copies of identity documents out of the form.

The staff detail includes `competing_claim` and `duplicate_evidence` flags. Either requires `conflict_resolved` and independent verification: another staff member's `verify` first. Until `20261226000000` is applied, the database asks for the second person only for `duplicate_evidence`, and `competing_claim` disappears once the rival is rejected. Whoever recorded an item wrote its hidden detail: they registered it or checked in the drop-off. For a bag or clothing they cannot approve the claim alone, and any colleague who did not record it can. Before a claim that needs independent verification is approved, a different active staff member must submit `verify` with the required checks. An intervening change in the flags, or a newer competing claim, requires a new attestation. The approving reviewer must submit their own check results. A reviewer cannot approve their own claim.

A student may have one active claim per report and can claim the same found item again only after withdrawing, after another claim was approved, or after staff took back an approval. A claim whose proof was rejected can only be reopened by staff. The daily limit is five claims per institution. Competing students may submit claims for the same available item. A successful approval rejects its outstanding competitors and reopens their reports. Rejection, withdrawal, and revoked approval also reopen the affected report. Reports with claim history retain their original match candidates for audit and can use other saved candidates. The rules matching RPC guards against replacing referenced candidates.

## Collection and failures

Encode only the returned token as a QR payload. Display it to the approved claimant and clear it from the UI when it expires or is replaced. It is valid for ten minutes. Keep tokens and ownership evidence out of URLs, analytics, logs, caches, matching providers, and crash reports. A staff member other than the claimant calls `preview`, compares the ID with the account shown, and verifies their identity in person before submitting `identityChecked: true`. Successful redemption consumes the token, updates the claim, report, and inventory, and appends the return event in the same transaction.

- `400 INVALID_INPUT` covers malformed requests, invalid evidence format, and omitted identity confirmation.
- `401 UNAUTHENTICATED` and `403 FORBIDDEN` cover session and scope failures.
- `409 CONFLICT` covers an incompatible state, missing review checks, duplicate claims, and expired, revoked, or used pickup authorizations.
- `429 RATE_LIMITED` covers the claim submission cap.
- `500 INTERNAL` and `503 NOT_CONFIGURED` mean no recovery receipt was confirmed. After a timeout or ambiguous failure, reload the claim and custody history before retrying. A 409 on replay does not produce a new receipt.
