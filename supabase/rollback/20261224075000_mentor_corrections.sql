-- Takes back 20261224075000_mentor_corrections. Roll the app back first. Needs the project owner's approval, like a migration.
-- Loses which suggestions students ruled out, so they can come back, and who has seen the safety tips, so they show once more. Claims, items, reports and their history stay as they are.
begin;
set local lock_timeout = '5s';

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

create or replace function public.cf_ai_match_context(p_institution_id uuid, p_report_id uuid, p_student_id uuid,
  p_limit integer default 50)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  report public.lost_reports%rowtype := cf_recovery.matchable_report(p_institution_id, p_report_id, p_student_id);
  words text[] := cf_recovery.specific_tokens(report.description);
begin
  if p_limit is null or p_limit not between 1 and 192 then
    raise exception 'Invalid limit' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'report', jsonb_build_object('category', report.category, 'description', report.description,
      'color', report.color, 'location_id', report.location_id, 'occurred_at', report.occurred_at),
    -- A vague report never reaches a provider: similarity to "wallet" is not a description.
    'items', case when cardinality(words) < 2 then '[]'::jsonb else
      (select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from (
        select f.id, f.category, f.description, f.color, f.location_id, f.occurred_at, f.status
        from public.found_items f
        where f.institution_id = p_institution_id and f.status = 'available' and f.category = report.category
          and f.occurred_at between report.occurred_at - interval '1 day' and report.occurred_at + interval '60 days'
        order by (select count(*) from unnest(words) w where w = any (cf_recovery.specific_tokens(f.description))) desc,
          abs(extract(epoch from (f.occurred_at - report.occurred_at))), f.id limit p_limit) x) end);
end $$;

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

drop function public.cf_dismiss_matches(uuid, uuid, uuid[]);
drop function public.cf_restore_matches(uuid, uuid);
drop function public.cf_match_notes(uuid, uuid);
drop function public.cf_claim_history(uuid, public.cf_claim_status[], text, timestamptz, uuid, integer);
drop function public.cf_claim_timeline(uuid, uuid);
drop function public.cf_recovery_period(uuid, timestamptz, timestamptz);
drop function public.cf_tips_seen(uuid);
drop function public.cf_mark_tips_seen(uuid);
drop index public.cf_claims_latest;
drop function cf_recovery.tag(uuid);
drop function cf_recovery.brands_conflict(text[], text, public.cf_category);
drop function cf_recovery.brands(text, public.cf_category);
drop function cf_recovery.color_contradictions(text[], jsonb, text, text, public.cf_category);
drop function cf_recovery.part_colors(text);
drop function cf_recovery.main_colors(text, text, public.cf_category);
drop function cf_recovery.color_doubt(text);
drop function cf_recovery.part_patterns();
drop function cf_recovery.hues(text);
drop function cf_recovery.phrases(text);
drop function cf_recovery.colors_apart(text[], text[]);
drop function cf_recovery.colors(text);
drop function cf_recovery.color_words();
drop function cf_recovery.own_open_report(uuid, uuid);
drop function cf_recovery.dismissed(uuid, uuid);
drop table cf_recovery.dismissed_matches;
drop table cf_recovery.tips_seen;

commit;
