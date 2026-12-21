-- Hardens the recovery engine and rules matching, adds Quick Drop-off, and adds the server-only
-- path for AI candidates. Forward-only: earlier migrations stay byte-for-byte unchanged.
begin;

-- 1. Event times ------------------------------------------------------------------------------
-- now() is fixed when a transaction starts, so a request that waited on the campus lock could be
-- stamped earlier than one that committed before it. Ordering decides which attestations count.
create function cf_recovery.stamp() returns trigger language plpgsql set search_path = '' as $$
begin
  new.created_at := clock_timestamp();
  return new;
end $$;
create trigger cf_claims_stamp before insert on public.claims
  for each row execute function cf_recovery.stamp();
create trigger cf_verification_events_stamp before insert on public.verification_events
  for each row execute function cf_recovery.stamp();
create trigger cf_case_events_stamp before insert on public.case_events
  for each row execute function cf_recovery.stamp();

-- 2. Claims -----------------------------------------------------------------------------------
-- cf_submit_claim enforces one claim per person and item under the campus lock, with one exception
-- this index cannot express. cf_one_active_claim_per_report still blocks parallel claims.
drop index public.cf_one_claim_per_report_item;

create or replace function public.cf_submit_claim(p_institution_id uuid, p_report_id uuid, p_candidate_id uuid,
  p_details text, p_context text default null, p_provenance text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor_id uuid := cf_recovery.actor(p_institution_id, array['student']::public.cf_role[]);
  report_state public.cf_report_status;
  item public.found_items%rowtype;
  level public.cf_recovery_risk;
  claim_id uuid;
begin
  perform cf_recovery.lock_campus(p_institution_id);
  select status into report_state from public.lost_reports
    where institution_id = p_institution_id and id = p_report_id and owner_id = actor_id for update;
  if not found then raise exception 'Report unavailable' using errcode = '42501'; end if;
  if report_state <> 'open' then raise exception 'Report cannot accept a claim' using errcode = 'CF409'; end if;

  select f.* into item from public.match_candidates m
  join public.found_items f on (f.institution_id, f.id) = (m.institution_id, m.found_item_id)
  where m.institution_id = p_institution_id and m.report_id = p_report_id and m.id = p_candidate_id;
  if not found then raise exception 'Candidate unavailable' using errcode = '42501'; end if;
  if item.status <> 'available' then raise exception 'Item unavailable' using errcode = 'CF409'; end if;
  -- A claim closed only because someone else's was approved was never judged on its merits.
  -- If that approval is later revoked, its owner must be able to claim again.
  if exists (select from public.claims c where c.institution_id = p_institution_id
     and c.found_item_id = item.id and c.claimant_id = actor_id
     and not (c.status = 'rejected' and exists (select from public.verification_events v
       where v.claim_id = c.id and v.reason_code = 'item_reserved_elsewhere'))) then
    raise exception 'Duplicate claim' using errcode = 'CF409';
  end if;
  if (select count(*) from public.claims where institution_id = p_institution_id
      and claimant_id = actor_id and created_at > clock_timestamp() - interval '1 day') >= 5 then
    raise exception 'Claim limit reached' using errcode = 'CF429';
  end if;
  level := cf_recovery.risk_for(item.category);
  if coalesce(length(btrim(p_details)), 0) not between 8 and 1000
      or (level in ('medium', 'high') and p_context is null)
      or (level = 'high' and p_provenance is null) then
    raise exception 'Evidence is incomplete' using errcode = '22023';
  end if;

  insert into public.claims(institution_id, report_id, found_item_id, candidate_id, claimant_id, risk)
    values (p_institution_id, p_report_id, item.id, p_candidate_id, actor_id, level)
    returning id into claim_id;
  insert into public.claim_evidence(institution_id, claim_id, evidence, context, provenance)
    values (p_institution_id, claim_id, btrim(p_details), btrim(p_context), btrim(p_provenance));
  update public.lost_reports set status = 'claim_pending', updated_at = clock_timestamp()
    where id = p_report_id;
  perform cf_recovery.event(p_institution_id, actor_id, 'claim', claim_id, 'claim_submitted');
  return claim_id;
end $$;

create or replace function public.cf_review_claim(p_institution_id uuid, p_claim_id uuid, p_action text,
  p_checks text[] default array[]::text[], p_reason text default null)
returns public.cf_claim_status language plpgsql security definer set search_path = '' as $$
declare
  reviewer uuid := cf_recovery.actor(p_institution_id, array['staff','institution_admin']::public.cf_role[]);
  claim public.claims%rowtype;
  evidence public.claim_evidence%rowtype;
  flags text[];
  required_checks text[] := array['details_match'];
  competing public.claims%rowtype;
  last_rival timestamptz;
begin
  perform cf_recovery.lock_campus(p_institution_id);
  select * into claim from public.claims where institution_id = p_institution_id and id = p_claim_id;
  if not found then raise exception 'Claim unavailable' using errcode = '42501'; end if;
  if claim.claimant_id = reviewer then raise exception 'Self-review denied' using errcode = '42501'; end if;
  if claim.status <> 'submitted' then raise exception 'Claim already decided' using errcode = 'CF409'; end if;

  if p_action = 'reject' then
    if p_reason is null or p_reason not in ('evidence_mismatch','insufficient_evidence','invalid_claim') then
      raise exception 'A fixed rejection reason is required' using errcode = '22023';
    end if;
    update public.claims set status = 'rejected', decision_by = reviewer,
      decided_at = clock_timestamp(), updated_at = clock_timestamp() where id = p_claim_id;
    update public.lost_reports set status = 'open', updated_at = clock_timestamp()
      where id = claim.report_id and status = 'claim_pending';
    insert into public.verification_events(institution_id, claim_id, actor_id, reason_code)
      values (p_institution_id, p_claim_id, reviewer, p_reason);
    perform cf_recovery.event(p_institution_id, reviewer, 'claim', p_claim_id, 'claim_rejected');
    return 'rejected';
  end if;

  if p_action is null or p_action not in ('verify', 'approve') or p_checks is null
     or array_position(p_checks, null) is not null
     or not p_checks <@ array['details_match','context_match','provenance_verified','conflict_resolved'] then
    raise exception 'Invalid review action or checks' using errcode = '22023';
  end if;
  select * into evidence from public.claim_evidence where claim_id = p_claim_id;
  if not found or length(btrim(evidence.evidence)) < 8
     or (claim.risk in ('medium', 'high') and evidence.context is null)
     or (claim.risk = 'high' and evidence.provenance is null) then
    raise exception 'Claim evidence is incomplete' using errcode = 'CF409';
  end if;
  if claim.risk in ('medium', 'high') then required_checks := required_checks || 'context_match'::text; end if;
  if claim.risk = 'high' then required_checks := required_checks || 'provenance_verified'::text; end if;
  flags := cf_recovery.flags(claim);
  if cardinality(flags) > 0 then required_checks := required_checks || 'conflict_resolved'::text; end if;
  if not required_checks <@ p_checks then
    raise exception 'Required verification checks are missing' using errcode = 'CF409';
  end if;

  -- An attestation counts only for the flags it saw and only while no newer claim for the item
  -- exists. Flags alone cannot tell one rival from the next.
  select coalesce(max(c.created_at), '-infinity') into last_rival from public.claims c
    where c.institution_id = p_institution_id and c.found_item_id = claim.found_item_id and c.id <> p_claim_id;
  if p_action = 'verify' then
    if not exists (select from public.verification_events where claim_id = p_claim_id
      and verification_events.actor_id = reviewer
      and created_at > last_rival
      and reason_code = 'checks_verified:' || array_to_string(flags, ',')) then
      insert into public.verification_events(institution_id, claim_id, actor_id, reason_code)
        values (p_institution_id, p_claim_id, reviewer, 'checks_verified:' || array_to_string(flags, ','));
    end if;
    return 'submitted';
  end if;
  if (claim.risk = 'high' or 'duplicate_evidence' = any(flags)) and not exists (
    select from public.verification_events v join public.memberships m
      on (m.institution_id, m.user_id) = (v.institution_id, v.actor_id)
    where v.claim_id = p_claim_id and v.actor_id <> reviewer and m.active
      and m.role in ('staff', 'institution_admin') and v.created_at > last_rival
      and v.reason_code = 'checks_verified:' || array_to_string(flags, ',')
  ) then raise exception 'Independent verification required' using errcode = 'CF409'; end if;

  update public.found_items set status = 'reserved', updated_at = clock_timestamp()
    where institution_id = p_institution_id and id = claim.found_item_id and status = 'available';
  if not found then raise exception 'Item already reserved' using errcode = 'CF409'; end if;
  if not exists (select from public.lost_reports where institution_id = p_institution_id
    and id = claim.report_id and status = 'claim_pending') then
    raise exception 'Report is not awaiting a claim' using errcode = 'CF409';
  end if;
  update public.claims set status = 'approved', decision_by = reviewer,
    decided_at = clock_timestamp(), updated_at = clock_timestamp() where id = p_claim_id;
  insert into public.verification_events(institution_id, claim_id, actor_id, reason_code)
    values (p_institution_id, p_claim_id, reviewer, 'checks_approved:' || array_to_string(flags, ','));
  perform cf_recovery.event(p_institution_id, reviewer, 'claim', p_claim_id, 'claim_approved');

  for competing in update public.claims set status = 'rejected', decision_by = reviewer,
      decided_at = clock_timestamp(), updated_at = clock_timestamp()
    where institution_id = p_institution_id and found_item_id = claim.found_item_id
      and id <> p_claim_id and status = 'submitted' returning *
  loop
    update public.lost_reports set status = 'open', updated_at = clock_timestamp()
      where id = competing.report_id and status = 'claim_pending';
    insert into public.verification_events(institution_id, claim_id, actor_id, reason_code)
      values (p_institution_id, competing.id, reviewer, 'item_reserved_elsewhere');
    perform cf_recovery.event(p_institution_id, reviewer, 'claim', competing.id, 'claim_rejected');
  end loop;
  return 'approved';
end $$;

-- 3. Rules matching v2 -----------------------------------------------------------------------
-- v1 accepted any shared word, so a report saying only "wallet" listed up to three wallets.
-- Words that merely restate the category, a color or filler no longer count as a description.
create function cf_recovery.specific_tokens(p_text text) returns text[]
language sql immutable set search_path = '' as $$
  select coalesce(array_agg(w), '{}') from unnest(public.cf_tokens(p_text)) w
  where w <> all (array[
    'the','and','for','with','from','into','onto','that','this','these','those','has','have','had','was','were',
    'are','its','their','near','inside','outside','containing','lost','found','missing','item','items','thing',
    'things','stuff','object','something','pair','small','large','medium','big','new','old','some','one','two',
    'black','white','gray','grey','silver','blue','navy','red','maroon','green','olive','yellow','gold','orange',
    'purple','pink','brown','tan','beige','cream','teal','dark','light','colour','color','colored','coloured',
    'electronics','electronic','device','devices','bag','bags','wallet','wallets','purse','key','keys','keyring',
    'clothing','clothes','stationery','bottle','bottles','water','other'])
$$;

create or replace function public.cf_run_rules_match(p_institution_id uuid, p_report_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  actor_id uuid := cf_recovery.actor(p_institution_id, array['student']::public.cf_role[]);
  report public.lost_reports%rowtype;
  words text[];
  stored integer;
begin
  select * into report from public.lost_reports
    where id = p_report_id and institution_id = p_institution_id and owner_id = actor_id for update;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  if report.status <> 'open' then raise exception 'report not open' using errcode = '22023'; end if;
  -- Candidates already referenced by a claim are evidence; never silently replace them.
  if exists (select from public.claims c where c.report_id = p_report_id) then
    raise exception 'claim exists' using errcode = '23505';
  end if;
  delete from public.match_candidates where report_id = p_report_id;
  words := cf_recovery.specific_tokens(report.description);

  with signals as (
    select f.id as item_id,
      (select count(*) from unnest(words) w where w = any (cf_recovery.specific_tokens(f.description))) as shared,
      coalesce(lower(btrim(report.color)) = lower(btrim(f.color)), false) as color_match,
      coalesce(report.location_id = f.location_id, false) as location_match,
      greatest(0, 1 - abs(extract(epoch from (f.occurred_at - report.occurred_at))) / (14 * 86400.0)) as time_score
    from public.found_items f
    where f.institution_id = p_institution_id and f.status = 'available' and f.category = report.category
      and f.occurred_at between report.occurred_at - interval '1 day' and report.occurred_at + interval '60 days'
  ), scored as (
    select *, shared::numeric / nullif(cardinality(words), 0) as overlap from signals
    -- Two specific words in common, or one backed by the right color or place.
    where shared >= 2 or (shared = 1 and (color_match or location_match))
  ), ranked as (
    select *, round(least(1, 0.30 + 0.30 * overlap + case when color_match then 0.15 else 0 end
      + case when location_match then 0.10 else 0 end + 0.15 * time_score), 4) as score
    from scored where overlap >= 0.2
  ), top as (
    select *, row_number() over (order by score desc, item_id) as position from ranked where score >= 0.45
  )
  insert into public.match_candidates(institution_id, report_id, found_item_id, rank, score, method, version, reasons)
  select p_institution_id, p_report_id, item_id, position, score, 'rules_only', 'rules-v2',
    to_jsonb(array_remove(array[
      'Same category',
      case when overlap >= 0.5 then 'Description closely matches' else 'Description partially matches' end,
      case when color_match then 'Same color' end,
      case when location_match then 'Found at the reported location' end,
      case when time_score >= 0.7 then 'Found within a few days of the loss' end], null))
  from top where position <= 3;
  get diagnostics stored = row_count;
  return stored;
end $$;

-- 4. Server-only AI candidate path -------------------------------------------------------------
-- The API server calls these with its service credential after verifying the session. Browsers have
-- no execute grant. The database picks eligible items and re-checks whatever the provider returns.
create function cf_recovery.matchable_report(institution uuid, report_id uuid, student_id uuid)
returns public.lost_reports language plpgsql set search_path = '' as $$
declare report public.lost_reports%rowtype;
begin
  select l.* into report from public.lost_reports l join public.memberships m
      on (m.institution_id, m.user_id) = (l.institution_id, l.owner_id)
    where l.institution_id = institution and l.id = report_id and l.owner_id = student_id
      and m.active and m.role = 'student' for update of l;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  if report.status <> 'open' then raise exception 'report not open' using errcode = '22023'; end if;
  if exists (select from public.claims c where c.report_id = report.id) then
    raise exception 'claim exists' using errcode = '23505';
  end if;
  return report;
end $$;

create function public.cf_ai_match_context(p_institution_id uuid, p_report_id uuid, p_student_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare report public.lost_reports%rowtype := cf_recovery.matchable_report(p_institution_id, p_report_id, p_student_id);
begin
  return jsonb_build_object(
    'report', jsonb_build_object('category', report.category, 'description', report.description,
      'color', report.color, 'location_id', report.location_id, 'occurred_at', report.occurred_at),
    -- A vague report never reaches a provider: similarity to "wallet" is not a description.
    'items', case when cardinality(cf_recovery.specific_tokens(report.description)) < 2 then '[]'::jsonb else
      (select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from (
        select f.id, f.category, f.description, f.color, f.location_id, f.occurred_at, f.status
        from public.found_items f
        where f.institution_id = p_institution_id and f.status = 'available' and f.category = report.category
          and f.occurred_at between report.occurred_at - interval '1 day' and report.occurred_at + interval '60 days'
        order by abs(extract(epoch from (f.occurred_at - report.occurred_at))), f.id limit 50) x) end);
end $$;

create function public.cf_store_ai_matches(p_institution_id uuid, p_report_id uuid, p_student_id uuid,
  p_method text, p_version text, p_candidates jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  report public.lost_reports%rowtype := cf_recovery.matchable_report(p_institution_id, p_report_id, p_student_id);
  offered integer;
  stored integer;
begin
  if p_method is null or p_method not in ('semantic','multimodal') or coalesce(length(p_version), 0) not between 1 and 80
     or p_candidates is null or jsonb_typeof(p_candidates) <> 'array' or jsonb_array_length(p_candidates) > 3 then
    raise exception 'Invalid provider result' using errcode = '22023';
  end if;
  offered := jsonb_array_length(p_candidates);
  if offered > 0 and cardinality(cf_recovery.specific_tokens(report.description)) < 2 then
    raise exception 'Report is too vague to match' using errcode = '22023';
  end if;
  delete from public.match_candidates where report_id = p_report_id;
  insert into public.match_candidates(institution_id, report_id, found_item_id, rank, score, method, version, reasons)
  select p_institution_id, p_report_id, f.id, row_number() over (order by c.score desc, f.id),
    c.score, p_method, p_version, to_jsonb(c.reasons)
  from jsonb_to_recordset(p_candidates) as c(found_item_id uuid, score numeric, reasons text[])
  join public.found_items f on f.id = c.found_item_id
  where f.institution_id = p_institution_id and f.status = 'available' and f.category = report.category
    and f.occurred_at between report.occurred_at - interval '1 day' and report.occurred_at + interval '60 days'
    and cardinality(c.reasons) between 1 and 5
    and (select bool_and(length(r) between 1 and 200) from unnest(c.reasons) r);
  get diagnostics stored = row_count;
  -- One bad candidate means the provider result cannot be trusted, so none of it is kept.
  if stored <> offered then raise exception 'Provider returned an ineligible candidate' using errcode = '22023'; end if;
  return stored;
end $$;

-- 5. Quick Drop-off --------------------------------------------------------------------------
-- Every existing matching, claim and handover step requires 'available' or 'reserved', so a new
-- status keeps unverified deposits out of all of them without touching those checks.
alter type public.cf_inventory_status add value 'unverified' before 'available';

alter table public.campus_locations add column is_dropoff boolean not null default false;
alter table public.found_items
  add column reference text not null unique
    default 'CF-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)),
  add column received_at timestamptz not null default clock_timestamp(),
  add column received_location_id uuid,
  add column storage_location text check (length(btrim(storage_location)) between 1 and 120),
  add foreign key (institution_id, received_location_id) references public.campus_locations(institution_id, id);
update public.found_items set received_at = created_at;

alter table public.case_events drop constraint case_events_event_kind_check;
alter table public.case_events add constraint case_events_event_kind_check check (event_kind in (
  'lost_reported', 'found_registered', 'claim_submitted', 'claim_approved', 'claim_rejected',
  'claim_withdrawn', 'approval_revoked', 'pickup_issued', 'pickup_revoked', 'returned', 'report_closed',
  'deposit_received', 'deposit_verified'
));

create function public.cf_quick_intake(p_institution_id uuid, p_category public.cf_category,
  p_received_location_id uuid, p_custody_confirmed boolean, p_color text default null,
  p_description text default null, p_found_location_id uuid default null,
  p_found_at timestamptz default null, p_storage_location text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor_id uuid := cf_recovery.actor(p_institution_id, array['staff','institution_admin']::public.cf_role[]);
  received timestamptz := clock_timestamp();
  item_id uuid;
begin
  if p_custody_confirmed is distinct from true then
    raise exception 'Staff must be holding the item' using errcode = '22023';
  end if;
  if not exists (select from public.campus_locations where institution_id = p_institution_id
      and id = p_received_location_id and is_dropoff) then
    raise exception 'Not an authorized drop-off location' using errcode = '22023';
  end if;
  if p_found_at > received + interval '5 minutes' then
    raise exception 'Invalid found time' using errcode = '22023';
  end if;
  insert into public.found_items(institution_id, registered_by, category, description, color, location_id,
      occurred_at, status, received_at, received_location_id, storage_location)
    values (p_institution_id, actor_id, p_category,
      coalesce(nullif(btrim(p_description), ''), 'Drop-off awaiting description'), nullif(btrim(p_color), ''),
      p_found_location_id, coalesce(p_found_at, received), 'unverified', received, p_received_location_id,
      nullif(btrim(p_storage_location), ''))
    returning id into item_id;
  perform cf_recovery.event(p_institution_id, actor_id, 'item', item_id, 'deposit_received');
  return item_id;
end $$;

-- Staff finish the record. Only this step makes a deposit visible to matching.
create function public.cf_verify_deposit(p_institution_id uuid, p_item_id uuid, p_description text,
  p_private_evidence text, p_storage_location text, p_category public.cf_category default null,
  p_color text default null, p_found_location_id uuid default null, p_custody_note text default null)
returns public.cf_inventory_status language plpgsql security definer set search_path = '' as $$
declare
  actor_id uuid := cf_recovery.actor(p_institution_id, array['staff','institution_admin']::public.cf_role[]);
begin
  if nullif(btrim(p_storage_location), '') is null or nullif(btrim(p_description), '') is null then
    raise exception 'Description and storage location are required' using errcode = '22023';
  end if;
  if not exists (select from public.found_items where institution_id = p_institution_id and id = p_item_id) then
    raise exception 'Item unavailable' using errcode = '42501';
  end if;
  update public.found_items set status = 'available', description = btrim(p_description),
      storage_location = btrim(p_storage_location), category = coalesce(p_category, category),
      color = coalesce(nullif(btrim(p_color), ''), color),
      location_id = coalesce(p_found_location_id, location_id), updated_at = clock_timestamp()
    where institution_id = p_institution_id and id = p_item_id and status = 'unverified';
  if not found then raise exception 'Item is not awaiting verification' using errcode = 'CF409'; end if;
  insert into public.found_evidence(institution_id, item_id, identifying_detail, custody_note)
    values (p_institution_id, p_item_id, btrim(p_private_evidence), nullif(btrim(p_custody_note), ''));
  perform cf_recovery.event(p_institution_id, actor_id, 'item', p_item_id, 'deposit_verified');
  return 'available';
end $$;

-- 6. Staff item photos -----------------------------------------------------------------------
-- Paths are <institution>/<item>/<uuid>.<ext>. The subquery runs under found_items RLS, so only
-- staff of the item's own institution pass. No update or delete: photos are part of the record.
create policy cf_item_photo_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'campusfound-items' and exists (select 1 from public.found_items f
    where f.institution_id::text = split_part(name, '/', 1) and f.id::text = split_part(name, '/', 2)));
create policy cf_item_photo_read on storage.objects for select to authenticated using (
  bucket_id = 'campusfound-items' and exists (select 1 from public.found_items f
    where f.institution_id::text = split_part(name, '/', 1) and f.id::text = split_part(name, '/', 2)));
grant select on public.item_images to authenticated;
create policy cf_item_image_staff on public.item_images for select to authenticated using (
  found_item_id is not null
  and public.cf_has_role(institution_id, array['staff','institution_admin']::public.cf_role[]));

create function public.cf_attach_item_image(p_institution_id uuid, p_item_id uuid, p_path text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare image_id uuid;
begin
  perform cf_recovery.actor(p_institution_id, array['staff','institution_admin']::public.cf_role[]);
  perform 1 from public.found_items where institution_id = p_institution_id and id = p_item_id
    and status <> 'returned' for update;
  if not found then raise exception 'Item unavailable' using errcode = '42501'; end if;
  if p_path is null or p_path !~ ('^' || p_institution_id || '/' || p_item_id || '/[0-9a-f-]{36}\.(jpg|png|webp)$')
     or not exists (select from storage.objects where bucket_id = 'campusfound-items' and name = p_path) then
    raise exception 'Invalid image' using errcode = '22023';
  end if;
  if (select count(*) from public.item_images where found_item_id = p_item_id) >= 3 then
    raise exception 'Image limit reached' using errcode = 'CF409';
  end if;
  insert into public.item_images(institution_id, found_item_id, object_path)
    values (p_institution_id, p_item_id, p_path) returning id into image_id;
  return image_id;
end $$;

-- 7. Grants ----------------------------------------------------------------------------------
revoke execute on all functions in schema cf_recovery from public, anon, authenticated;
do $$
declare f regprocedure; caller text;
begin
  for f, caller in select p.oid::regprocedure,
      case when p.proname in ('cf_ai_match_context','cf_store_ai_matches') then 'service_role' else 'authenticated' end
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('cf_submit_claim','cf_review_claim','cf_run_rules_match',
      'cf_ai_match_context','cf_store_ai_matches','cf_quick_intake','cf_verify_deposit','cf_attach_item_image')
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to %I', f, caller);
  end loop;
end $$;

commit;
