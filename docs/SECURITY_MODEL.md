# Security model
The first section describes the foundation of December 20. The second one describes the final release and applies where the two differ.

## Foundation (Phase 1)
- Authentication is not ownership or privilege. Supabase getUser verifies signed-in identity; active database membership checks scope.
- Student can create/see own lost reports; staff/admin can register and view institutional inventory. Staff-only private evidence; no unrestricted public listing. Read policies are narrowly scoped; direct client writes denied. The session API returns own UUID and active memberships, not secrets.
- Security-definer RPCs hard-code actor from auth.uid, validate role and input constraints, and create audit events atomically. No arbitrary SQL/model actions.
- Claim/candidate writes, status transitions, QR issuance and handover were deliberately not exposed at this stage. They were added later, with their own checks and tests: see the next section.
- Never expose private evidence in logs, model input, public media or student-facing projection. No plaintext tokens in storage. No detention/automatic guilt based on similarity, suspicious patterns or unsuccessful claims. Human review, documentation and university procedures govern responses.
- Secure private storage bucket has no object access granted yet. Deployment must verify existing policies do not make objects public.
- Tests run with embedded PostgreSQL + synthetic auth stub, not live Supabase. Live independent sessions, direct REST/RPC requests, revocation, two institutions, storage permissions and concurrent release still required.

## Recovery engine and drop-off (final release)
- Claims, reviews, pickup codes and handover are now exposed only through transactional RPCs. This supersedes the Phase 1 statement above.
- `SUPABASE_SERVICE_ROLE_KEY` is optional, server-only, and used for two matching RPCs. It bypasses RLS, so it must not be used elsewhere.
- Staff see the claimant's account email only with a working pickup code, at handover. The database holds no names, so the desk still has to compare the ID with that account.
- Hidden item details can be read only through the claim detail, one claim at a time. No API role can read `found_evidence` directly.
- The server decodes every photo and writes it again as a JPEG of at most 1600 px. Damaged files are refused and EXIF metadata is dropped, also for direct uploads.
- When the sign-in service does not answer within 5 seconds, requests get `503 UNAVAILABLE`. An outage is never shown as a wrong password or a lost session.
- A student's match photo is held in memory for one search and never stored. With `CF_AI_MATCHING=on`, it and the desk's first photo of each compared item are sent to Cohere. Students never receive desk photos or their paths.
- Use synthetic items only while a Cohere trial key is configured. See [LIVE_AI_VALIDATION.md](LIVE_AI_VALIDATION.md).
- There is no way yet to reject or dispose of a mistaken deposit. It stays `unverified`, which keeps it out of matching and collection.
- One person cannot both write an item’s hidden detail and decide alone that a claim matches it, except for bottles and stationery that only one student claims. The database enforces this. It does not stop two staff members working together, someone who registers a valuable item under a cheaper category, or someone who only took a drop-off in and saw it.
- An item that two students claim always needs two staff members, whatever its category. A rejected rival still counts, so rejecting it first is no way around the rule. Only a claim its own student took back stops counting. The database enforces this since `20261226022935`.
- A person's first check counts only until they check another claim for the same item. Nobody can vouch for two owners.
- The database refuses to write or use a pickup pass when the approval lacks its second person, also for approvals older than the rule and for the server's own key.
- Taking an approval back returns the claims it closed to the queue, with the proof they had. Nobody is approved in their place. Claims whose proof was judged stay rejected until staff reopen them.
- The database does not compare the two proofs. It asks for a second person, and the page shows both the proof and the desk's record. Two people can still be wrong together. A student who claims other people's items on purpose can make them slower to return, within the limit of five claims a day.
- A campus with one staff member can't release a contested or valuable item.
- The claim history, case timeline and period numbers are for staff of the claim's own institution. The database checks this again behind each route. None of them returns proof or the hidden detail. The timeline shows the sign-in address of staff to staff only.
- A student who already claimed an item learns only that their own earlier claim exists and its status, which they could see before.
- `cf_recovery.dismissed_matches` and `cf_recovery.tips_seen` can be read or written by nobody directly, only through the functions for the report's owner and for the signed-in student.
- The safety tips ask for nothing and save only that this student closed them.
