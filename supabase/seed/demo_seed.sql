-- Synthetic demo data for the dedicated test-database project ONLY. Idempotent.
-- 1) Create 4 synthetic users in Supabase Auth (Dashboard > Authentication > Add user):
--    student.a@, student2.a@, staff.a@, staff.b@ (use a fake domain you control, e.g. example.edu is fine for dev).
-- 2) Replace the four <...> placeholders below with their auth.users ids, then run in the SQL editor.
begin;
insert into public.institutions(id,name) values
 ('11111111-1111-4111-8111-111111111111','Demo Campus A'),
 ('22222222-2222-4222-8222-222222222222','Demo Campus B')
on conflict (id) do nothing;

insert into public.campus_locations(institution_id,name) values
 ('11111111-1111-4111-8111-111111111111','Main Library'),
 ('11111111-1111-4111-8111-111111111111','Student Union'),
 ('11111111-1111-4111-8111-111111111111','Engineering Building'),
 ('11111111-1111-4111-8111-111111111111','Recreation Center'),
 ('11111111-1111-4111-8111-111111111111','Campus Shuttle'),
 ('22222222-2222-4222-8222-222222222222','Central Hall')
on conflict (institution_id,name) do nothing;

insert into public.memberships(institution_id,user_id,role) values
 ('11111111-1111-4111-8111-111111111111','<STUDENT_A_UUID>','student'),
 ('11111111-1111-4111-8111-111111111111','<OTHER_STUDENT_A_UUID>','student'),
 ('11111111-1111-4111-8111-111111111111','<STAFF_A_UUID>','staff'),
 ('22222222-2222-4222-8222-222222222222','<STAFF_B_UUID>','staff')
on conflict (institution_id,user_id) do nothing;
commit;
