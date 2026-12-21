# CampusFound API contract v1 — Phase 1
Keep shared types in `src/types/contracts.ts`; the matching engine interface is `src/features/matching/contract.ts`.
All endpoints are same-origin, JSON, session-authenticated. Response envelope: `{data:T,error:null}` or `{data:null,error:{code,message}}`. Errors: 400 invalid input, 401 unauthenticated, 403 unauthorized, 404 unavailable resource, 409 conflict, 429 report rate limit, 503 not configured, 500 unexpected server failure. Never send raw SQL/provider errors.
Institution context is explicit in a request and checked against an active membership on the server and in PostgreSQL. No client-supplied user ID, role, status, score or decision actor is trusted. Use UUIDs, ISO-8601 timestamps with offset, category enum, capped text lengths. Mutations do not auto-retry; clients disable duplicate submissions. Status-changing endpoints must be transactional and idempotent before release.

| Method and route | Access | Request | Successful response | Phase 1 scope |
|---|---|---|---|---|
| GET /api/me | signed in | none | user id, memberships (institution, role) | implemented |
| GET /api/reports?institutionId=UUID | student, own | institution | ReportSummary[] | implemented |
| POST /api/reports | student | LostReportInput | 201 ReportSummary | implemented |
| GET /api/reports/:id?institutionId=UUID | student, own | institution | ReportSummary (404 when unavailable) | local integration proposal |
| GET /api/inventory?institutionId=UUID | staff/admin | institution | InventorySummary[] (safe projection) | implemented |
| POST /api/inventory | staff/admin | FoundItemInput incl. restricted detail | 201 InventorySummary (never echo evidence) | implemented |
| GET /api/locations?institutionId=UUID | any member | institution | {id,name}[] | implemented |
| POST /api/reports/:id/matches | student, owns report | {institutionId} | 200 RulesMatchResult | implemented locally (rules_only; 0002 required) |
| GET /api/reports/:id/matches?institutionId=UUID | owner student or scoped staff | institution | Candidate[] | implemented locally; 0002 required |
| POST /api/claims | student, owns report/candidate | ClaimInput | 201 claim id/status | planned |
| GET /api/claims?institutionId=UUID | student, own | institution | safe claim list | planned |
| GET /api/staff/claims?institutionId=UUID | staff/admin | institution | scoped claim queue | planned |
| GET /api/staff/claims/:id?institutionId=UUID | staff/admin | institution | restricted case detail | planned |
| POST /api/staff/claims/:id/decision | staff/admin | DecisionInput | decision status (409 concurrent conflict) | planned |
| POST /api/staff/claims/:id/pickup | staff/admin | institutionId | authorization id, expiry; token shown only to proper student | planned |
| POST /api/staff/handover | staff/admin | institutionId, token | returned status/idempotent receipt | planned |
| GET /api/cases/:id/events?institutionId=UUID | owner or scoped staff | institution | permitted event list | planned |
| POST /api/items/:id/image | authorized owner/staff | bounded image file; no IDs/documents | private image reference | planned |

Examples (synthetic only):
```json
{"institutionId":"11111111-1111-4111-8111-111111111111","category":"electronics","description":"Silver over-ear headphones","color":"silver","locationId":null,"occurredAt":"2026-12-20T16:00:00Z"}
```
Found inventory uses the same shape plus `privateEvidence` (3–1000 chars), optional `custodyNote`. UI must never display those fields in student routes, query strings, logs, model inputs or API success envelopes.
Report creation returns `{data:{id,institution_id,category,description,color,location_id,occurred_at,status,created_at},error:null}`. Report status: open, claim_pending, resolved, closed. Inventory status: available, reserved, returned. Claim status: submitted, approved, rejected, returned, withdrawn.

AI: operate on at most institution-scoped eligible inventory, no IDs of people or confidential evidence. Keep images private; only approved public-safe image input may be processed. Rank up to three, return method and version, score 0–1 as similarity not ownership probability, and factual reasons. No-match and unavailable must be explicit. Only core server can persist a candidate or authorize a later transition. Do not invent scores; rules_only is explicitly labeled. The matching interface accepts opaque item IDs, not user IDs.

Planned endpoints DO NOT exist yet; UI may develop against explicitly labeled synthetic fixtures. No fake 200 responses or silently mocked production mode.

## Rules-only matching (rules-v1)
Scoring runs in PostgreSQL (`cf_run_rules_match`), so clients cannot submit scores. Same category is required; then 0.30 base + 0.30 description word overlap + 0.15 color + 0.10 location + 0.15 time proximity (14-day decay). Items found over 1 day before or over 60 days after the loss are excluded. At least one description token must overlap and score must be at least 0.45; top 3 kept with factual reasons. A loss can be reported up to 60 days previously (and at most one day in the future); no more than 10 reports per student per institution per rolling 24h. The local-only 0002 changes serialize creation per membership and matching per report. Re-running replaces candidates unless a claim already references them (409). AI ranking will persist through a server-only path and keep rules_only as the labeled fallback.


## Live adapter readiness
The location, student report and staff intake routes are based on the foundation. The rules routes require the reviewed 0002 migration; until it is deployed a missing RPC returns HTTP 503 / NOT_CONFIGURED in the integration proposal, never a successful no-match response. GET matches returns persisted rows only and MUST NOT run matching; an empty array alone does not establish that matching was ever run. POST matches is an explicit owner action; a successful no-match uses state "no_match". A repeat POST may replace candidate IDs until a claim exists. Never run POST automatically on load, focus or background refresh. No automatic retry of POST. For status/change errors display the saved report and a clear retry action. Never use match scores as proof of ownership.

The date limit and rate limit are enforced by 0002, not by the currently deployed foundation. Results are limited to 100 recent rows for the report and inventory list; use the proposed direct report GET for detail views rather than searching the first 100. No staff-wide suggestion list, student found-item intake, photo upload, claims, verification, QR or analytics has been implemented by this integration.
