# Dedicated development database setup
Do not use an unrelated project. Create/reuse CampusFound-specific free Supabase development project from your authenticated account. Use a unique DB password in your password manager, never commit/share it.
1. For an empty **local** database, run the migrations in filename order. For the shared `test-database` project, STOP: the foundation is already recorded under the different timestamp `20261220183702`. Do not replay it or run an unreviewed linked CLI push/reset. The local reconciliation proposal names `20261220183702_campusfound_foundation.sql` and `20261220183703_rules_matching.sql`. See `MIGRATION_RECONCILIATION.md` for the read-only reconciliation findings and proposed steps. No hosted changes have been authorized.
2. In Authentication > Users, provision synthetic test accounts (students at A, staff in A and B). Keep credentials private and test accounts in the development environment only. Do not give staff access through self-registration.
3. Prefer `supabase/seed/demo_seed.sql` (idempotent; adds campus locations, 7 fictional found items with private evidence, and one open report for student A that matches the headphones). Replace the four placeholders in its DECLARE block once. Or run the seed SQL below after replacing UUID placeholders with the actual synthetic auth user IDs. Never run on an unrelated or production DB. Repeat only after checking existing rows:
```sql
insert into public.institutions(id,name) values
 ('11111111-1111-4111-8111-111111111111','Demo Campus A'),
 ('22222222-2222-4222-8222-222222222222','Demo Campus B');
-- Replace each placeholder with the corresponding synthetic auth.users id.
insert into public.memberships(institution_id,user_id,role) values
 ('11111111-1111-4111-8111-111111111111','<STUDENT_A_UUID>','student'),
 ('11111111-1111-4111-8111-111111111111','<OTHER_STUDENT_A_UUID>','student'),
 ('11111111-1111-4111-8111-111111111111','<STAFF_A_UUID>','staff'),
 ('22222222-2222-4222-8222-222222222222','<STAFF_B_UUID>','staff');
```
4. Copy .env.example to .env.local; fill in the project's public URL and public anon/publishable key locally. No service-role key required for foundation. Disable unexpected self-service signup for controlled demo provisioning. Never share passwords/API keys in chat or Git.
5. npm ci; npm run dev; sign in at /auth/sign-in; GET /api/me. Exercise the implemented routes using the contracts and synthetic values; verify cross-user/campus privacy.
6. On Vercel, set these variables only in the CampusFound preview project/environment. Never expose other projects' credentials. Actual live tests remain required.
