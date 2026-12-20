# Security model (Phase 1)
- Authentication is not ownership or privilege. Supabase getUser verifies signed-in identity; active database membership checks scope.
- Student can create/see own lost reports; staff/admin can register and view institutional inventory. Staff-only private evidence; no unrestricted public listing. Read policies are narrowly scoped; direct client writes denied. The session API returns own UUID and active memberships, not secrets.
- Security-definer RPCs hard-code actor from auth.uid, validate role and input constraints, and create audit events atomically. No arbitrary SQL/model actions.
- Claim/candidate writes, status transitions, QR issuance and handover are deliberately not exposed yet. Authorization schema guards alone do NOT certify these future features.
- Never expose private evidence in logs, model input, public media or student-facing projection. No plaintext tokens in storage. No detention/automatic guilt based on similarity, suspicious patterns or unsuccessful claims. Human review, documentation and university procedures govern responses.
- Secure private storage bucket has no object access granted yet. Deployment must verify existing policies do not make objects public.
- Tests run with embedded PostgreSQL + synthetic auth stub, not live Supabase. Live independent sessions, direct REST/RPC requests, revocation, two institutions, storage permissions and concurrent release still required.
