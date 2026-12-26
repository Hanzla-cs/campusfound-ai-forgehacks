-- Takes back 20261226022935_contested_claims_need_two. The app can stay. Needs the project owner's approval, like a migration.
-- Loses no data. One staff member can approve a contested bag, coat, bottle or notebook alone again.
begin;
set local lock_timeout = '5s';

drop trigger cf_pass_needs_approval on public.handover_authorizations;
drop trigger cf_handover_needs_approval on public.handover_authorizations;
drop function cf_recovery.pass_needs_full_approval();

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
  if (claim.risk = 'high' or 'duplicate_evidence' = any(flags)
      or (claim.risk = 'medium' and cf_recovery.recorded_by(claim, reviewer))) and not exists (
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

create or replace function public.cf_cancel_claim(p_institution_id uuid, p_claim_id uuid, p_action text)
returns public.cf_claim_status language plpgsql security definer set search_path = '' as $$
declare
  actor_id uuid;
  claim public.claims%rowtype;
  target public.cf_claim_status;
  label text;
begin
  if p_action = 'withdraw' then
    actor_id := cf_recovery.actor(p_institution_id, array['student']::public.cf_role[]);
    target := 'withdrawn'; label := 'claim_withdrawn';
  elsif p_action = 'revoke' then
    actor_id := cf_recovery.actor(p_institution_id, array['staff','institution_admin']::public.cf_role[]);
    target := 'rejected'; label := 'approval_revoked';
  else raise exception 'Invalid cancellation' using errcode = '22023';
  end if;

  perform cf_recovery.lock_campus(p_institution_id);
  select * into claim from public.claims where institution_id = p_institution_id and id = p_claim_id;
  if not found or (p_action = 'withdraw' and claim.claimant_id <> actor_id) then
    raise exception 'Claim unavailable' using errcode = '42501';
  end if;
  if (p_action = 'withdraw' and claim.status <> 'submitted') or
     (p_action = 'revoke' and claim.status <> 'approved') then
    raise exception 'Invalid claim transition' using errcode = 'CF409';
  end if;
  if p_action = 'revoke' then
    update public.found_items set status = 'available', updated_at = clock_timestamp()
      where id = claim.found_item_id and status = 'reserved';
    if not found then raise exception 'Item is not reserved' using errcode = 'CF409'; end if;
    update public.handover_authorizations set revoked_at = clock_timestamp()
      where claim_id = p_claim_id and consumed_at is null and revoked_at is null;
    if found then perform cf_recovery.event(p_institution_id, actor_id, 'claim', p_claim_id, 'pickup_revoked'); end if;
    insert into public.verification_events(institution_id, claim_id, actor_id, reason_code)
      values (p_institution_id, p_claim_id, actor_id, 'approval_revoked');
  end if;
  update public.claims set status = target, updated_at = clock_timestamp() where id = p_claim_id;
  update public.lost_reports set status = 'open', updated_at = clock_timestamp()
    where id = claim.report_id and status = 'claim_pending';
  if not found then raise exception 'Report is not awaiting a claim' using errcode = 'CF409'; end if;
  perform cf_recovery.event(p_institution_id, actor_id, 'claim', p_claim_id, label);
  return target;
end $$;

create or replace function cf_recovery.flags(claim public.claims) returns text[]
language sql stable set search_path = '' as $$
  select array_remove(array[
    case when exists (
      select from public.claims c
      where c.institution_id = claim.institution_id and c.found_item_id = claim.found_item_id
        and c.id <> claim.id and c.status = 'submitted'
    ) then 'competing_claim' end,
    case when exists (
      select from public.claim_evidence own
      join public.claims c on c.institution_id = claim.institution_id
        and c.found_item_id = claim.found_item_id and c.claimant_id <> claim.claimant_id
      join public.claim_evidence other on other.claim_id = c.id
      where own.claim_id = claim.id and length(btrim(own.evidence)) >= 15
        and regexp_replace(lower(btrim(own.evidence)), '\s+', ' ', 'g')
          = regexp_replace(lower(btrim(other.evidence)), '\s+', ' ', 'g')
    ) then 'duplicate_evidence' end
  ], null)
$$;

drop function cf_recovery.standing_checks(public.claims);
drop function cf_recovery.needs_two(public.claims, uuid);
revoke execute on all functions in schema cf_recovery from public, anon, authenticated;

commit;
