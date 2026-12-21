-- Synthetic demo data for the dedicated test-database project ONLY. Idempotent (safe to re-run).
-- 1) Create 4 synthetic users in Supabase Auth (Dashboard > Authentication > Add user):
--    student.a@, student2.a@, staff.a@, staff.b@ (use a fake domain, e.g. example.edu, for dev).
-- 2) Replace the four <...> placeholders in the DECLARE block below (one place each) with their
--    auth.users ids, then run the whole file in the SQL editor.
-- All descriptions and evidence are fictional. Dates are relative to now() so matching windows
-- (60-day loss window, 14-day time decay) work whenever the seed is run.
begin;
do $$
declare
 v_student   uuid := '<STUDENT_A_UUID>';
 v_student2  uuid := '<OTHER_STUDENT_A_UUID>';
 v_staff     uuid := '<STAFF_A_UUID>';
 v_staff_b   uuid := '<STAFF_B_UUID>';
 A constant uuid := '11111111-1111-4111-8111-111111111111';
 B constant uuid := '22222222-2222-4222-8222-222222222222';
 loc_lib uuid; loc_union uuid; loc_eng uuid; loc_rec uuid; loc_shuttle uuid;
begin
 insert into public.institutions(id,name) values (A,'Demo Campus A'),(B,'Demo Campus B')
 on conflict (id) do nothing;

 insert into public.campus_locations(institution_id,name) values
  (A,'Main Library'),(A,'Student Union'),(A,'Engineering Building'),(A,'Recreation Center'),(A,'Campus Shuttle'),(B,'Central Hall')
 on conflict (institution_id,name) do nothing;
 -- Desks that may receive drop-offs. Needs the 20261221210000 migration.
 update public.campus_locations set is_dropoff=true where institution_id=A and name in ('Main Library','Student Union');
 select id into loc_lib     from public.campus_locations where institution_id=A and name='Main Library';
 select id into loc_union   from public.campus_locations where institution_id=A and name='Student Union';
 select id into loc_eng     from public.campus_locations where institution_id=A and name='Engineering Building';
 select id into loc_rec     from public.campus_locations where institution_id=A and name='Recreation Center';
 select id into loc_shuttle from public.campus_locations where institution_id=A and name='Campus Shuttle';

 insert into public.memberships(institution_id,user_id,role) values
  (A,v_student,'student'),(A,v_student2,'student'),(A,v_staff,'staff'),(B,v_staff_b,'staff')
 on conflict (institution_id,user_id) do nothing;

 -- Found inventory at Campus A (registered by staff A). Public descriptions avoid identifying
 -- details on purpose; those live only in found_evidence, which students can never read.
 insert into public.found_items(id,institution_id,registered_by,category,description,color,location_id,occurred_at) values
  ('a0000000-0000-4000-8000-000000000001',A,v_staff,'electronics','Over-ear wireless headphones in a soft case','silver',loc_lib,now()-interval '2 days'),
  ('a0000000-0000-4000-8000-000000000002',A,v_staff,'bags','Backpack with laptop sleeve and water bottle pocket','black',loc_eng,now()-interval '1 day'),
  ('a0000000-0000-4000-8000-000000000003',A,v_staff,'wallets','Bifold leather wallet','brown',loc_union,now()-interval '3 days'),
  ('a0000000-0000-4000-8000-000000000004',A,v_staff,'keys','Key ring with three keys and a small carabiner','blue',loc_rec,now()-interval '4 days'),
  ('a0000000-0000-4000-8000-000000000005',A,v_staff,'bottles','Insulated steel water bottle with stickers','green',loc_rec,now()-interval '1 day'),
  ('a0000000-0000-4000-8000-000000000006',A,v_staff,'electronics','Graphing calculator','black',loc_eng,now()-interval '5 days'),
  ('a0000000-0000-4000-8000-000000000007',A,v_staff,'clothing','Hooded sweatshirt, size medium','gray',loc_shuttle,now()-interval '2 days')
 on conflict (id) do nothing;
 insert into public.found_evidence(institution_id,item_id,identifying_detail,custody_note) values
  (A,'a0000000-0000-4000-8000-000000000001','Fictional: initials "J.R." scratched inside the left ear cup','Front desk drawer 2'),
  (A,'a0000000-0000-4000-8000-000000000002','Fictional: orange luggage tag shaped like a fox','Shelf B'),
  (A,'a0000000-0000-4000-8000-000000000003','Fictional: library card for "Demo Student", torn corner','Safe'),
  (A,'a0000000-0000-4000-8000-000000000004','Fictional: one key stamped "DO NOT DUPLICATE 14"','Key box'),
  (A,'a0000000-0000-4000-8000-000000000005','Fictional: sticker of a cartoon cactus near the lid','Shelf C'),
  (A,'a0000000-0000-4000-8000-000000000006','Fictional: name label "M. Demo" on battery cover','Front desk drawer 1'),
  (A,'a0000000-0000-4000-8000-000000000007','Fictional: paint stain on right cuff','Bin 3')
 on conflict (item_id) do nothing;

 -- One open report for student A that the rules engine should match to item 1.
 insert into public.lost_reports(id,institution_id,owner_id,category,description,color,location_id,occurred_at) values
  ('b0000000-0000-4000-8000-000000000001',A,v_student,'electronics','Lost my wireless headphones, over-ear, in a case','silver',loc_lib,now()-interval '3 days')
 on conflict (id) do nothing;

 insert into public.case_events(institution_id,actor_id,entity_kind,entity_id,event_kind)
 select A,v_staff,'item',f.id,'found_registered' from public.found_items f
 where f.id::text like 'a0000000-%' and not exists(select 1 from public.case_events e where e.entity_id=f.id);
 insert into public.case_events(institution_id,actor_id,entity_kind,entity_id,event_kind)
 select A,v_student,'report',l.id,'lost_reported' from public.lost_reports l
 where l.id='b0000000-0000-4000-8000-000000000001' and not exists(select 1 from public.case_events e where e.entity_id=l.id);
end $$;
commit;
