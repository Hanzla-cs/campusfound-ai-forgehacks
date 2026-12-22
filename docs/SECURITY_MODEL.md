# Security model (Phase 1)
- Authentication is not ownership or privilege. Supabase getUser verifies signed-in identity; active database membership checks scope.
- Student can create/see own lost reports; staff/admin can register and view institutional inventory. Staff-only private evidence; no unrestricted public listing. Read policies are narrowly scoped; direct client writes denied. The session API returns own UUID and active memberships, not secrets.
- Security-definer RPCs hard-code actor from auth.uid, validate role and input constraints, and create audit events atomically. No arbitrary SQL/model actions.
- Claim/candidate writes, status transitions, QR issuance and handover are deliberately not exposed yet. Authorization schema guards alone do NOT certify these future features.
- Never expose private evidence in logs, model input, public media or student-facing projection. No plaintext tokens in storage. No detention/automatic guilt based on similarity, suspicious patterns or unsuccessful claims. Human review, documentation and university procedures govern responses.
- Secure private storage bucket has no object access granted yet. Deployment must verify existing policies do not make objects public.
- Tests run with embedded PostgreSQL + synthetic auth stub, not live Supabase. Live independent sessions, direct REST/RPC requests, revocation, two institutions, storage permissions and concurrent release still required.

## Recovery engine and drop-off (local, pending deployment)
- Claims, reviews, pickup codes and handover are now exposed only through transactional RPCs. This supersedes the Phase 1 statement above.
- `SUPABASE_SERVICE_ROLE_KEY` is optional, server-only, and used for two matching RPCs. It bypasses RLS, so it must not be used elsewhere.
- Staff do not see the claimant's name in the claim detail. The in-person identity check relies on the pickup code and the desk's own procedure.
- The app redraws photos in the browser, which removes EXIF metadata. The API does not check this, so a direct upload can keep it.
- A student's match photo is held in memory for one search and never stored. With `CF_AI_MATCHING=on`, it and the desk's first photo of each compared item are sent to Cohere. Students never receive desk photos or their paths.
- Use synthetic items only while a Cohere trial key is configured. See [LIVE_AI_VALIDATION.md](LIVE_AI_VALIDATION.md).
- There is no way yet to reject or dispose of a mistaken deposit. It stays `unverified`, which keeps it out of matching and collection.
