begin;

create type public.cf_recovery_risk as enum ('low', 'medium', 'high');
create schema cf_recovery;
revoke all on schema cf_recovery from public, anon, authenticated;

create function cf_recovery.risk_for(category public.cf_category)
returns public.cf_recovery_risk language sql immutable set search_path = '' as $$
  select case category
    when 'bottles' then 'low'
    when 'stationery' then 'low'
    when 'bags' then 'medium'
    when 'clothing' then 'medium'
    else 'high'
  end::public.cf_recovery_risk
$$;

alter table public.claims add column risk public.cf_recovery_risk;
update public.claims c set risk = cf_recovery.risk_for(f.category)
from public.found_items f where f.institution_id = c.institution_id and f.id = c.found_item_id;
alter table public.claims alter column risk set not null;
alter table public.claim_evidence
  add column context text check (length(btrim(context)) between 10 and 1000),
  add column provenance text check (length(btrim(provenance)) between 15 and 1000);

-- Fail migration on inconsistent legacy data rather than silently dropping a claim or a credential.
create unique index cf_one_active_claim_per_report on public.claims(report_id)
  where status in ('submitted', 'approved');
create unique index cf_one_claim_per_report_item on public.claims(report_id, found_item_id);
create unique index cf_one_unrevoked_pickup_per_claim on public.handover_authorizations(claim_id)
  where consumed_at is null and revoked_at is null;
create index cf_recovery_item_claims on public.claims(institution_id, found_item_id, status);

alter table public.case_events drop constraint case_events_event_kind_check;
alter table public.case_events add constraint case_events_event_kind_check check (event_kind in (
  'lost_reported', 'found_registered', 'claim_submitted', 'claim_approved', 'claim_rejected',
  'claim_withdrawn', 'approval_revoked', 'pickup_issued', 'pickup_revoked', 'returned', 'report_closed'
));

create function cf_recovery.append_only() returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'Recovery events are append-only' using errcode = '42501';
end $$;

create trigger cf_case_events_append_only before update or delete or truncate on public.case_events
  for each statement execute function cf_recovery.append_only();
create trigger cf_verification_events_append_only before update or delete or truncate on public.verification_events
  for each statement execute function cf_recovery.append_only();
revoke all on public.claim_evidence, public.verification_events, public.case_events, public.handover_authorizations
  from public, anon, authenticated;
revoke select on public.claims from public, anon, authenticated;
grant select (id, institution_id, report_id, candidate_id, status, risk, created_at, updated_at)
  on public.claims to authenticated;
-- Evidence is returned only by the staff-only detail RPC. Token digests have no client grant.
grant select on public.verification_events, public.case_events to authenticated;

create function cf_recovery.actor(institution uuid, roles public.cf_role[])
returns uuid language plpgsql stable set search_path = '' as $$
declare actor_id uuid := auth.uid();
begin
  if actor_id is null or not public.cf_has_role(institution, roles) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  return actor_id;
end $$;

-- One transaction lock per institution keeps multi-record transitions ordered, including
-- automatic rejection of competing claims. Critical transactions contain no external I/O.
create function cf_recovery.lock_campus(institution uuid) returns void
language sql set search_path = '' as $$
  select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(institution::text, 812943))
$$;

create function cf_recovery.event(institution uuid, actor_id uuid, entity text, entity_id uuid, kind text)
returns void language sql set search_path = '' as $$
  insert into public.case_events(institution_id, actor_id, entity_kind, entity_id, event_kind)
    values (institution, actor_id, entity, entity_id, kind)
$$;

create function cf_recovery.flags(claim public.claims) returns text[]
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

create function public.cf_submit_claim(p_institution_id uuid, p_report_id uuid, p_candidate_id uuid,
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
  if exists (select from public.claims where institution_id = p_institution_id
     and found_item_id = item.id and claimant_id = actor_id) then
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

create function public.cf_review_claim(p_institution_id uuid, p_claim_id uuid, p_action text,
  p_checks text[] default array[]::text[], p_reason text default null)
returns public.cf_claim_status language plpgsql security definer set search_path = '' as $$
declare
  reviewer uuid := cf_recovery.actor(p_institution_id, array['staff','institution_admin']::public.cf_role[]);
  claim public.claims%rowtype;
  evidence public.claim_evidence%rowtype;
  flags text[];
  required_checks text[] := array['details_match'];
  competing public.claims%rowtype;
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

  -- Bind attestations to the deterministic currently observed flags. A newly conflicting
  -- claim after attestation requires new verification before approval.
  if p_action = 'verify' then
    if not exists (select from public.verification_events where claim_id = p_claim_id
      and verification_events.actor_id = reviewer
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
      and m.role in ('staff', 'institution_admin')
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

create function public.cf_cancel_claim(p_institution_id uuid, p_claim_id uuid, p_action text)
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

create function public.cf_issue_pickup(p_institution_id uuid, p_claim_id uuid)
returns table(token text, expires_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  actor_id uuid := cf_recovery.actor(p_institution_id, array['student']::public.cf_role[]);
  claim public.claims%rowtype;
  secret text;
  issued_at timestamptz;
begin
  perform cf_recovery.lock_campus(p_institution_id);
  select * into claim from public.claims where institution_id = p_institution_id and id = p_claim_id
    and claimant_id = actor_id;
  if not found then raise exception 'Claim unavailable' using errcode = '42501'; end if;
  if claim.status <> 'approved' or not exists (
    select from public.found_items where id = claim.found_item_id and status = 'reserved'
  ) then raise exception 'Pickup is unavailable' using errcode = 'CF409'; end if;
  issued_at := clock_timestamp();
  update public.handover_authorizations set revoked_at = issued_at
    where claim_id = p_claim_id and consumed_at is null and revoked_at is null;
  if found then perform cf_recovery.event(p_institution_id, actor_id, 'claim', p_claim_id, 'pickup_revoked'); end if;

  -- PostgreSQL's CSPRNG-backed UUID generator contributes 244 random bits across two UUIDs.
  secret := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into public.handover_authorizations(institution_id, claim_id, found_item_id, token_digest, created_at, expires_at)
    values (p_institution_id, p_claim_id, claim.found_item_id,
      encode(sha256(convert_to(secret, 'UTF8')), 'hex'), issued_at, issued_at + interval '10 minutes');
  perform cf_recovery.event(p_institution_id, actor_id, 'claim', p_claim_id, 'pickup_issued');
  return query select secret, issued_at + interval '10 minutes';
end $$;

create function public.cf_redeem_pickup(p_institution_id uuid, p_token text, p_identity_checked boolean)
returns table(claim_id uuid, report_id uuid, item_id uuid, returned_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  actor_id uuid := cf_recovery.actor(p_institution_id, array['staff','institution_admin']::public.cf_role[]);
  pickup public.handover_authorizations%rowtype;
  claim public.claims%rowtype;
  redeemed_at timestamptz;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' or p_identity_checked is distinct from true then
    raise exception 'Invalid token or missing identity check' using errcode = '22023';
  end if;
  perform cf_recovery.lock_campus(p_institution_id);
  select * into pickup from public.handover_authorizations
    where institution_id = p_institution_id and token_digest = encode(sha256(convert_to(p_token,'UTF8')), 'hex');
  if not found or pickup.revoked_at is not null or pickup.consumed_at is not null then
    raise exception 'Collection authorization is unavailable' using errcode = 'CF409';
  end if;
  select * into claim from public.claims where institution_id = p_institution_id and id = pickup.claim_id;
  if not found or claim.status <> 'approved' then
    raise exception 'Claim is not approved' using errcode = 'CF409';
  end if;
  if claim.claimant_id = actor_id then
    raise exception 'Self-handover denied' using errcode = '42501';
  end if;
  redeemed_at := clock_timestamp();
  if redeemed_at >= pickup.expires_at then
    raise exception 'Collection authorization expired' using errcode = 'CF409';
  end if;
  update public.found_items set status = 'returned', updated_at = redeemed_at
    where id = pickup.found_item_id and status = 'reserved';
  if not found then raise exception 'Item is not reserved' using errcode = 'CF409'; end if;
  update public.lost_reports set status = 'resolved', updated_at = redeemed_at
    where id = claim.report_id and status = 'claim_pending';
  if not found then raise exception 'Report is not awaiting collection' using errcode = 'CF409'; end if;
  update public.claims set status = 'returned', updated_at = redeemed_at where id = claim.id;
  update public.handover_authorizations set consumed_at = redeemed_at where id = pickup.id;
  perform cf_recovery.event(p_institution_id, actor_id, 'claim', claim.id, 'returned');
  return query select claim.id, claim.report_id, claim.found_item_id, redeemed_at;
end $$;

create function public.cf_close_report(p_institution_id uuid, p_report_id uuid)
returns public.cf_report_status language plpgsql security definer set search_path = '' as $$
declare
  actor_id uuid := cf_recovery.actor(p_institution_id, array['student']::public.cf_role[]);
  report_state public.cf_report_status;
begin
  perform cf_recovery.lock_campus(p_institution_id);
  select status into report_state from public.lost_reports
    where institution_id = p_institution_id and id = p_report_id and owner_id = actor_id for update;
  if not found then raise exception 'Report unavailable' using errcode = '42501'; end if;
  if report_state <> 'open' then raise exception 'Report cannot be closed' using errcode = 'CF409'; end if;
  update public.lost_reports set status = 'closed', updated_at = clock_timestamp() where id = p_report_id;
  perform cf_recovery.event(p_institution_id, actor_id, 'report', p_report_id, 'report_closed');
  return 'closed';
end $$;

create function public.cf_claim_staff_detail(p_institution_id uuid, p_claim_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare claim public.claims%rowtype;
begin
  perform cf_recovery.actor(p_institution_id, array['staff','institution_admin']::public.cf_role[]);
  select * into claim from public.claims where institution_id = p_institution_id and id = p_claim_id;
  if not found then raise exception 'Claim unavailable' using errcode = '42501'; end if;
  return jsonb_build_object(
    'id', claim.id, 'reportId', claim.report_id, 'itemId', claim.found_item_id,
    'status', claim.status, 'risk', claim.risk, 'flags', to_jsonb(cf_recovery.flags(claim)),
    'evidence', (select jsonb_build_object('details', evidence, 'context', context, 'provenance', provenance)
      from public.claim_evidence where claim_id = p_claim_id),
    'itemEvidence', (select jsonb_build_object('identifyingDetail', identifying_detail, 'custodyNote', custody_note)
      from public.found_evidence where institution_id = p_institution_id and item_id = claim.found_item_id),
    'verification', (select coalesce(jsonb_agg(jsonb_build_object('reason', reason_code, 'actorId', actor_id,
      'at', created_at) order by created_at, id), '[]'::jsonb) from public.verification_events
      where institution_id = p_institution_id and claim_id = p_claim_id),
    'custody', (select coalesce(jsonb_agg(jsonb_build_object('kind', event_kind, 'entity', entity_kind,
      'actorId', actor_id, 'at', created_at) order by created_at, id), '[]'::jsonb) from public.case_events
      where institution_id = p_institution_id
        and (entity_kind, entity_id) in (('claim', p_claim_id), ('item', claim.found_item_id), ('report', claim.report_id)))
  );
end $$;

create function public.cf_recovery_analytics(p_institution_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform cf_recovery.actor(p_institution_id, array['staff','institution_admin']::public.cf_role[]);
  return jsonb_build_object(
    'openReports', (select count(*) from public.lost_reports where institution_id = p_institution_id and status = 'open'),
    'pendingClaims', (select count(*) from public.claims where institution_id = p_institution_id and status = 'submitted'),
    'awaitingPickup', (select count(*) from public.claims where institution_id = p_institution_id and status = 'approved'),
    'recoveries', (select count(*) from public.claims where institution_id = p_institution_id and status = 'returned'),
    'medianRecoverySeconds', (select percentile_cont(0.5) within group
      (order by extract(epoch from (c.updated_at - r.created_at)))
      from public.claims c join public.lost_reports r on (r.institution_id, r.id) = (c.institution_id, c.report_id)
      where c.institution_id = p_institution_id and c.status = 'returned')
  );
end $$;

revoke execute on all functions in schema cf_recovery from public, anon, authenticated;
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'cf_submit_claim','cf_review_claim','cf_cancel_claim','cf_issue_pickup','cf_redeem_pickup',
      'cf_close_report','cf_claim_staff_detail','cf_recovery_analytics'
    )
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

commit;
