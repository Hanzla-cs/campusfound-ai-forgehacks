-- Corrections from the release audit: a handover staff can check, private proof only through the claim detail,
-- mistakes at the desk that can be undone, and no suggestions for items that are gone.
-- Forward-only: earlier migrations stay byte-for-byte unchanged. The release before this one keeps working with it.
begin;

-- 1. Private proof ----------------------------------------------------------------------------
-- The app reads hidden details only through cf_claim_staff_detail, one claim at a time. Direct access let any
-- staff login list every hidden detail on the campus.
drop policy cf_evidence_staff on public.found_evidence;
revoke all on public.found_evidence from public, anon, authenticated;

-- 2. Claiming again ---------------------------------------------------------------------------
-- One claim per person and item, unless the earlier one ended without a judgment on its proof: the student took it
-- back, someone else's claim was approved, or staff took back an approval. The last recorded reason decides.
create function cf_recovery.may_claim_again(claim public.claims) returns boolean
language sql stable set search_path = '' as $$
  select claim.status = 'withdrawn' or (claim.status = 'rejected' and coalesce((
    select v.reason_code in ('item_reserved_elsewhere', 'approval_revoked') from public.verification_events v
    where v.claim_id = claim.id order by v.created_at desc, v.id desc limit 1), false))
$$;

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
  if exists (select from public.claims c where c.institution_id = p_institution_id
     and c.found_item_id = item.id and c.claimant_id = actor_id and not cf_recovery.may_claim_again(c)) then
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

-- 3. Reopening a rejected claim ---------------------------------------------------------------
alter table public.case_events drop constraint case_events_event_kind_check;
alter table public.case_events add constraint case_events_event_kind_check check (event_kind in (
  'lost_reported', 'found_registered', 'claim_submitted', 'claim_approved', 'claim_rejected',
  'claim_withdrawn', 'approval_revoked', 'pickup_issued', 'pickup_revoked', 'returned', 'report_closed',
  'deposit_received', 'deposit_verified', 'claim_reopened'
));

-- Puts a rejected claim back in the queue with the proof it had. It approves nothing: every check starts again.
create function public.cf_reopen_claim(p_institution_id uuid, p_claim_id uuid)
returns public.cf_claim_status language plpgsql security definer set search_path = '' as $$
declare
  actor_id uuid := cf_recovery.actor(p_institution_id, array['staff','institution_admin']::public.cf_role[]);
  claim public.claims%rowtype;
begin
  perform cf_recovery.lock_campus(p_institution_id);
  select * into claim from public.claims where institution_id = p_institution_id and id = p_claim_id;
  if not found then raise exception 'Claim unavailable' using errcode = '42501'; end if;
  if claim.claimant_id = actor_id then raise exception 'Self-review denied' using errcode = '42501'; end if;
  if claim.status <> 'rejected' then raise exception 'Only a rejected claim can be reopened' using errcode = 'CF409'; end if;
  if not exists (select from public.found_items where institution_id = p_institution_id
      and id = claim.found_item_id and status = 'available') then
    raise exception 'Item unavailable' using errcode = 'CF409';
  end if;
  -- The student may have claimed the item again from another report since.
  if exists (select from public.claims c where c.institution_id = p_institution_id and c.id <> claim.id
      and c.found_item_id = claim.found_item_id and c.claimant_id = claim.claimant_id
      and c.status in ('submitted', 'approved')) then
    raise exception 'The student already has a newer claim' using errcode = 'CF409';
  end if;
  update public.lost_reports set status = 'claim_pending', updated_at = clock_timestamp()
    where institution_id = p_institution_id and id = claim.report_id and status = 'open';
  if not found then raise exception 'Report is not open' using errcode = 'CF409'; end if;
  update public.claims set status = 'submitted', decision_by = null, decided_at = null,
    updated_at = clock_timestamp() where id = p_claim_id;
  insert into public.verification_events(institution_id, claim_id, actor_id, reason_code)
    values (p_institution_id, p_claim_id, actor_id, 'claim_reopened');
  perform cf_recovery.event(p_institution_id, actor_id, 'claim', p_claim_id, 'claim_reopened');
  return 'submitted';
end $$;

-- Same as before, except that a reopened claim for the item, this one included, also outdates earlier attestations.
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
  select greatest(last_rival, coalesce(max(v.created_at), '-infinity')) into last_rival
    from public.verification_events v join public.claims c on (c.institution_id, c.id) = (v.institution_id, v.claim_id)
    where c.institution_id = p_institution_id and c.found_item_id = claim.found_item_id and v.reason_code = 'claim_reopened';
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

-- 4. Suggestions ------------------------------------------------------------------------------
-- A student sees only what they can still claim. Staff keep seeing everything that was suggested.
create or replace function public.cf_report_candidates(p_institution_id uuid, p_report_id uuid)
returns table(id uuid, rank smallint, score numeric, description text, category public.cf_category,
  color text, location_label text, reasons jsonb, method text, version text)
language plpgsql stable security definer set search_path = '' as $$
declare
  actor_id uuid := auth.uid();
  is_staff boolean := public.cf_has_role(p_institution_id, array['staff','institution_admin']::public.cf_role[]);
begin
  if actor_id is null or not (is_staff
    or (public.cf_has_role(p_institution_id, array['student']::public.cf_role[]) and exists (
      select from public.lost_reports l
      where l.id = p_report_id and l.institution_id = p_institution_id and l.owner_id = actor_id))
  ) then raise exception 'forbidden' using errcode = '42501'; end if;
  return query
    select m.id, m.rank, m.score, f.description, f.category, f.color, loc.name, m.reasons, m.method, m.version
    from public.match_candidates m
    join public.found_items f on f.id = m.found_item_id and f.institution_id = m.institution_id
    left join public.campus_locations loc on loc.id = f.location_id and loc.institution_id = f.institution_id
    where m.report_id = p_report_id and m.institution_id = p_institution_id
      and (is_staff or (f.status = 'available' and not exists (
        select from public.claims c where c.institution_id = p_institution_id and c.found_item_id = f.id
          and c.claimant_id = actor_id and not cf_recovery.may_claim_again(c))))
    order by m.rank;
end $$;

-- 5. Handover preview -------------------------------------------------------------------------
-- Shows staff which item the code releases and to whose account, before anything changes. The account email is
-- the only identity the database holds. It is given only for a pass that works right now.
create function public.cf_pickup_preview(p_institution_id uuid, p_token text)
returns table(claim_id uuid, item_description text, item_category public.cf_category, item_color text,
  item_reference text, storage_location text, claimant_email text, expires_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare
  actor_id uuid := cf_recovery.actor(p_institution_id, array['staff','institution_admin']::public.cf_role[]);
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid token' using errcode = '22023';
  end if;
  return query
    select c.id, f.description, f.category, f.color, f.reference,
      coalesce(f.storage_location, e.custody_note), u.email::text, h.expires_at
    from public.handover_authorizations h
    join public.claims c on (c.institution_id, c.id) = (h.institution_id, h.claim_id)
    join public.found_items f on (f.institution_id, f.id) = (h.institution_id, h.found_item_id)
    join auth.users u on u.id = c.claimant_id
    left join public.found_evidence e on (e.institution_id, e.item_id) = (f.institution_id, f.id)
    where h.institution_id = p_institution_id
      and h.token_digest = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
      and h.revoked_at is null and h.consumed_at is null and h.expires_at > clock_timestamp()
      and c.status = 'approved' and f.status = 'reserved' and c.claimant_id <> actor_id;
  if not found then raise exception 'Collection authorization is unavailable' using errcode = 'CF409'; end if;
end $$;

-- 6. Grants -----------------------------------------------------------------------------------
revoke execute on all functions in schema cf_recovery from public, anon, authenticated;
revoke all on function public.cf_reopen_claim(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.cf_pickup_preview(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.cf_reopen_claim(uuid, uuid) to authenticated;
grant execute on function public.cf_pickup_preview(uuid, text) to authenticated;

commit;
