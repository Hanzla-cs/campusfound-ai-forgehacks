-- PROPOSED, NOT APPROVED. An item that two people claim is never released on one staff member's word.
-- On 25 December 2026 one person approved the claim whose proof contradicted the desk's record, while a colleague had already checked the
-- other claim. The rules asked for a second person only for valuable items, copied proof, or when the approver had recorded the item.
-- Deploy the new app first: it works with and without this file. The app before it can't save a first check for a contested bag or bottle.
-- It changes no rows. Function parameters and results stay the same.
begin;
set local lock_timeout = '5s';

-- 1. Contested items --------------------------------------------------------------------------
-- A rival counts after it was rejected too. Otherwise one person could reject the rival first and then approve alone.
-- Only a claim that its own student took back stops counting.
create or replace function cf_recovery.flags(claim public.claims) returns text[]
language sql stable set search_path = '' as $$
  select array_remove(array[
    case when exists (
      select from public.claims c
      where c.institution_id = claim.institution_id and c.found_item_id = claim.found_item_id
        and c.claimant_id <> claim.claimant_id and c.status <> 'withdrawn'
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

-- Whether an approval by this person needs a colleague's check as well.
create function cf_recovery.needs_two(claim public.claims, approver uuid) returns boolean
language sql stable set search_path = '' as $$
  select claim.risk = 'high' or cardinality(cf_recovery.flags(claim)) > 0
    or (claim.risk = 'medium' and cf_recovery.recorded_by(claim, approver))
$$;

-- First checks that still count, with the flags each of them saw. A newer or reopened claim for the item ends all of them. A person who
-- checks another claim for the item afterwards has changed their mind, so only the latest one counts: nobody vouches for two owners.
create function cf_recovery.standing_checks(claim public.claims) returns table(actor_id uuid, flags text, checked_at timestamptz)
language sql stable set search_path = '' as $$
  with item_claims as (
    select c.id, c.created_at from public.claims c
    where c.institution_id = claim.institution_id and c.found_item_id = claim.found_item_id
  ), checks as (
    select v.claim_id, v.actor_id, v.reason_code, v.created_at from public.verification_events v join item_claims c on c.id = v.claim_id
  ), changed as (
    select greatest((select max(c.created_at) from item_claims c where c.id <> claim.id),
      (select max(k.created_at) from checks k where k.reason_code = 'claim_reopened')) as at
  )
  select k.actor_id, substr(k.reason_code, length('checks_verified:') + 1), k.created_at from checks k, changed
  where k.claim_id = claim.id and k.reason_code like 'checks\_verified:%' and k.created_at > coalesce(changed.at, '-infinity')
    and not exists (select from checks other where other.claim_id <> claim.id and other.actor_id = k.actor_id
      and other.reason_code like 'checks\_verified:%' and other.created_at > k.created_at)
$$;

-- 2. Review -----------------------------------------------------------------------------------
-- Same as before, except that the two functions above decide when a second person is needed and whose check counts.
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
  seen text;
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
  seen := array_to_string(flags, ',');
  if cardinality(flags) > 0 then required_checks := required_checks || 'conflict_resolved'::text; end if;
  if not required_checks <@ p_checks then
    raise exception 'Required verification checks are missing' using errcode = 'CF409';
  end if;

  if p_action = 'verify' then
    if not exists (select from cf_recovery.standing_checks(claim) s where s.actor_id = reviewer and s.flags = seen) then
      insert into public.verification_events(institution_id, claim_id, actor_id, reason_code)
        values (p_institution_id, p_claim_id, reviewer, 'checks_verified:' || seen);
    end if;
    return 'submitted';
  end if;
  if cf_recovery.needs_two(claim, reviewer) and not exists (
    select from cf_recovery.standing_checks(claim) s join public.memberships m
      on m.institution_id = p_institution_id and m.user_id = s.actor_id
    where s.actor_id <> reviewer and s.flags = seen and m.active and m.role in ('staff', 'institution_admin')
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
    values (p_institution_id, p_claim_id, reviewer, 'checks_approved:' || seen);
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

-- 3. No pass and no handover without the approval it needs ------------------------------------
-- This holds for approvals made before this migration, and for any function or server key that writes a pass. Staff can take such an
-- approval back and review the claim again.
create function cf_recovery.pass_needs_full_approval() returns trigger
language plpgsql security definer set search_path = '' as $$
declare claim public.claims%rowtype;
begin
  select * into claim from public.claims where institution_id = new.institution_id and id = new.claim_id;
  if claim.decision_by is null or (cf_recovery.needs_two(claim, claim.decision_by) and not exists (
    select from cf_recovery.standing_checks(claim) s where s.actor_id <> claim.decision_by and s.checked_at < claim.decided_at)) then
    raise exception 'Independent verification required' using errcode = 'CF409';
  end if;
  return new;
end $$;
create trigger cf_pass_needs_approval before insert on public.handover_authorizations
  for each row execute function cf_recovery.pass_needs_full_approval();
create trigger cf_handover_needs_approval before update of consumed_at on public.handover_authorizations
  for each row when (new.consumed_at is not null) execute function cf_recovery.pass_needs_full_approval();

-- 4. Taking an approval back ------------------------------------------------------------------
-- Same as before, and the claims that were closed only because of this approval return to the queue with the proof they had. It approves
-- nothing: every check starts again, and the item is still contested. Claims whose proof was judged stay rejected until staff reopen them.
create or replace function public.cf_cancel_claim(p_institution_id uuid, p_claim_id uuid, p_action text)
returns public.cf_claim_status language plpgsql security definer set search_path = '' as $$
declare
  actor_id uuid;
  claim public.claims%rowtype;
  target public.cf_claim_status;
  label text;
  rival public.claims%rowtype;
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

  if p_action = 'revoke' then
    for rival in select distinct on (c.claimant_id) c.* from public.claims c
      where c.institution_id = p_institution_id and c.found_item_id = claim.found_item_id and c.id <> p_claim_id
        and c.claimant_id not in (claim.claimant_id, actor_id) and c.status = 'rejected'
        and (select v.reason_code from public.verification_events v where v.claim_id = c.id
          order by v.created_at desc, v.id desc limit 1) = 'item_reserved_elsewhere'
      order by c.claimant_id, c.created_at desc
    loop
      -- A student who closed the report, or used it for another item since, is left alone.
      update public.lost_reports set status = 'claim_pending', updated_at = clock_timestamp()
        where institution_id = p_institution_id and id = rival.report_id and status = 'open';
      if found then
        update public.claims set status = 'submitted', decision_by = null, decided_at = null,
          updated_at = clock_timestamp() where id = rival.id;
        insert into public.verification_events(institution_id, claim_id, actor_id, reason_code)
          values (p_institution_id, rival.id, actor_id, 'claim_reopened');
        perform cf_recovery.event(p_institution_id, actor_id, 'claim', rival.id, 'claim_reopened');
      end if;
    end loop;
  end if;
  return target;
end $$;

revoke execute on all functions in schema cf_recovery from public, anon, authenticated;

commit;
