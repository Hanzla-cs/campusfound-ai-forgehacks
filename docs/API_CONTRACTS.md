# CampusFound API contract v1 — Foundation
Keep shared types in `src/types/contracts.ts`; the matching engine interface is `src/features/matching/contract.ts`.
The local recovery branch adds [claims, verification, collection, custody, and analytics contracts](CORE_RECOVERY_API.md). Use that document and `src/types/recovery.ts` for recovery integration.
All endpoints are same-origin, JSON, session-authenticated. Response envelope: `{data:T,error:null}` or `{data:null,error:{code,message}}`. Errors: 400 invalid input, 401 unauthenticated, 403 unauthorized, 404 unavailable resource, 409 conflict, 429 report rate limit, 422 `REPORT_TOO_VAGUE` for a photo search whose report names nothing specific, 503 not configured or `UNAVAILABLE` when the sign-in service does not answer, 500 unexpected server failure. Never send raw SQL/provider errors.
Institution context is explicit in a request and checked against an active membership on the server and in PostgreSQL. No client-supplied user ID, role, status, score or decision actor is trusted. Use UUIDs, ISO-8601 timestamps with offset, category enum, capped text lengths. Mutations do not auto-retry; clients disable duplicate submissions. Status-changing endpoints must be transactional and idempotent before release.

| Method and route | Access | Request | Successful response | Phase 1 scope |
|---|---|---|---|---|
| GET /api/me | signed in | none | user id, memberships (institution, role) | implemented |
| GET /api/reports?institutionId=UUID | student, own | institution | ReportSummary[] | implemented |
| POST /api/reports | student | LostReportInput | 201 ReportSummary | implemented |
| GET /api/reports/:id?institutionId=UUID | student, own | institution | ReportSummary (404 when unavailable) | local integration proposal |
| GET /api/inventory?institutionId=UUID | staff/admin | institution | InventorySummary[] (safe projection) | implemented |
| GET /api/inventory?institutionId=UUID&status=unverified | staff/admin | institution | Drop-offs to check, longest wait first | implemented |
| GET /api/inventory/:id?institutionId=UUID | staff/admin | institution | InventorySummary, 404 when missing | implemented |
| POST /api/inventory | staff/admin | FoundItemInput incl. restricted detail | 201 InventorySummary (never echo evidence) | implemented |
| GET /api/locations?institutionId=UUID | any member | institution | {id,name}[] | implemented |
| POST /api/reports/:id/matches | student, owns report | {institutionId} | 200 MatchRunResult | implemented; AI method only when an engine is connected |
| GET /api/reports/:id/matches?institutionId=UUID | owner student or scoped staff | institution | Candidate[] | implemented locally; 0002 required |
| Quick Drop-off and staff item photos | staff/admin | see [INTEGRATION_CONTRACTS.md](INTEGRATION_CONTRACTS.md) | see link | implemented; API not deployed |
| Photo for one match search | student owner | raw image, up to 4 MB | see [INTEGRATION_CONTRACTS.md](INTEGRATION_CONTRACTS.md) | implemented, off by default; the photo is not stored |

Examples (synthetic only):
```json
{"institutionId":"11111111-1111-4111-8111-111111111111","category":"electronics","description":"Silver over-ear headphones","color":"silver","locationId":null,"occurredAt":"2026-12-20T16:00:00Z"}
```
Found inventory uses the same shape plus `privateEvidence` (3–1000 chars), optional `custodyNote`. UI must never display those fields in student routes, query strings, logs, model inputs or API success envelopes.
Report creation returns `{data:{id,institution_id,category,description,color,location_id,occurred_at,status,created_at},error:null}`. Report status: open, claim_pending, resolved, closed. Inventory status: unverified, available, reserved, returned. Claim status: submitted, approved, rejected, returned, withdrawn.

AI: operate on at most institution-scoped eligible inventory, no IDs of people or confidential evidence. Keep images private; only approved public-safe image input may be processed. Rank up to three, return method and version, score 0–1 as similarity not ownership probability, and factual reasons. No-match and unavailable must be explicit. Only core server can persist a candidate or authorize a later transition. Do not invent scores; rules_only is explicitly labeled. The matching interface accepts opaque item IDs, not user IDs.

Planned endpoints DO NOT exist yet; UI may develop against explicitly labeled synthetic fixtures. No fake 200 responses or silently mocked production mode.

## Rules-only matching (rules-v2)
Scoring runs in PostgreSQL (`cf_run_rules_match`), so clients cannot submit scores. Same category is required; then 0.30 base + 0.30 description word overlap + 0.15 color + 0.10 location + 0.15 time proximity (14-day decay). Items found over 1 day before or over 60 days after the loss are excluded. Two specific shared words are required, or one plus the same colour or location; words that restate the category, a colour or filler do not count. Overlap must be at least 0.2 and score at least 0.45; top 3 kept with factual reasons. A different named maker always refuses an item, two contradicting colors always refuse it (the item's own, or a part both sides name, such as the zipper), and one refuses it unless at least half of the words match (since `20261225003356`). A loss can be reported up to 60 days previously (and at most one day in the future); no more than 10 reports per student per institution per rolling 24h. The local-only 0002 changes serialize creation per membership and matching per report. Re-running replaces candidates unless a claim already references them (409). AI ranking will persist through a server-only path and keep rules_only as the labeled fallback.


## Live adapter readiness
POST /api/reports, /api/inventory, /api/inventory/quick-intake and /api/recovery/claims need an `Idempotency-Key` header (a UUID). Send the same key with every retry of the same form: the first answer is given again and nothing is saved twice. The same key with other details returns 409 / ALREADY_SAVED. A missing key returns 400. The same photo sent twice to one item is stored once.

The location, student report and staff intake routes are based on the foundation. The rules routes require the reviewed 0002 migration; until it is deployed a missing RPC returns HTTP 503 / NOT_CONFIGURED in the integration proposal, never a successful no-match response. GET matches returns persisted rows only and MUST NOT run matching; an empty array alone does not establish that matching was ever run. POST matches is an explicit owner action; a successful no-match uses state "no_match". A repeat POST may replace candidate IDs until a claim exists. Never run POST automatically on load, focus or background refresh. No automatic retry of POST. For status/change errors display the saved report and a clear retry action. Never use match scores as proof of ownership.

The date and report-rate limits are enforced by the rules migration, which is applied on test-database. Report and inventory lists return up to 100 recent rows. Use the direct report GET for detail views. Staff-wide suggestions, student found-item intake, and photo upload remain outside the foundation contract.
