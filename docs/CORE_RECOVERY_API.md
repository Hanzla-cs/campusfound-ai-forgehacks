# Core recovery API

The student PWA and staff dashboard share the Zod contracts in [src/types/recovery.ts](../src/types/recovery.ts). Requests use the existing same-origin Supabase session cookie. JSON responses use `{ data, error }` and `Cache-Control: no-store`. Resolve the active institution from `GET /api/me`. Send JSON bodies only to the same origin.

| Method and path | Who can use it | Request and success |
| --- | --- | --- |
| `GET /api/recovery/claims?institutionId=…&status=…` | Active student, staff, institution admin | Optional status filter. Students see their own claims. Staff see claims in their institution. Returns the latest 100 safe summaries. |
| `POST /api/recovery/claims` | Student | `{ institutionId, reportId, candidateId, privateEvidence: { details, context?, provenance? } }`. Returns `201 { id, status: "submitted" }`. |
| `GET /api/recovery/claims/:id?institutionId=…` | Staff or institution admin | Returns scoped evidence for both sides, current flags, verification history, and custody events. |
| `POST /api/recovery/claims/:id/actions` | Depends on action | Send `institutionId` and an action from the table below. |
| `POST /api/recovery/pickup/redeem` | Staff or institution admin | `{ institutionId, token, identityChecked: true }`. Returns the committed receipt with `claim_id`, `report_id`, `item_id`, and `returned_at`. |
| `POST /api/reports/:id/close` | Student who owns the report | `{ institutionId }`. Returns `{ status: "closed" }` for an open report. |
| `GET /api/recovery/analytics?institutionId=…` | Staff or institution admin | Returns open reports, submitted claims, approved claims awaiting pickup, completed recoveries, and median seconds from report creation to successful handover. The median is `null` when no handover exists. Counts are current across the institution. |

| Action | Who | Additional fields and success |
| --- | --- | --- |
| `verify` | Staff or institution admin | `checks` array. Records the actor's attestation and returns `{ status: "submitted" }`. |
| `approve` | Staff or institution admin | `checks` array. Returns `{ status: "approved" }` after ownership approval and item reservation commit. |
| `reject` | Staff or institution admin | `reason` is `evidence_mismatch`, `insufficient_evidence`, or `invalid_claim`. Returns `{ status: "rejected" }`. |
| `withdraw` | Student who submitted the claim | Returns `{ status: "withdrawn" }` for a submitted claim. |
| `revoke` | Staff or institution admin | Revokes an approved claim and any outstanding collection authorization. Returns `{ status: "rejected" }`. |
| `issue_pickup` | Student who owns the approved claim | Returns `201 { token, expires_at }`. A new token invalidates the previous one. |

## Evidence and review

| Risk | Categories | Student evidence | Approval checks |
| --- | --- | --- | --- |
| Low | Bottles, stationery | Distinguishing details | `details_match` |
| Medium | Bags, clothing | Details and contextual facts | `details_match`, `context_match` |
| High | Electronics, wallets, keys, other | Details, context, and a description of proof of ownership | `details_match`, `context_match`, `provenance_verified`, plus independent verification |

Use `RecoveryRiskByCategory` to guide the form. The database sets risk from the actual found item and checks the required fields. The detail form accepts 8–1000 characters, context 10–1000, and provenance 15–1000. Collect a description of the proof. Keep ID numbers, account credentials, key cuts, and copies of identity documents out of the form.

The staff detail includes `competing_claim` and `duplicate_evidence` flags. Either requires `conflict_resolved`, and duplicate evidence also requires independent verification. Before approving a high-risk or duplicate-evidence claim, a different active staff member must submit `verify` with the required checks. An intervening change in the flags, or a newer competing claim, requires a new attestation. The approving reviewer must submit their own check results. A reviewer cannot approve their own claim.

A student may have one active claim per report and cannot submit again for the same found item through another report. The daily limit is five claims per institution. Competing students may submit claims for the same available item. A successful approval rejects its outstanding competitors and reopens their reports. If that approval is later revoked, those competitors may claim the item again. Rejection, withdrawal, and revoked approval also reopen the affected report. Reports with claim history retain their original match candidates for audit and can use other saved candidates. The rules matching RPC guards against replacing referenced candidates.

## Collection and failures

Encode only the returned token as a QR payload. Display it to the approved claimant and clear it from the UI when it expires or is replaced. It is valid for ten minutes. Keep tokens and ownership evidence out of URLs, analytics, logs, caches, matching providers, and crash reports. A staff member other than the claimant verifies their identity in person before submitting `identityChecked: true`. Successful redemption consumes the token, updates the claim, report, and inventory, and appends the return event in the same transaction.

- `400 INVALID_INPUT` covers malformed requests, invalid evidence format, and omitted identity confirmation.
- `401 UNAUTHENTICATED` and `403 FORBIDDEN` cover session and scope failures.
- `409 CONFLICT` covers an incompatible state, missing review checks, duplicate claims, and expired, revoked, or used pickup authorizations.
- `429 RATE_LIMITED` covers the claim submission cap.
- `500 INTERNAL` and `503 NOT_CONFIGURED` mean no recovery receipt was confirmed. After a timeout or ambiguous failure, reload the claim and custody history before retrying. A 409 on replay does not produce a new receipt.
