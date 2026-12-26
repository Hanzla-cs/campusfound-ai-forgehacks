# Database
Ten migrations are applied to the test database. They are listed in [release evidence](RELEASE_EVIDENCE.md).

## Foundation
Migration: supabase/migrations/20261220183702_campusfound_foundation.sql. 13 logical tables:
- institutions; memberships (auth.users + institutional role; no user role self-assignment); campus_locations
- lost_reports; found_items; found_evidence (restricted)
- item_images; match_candidates (not directly readable by clients)
- claims; claim_evidence; verification_events
- handover_authorizations (hashed token, expiry, revocation/consumption; no client access); case_events (minimal trace)
Institution-aware composite foreign keys enforce the association of report, owner, location, candidate, claim and found inventory. Partial unique indexes prevent multiple active claims on one pair, multiple approved/returned claims for an item and multiple consumed handovers. The transactional recovery functions came in later migrations.
All 13 tables have RLS. Grant scoped reads; revoke direct authenticated/anon writes. The foundation exposes two security-definer RPCs for intake, with a fixed search path and explicit auth.uid and active role checks. Later migrations add the recovery RPCs in the same way. The photo bucket is private.
No retention duration has been chosen for real data. Before pilot: agree privacy policy, purpose-limited student identifiers, staff access logging, retention/deletion schedule, incident review and appeal with the institution. Never capture government IDs, credentials or actual student records in the demo. Do not assume suspicious behavior proves fraud.

## Added later
`20261221072112` adds the recovery engine. `20261221210000` adds the `unverified` inventory status, `campus_locations.is_dropoff`, and `reference`, `received_at`, `received_location_id` and `storage_location` on `found_items`. It also adds staff-only photo policies and two RPCs that only the service role can call for AI suggestions.

`20261225003356` (applied on 25 December 2026) adds the private table `cf_recovery.dismissed_matches`, one row per report and item a student ruled out, the private table `cf_recovery.tips_seen`, one row per student and campus once the safety tips were closed (no time, nothing else), an index for the claim history, and the functions in that file. It changes no existing row and no existing column.

`20261226022935` (applied on 26 December 2026) makes every item that two students claim need two staff members. It replaces three functions, and adds three private functions and two triggers on `handover_authorizations`, so that no pass can be written or used when the approval lacks its second person. It changes no existing row.

`supabase/pending/20261224080000_require_request_key.sql` is not applied.
