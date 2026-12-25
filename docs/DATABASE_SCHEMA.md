# Database
Migration: supabase/migrations/20261220183702_campusfound_foundation.sql. 13 logical tables:
- institutions; memberships (auth.users + institutional role; no user role self-assignment); campus_locations
- lost_reports; found_items; found_evidence (restricted)
- item_images; match_candidates (not directly readable by clients)
- claims; claim_evidence; verification_events
- handover_authorizations (hashed token, expiry, revocation/consumption; no client access); case_events (minimal trace)
Institution-aware composite foreign keys enforce the association of report, owner, location, candidate, claim and found inventory. Partial unique indexes prevent multiple active claims on one pair, multiple approved/returned claims for an item and multiple consumed handovers. These are guards, not a complete transactional recovery engine.
All 13 tables have RLS. Grant scoped reads; revoke direct authenticated/anon writes. Only two security-definer RPCs, with fixed search path and explicit auth.uid + active role checks, are exposed for intake. The bucket is private; no client upload/read policy yet.
No retention duration has been chosen for real data. Before pilot: agree privacy policy, purpose-limited student identifiers, staff access logging, retention/deletion schedule, incident review and appeal with the institution. Never capture government IDs, credentials or actual student records in the demo. Do not assume suspicious behavior proves fraud.

## Pending on the hosted database
`20261221072112` adds the recovery engine. `20261221210000` adds the `unverified` inventory status, `campus_locations.is_dropoff`, and `reference`, `received_at`, `received_location_id` and `storage_location` on `found_items`. It also adds staff-only photo policies and two RPCs that only the service role can call for AI suggestions.

`20261225003356` (applied on 25 December 2026) adds the private table `cf_recovery.dismissed_matches`, one row per report and item a student ruled out, the private table `cf_recovery.tips_seen`, one row per student and campus once the safety tips were closed (no time, nothing else), an index for the claim history, and the functions listed in [MIGRATION_RECONCILIATION.md](MIGRATION_RECONCILIATION.md). It changes no existing row and no existing column.
