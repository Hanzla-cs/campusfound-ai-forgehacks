-- Phase 1b: deterministic rules-only matching and safe candidate reads.
-- Scoring runs inside PostgreSQL so a client can never submit or forge candidate scores.
-- The AI engine (semantic / multimodal) will later persist through a server-only path;
-- rules_only stays as the honest, labeled fallback.
begin;

-- Word tokens (3+ chars) used for description overlap. Pure helper, no table access.
create function public.cf_tokens(p_text text) returns text[]
language sql immutable set search_path='' as $$
 select coalesce(array_agg(distinct w), '{}')
 from regexp_split_to_table(lower(coalesce(p_text,'')), '[^a-z0-9]+') as w
 where length(w) >= 3
$$;
revoke all on function public.cf_tokens(text) from public, anon;

-- Recomputes the top 3 rules-only candidates for a report the caller owns.
-- Score in [0,1] is similarity, not ownership probability:
--   0.30 same category (required gate)
--   0.30 description word overlap (share of report words found in item text)
--   0.15 same color (case-insensitive)
--   0.10 same campus location
--   0.15 time proximity (linear decay over 14 days)
-- Items found more than 1 day before the loss are excluded. Score < 0.45 is not a candidate.
create function public.cf_run_rules_match(p_institution_id uuid, p_report_id uuid)
returns integer language plpgsql security definer set search_path='' as $$
 declare
  v_actor uuid := auth.uid();
  v_report public.lost_reports;
  v_count integer;
 begin
  if v_actor is null or not public.cf_has_role(p_institution_id, array['student']::public.cf_role[]) then
   raise exception 'forbidden' using errcode='42501';
  end if;
  select * into v_report from public.lost_reports
   where id = p_report_id and institution_id = p_institution_id and owner_id = v_actor;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  if v_report.status <> 'open' then raise exception 'report not open' using errcode='22023'; end if;
  -- Candidates already referenced by a claim are evidence; never silently replace them.
  if exists(select 1 from public.claims c where c.report_id = p_report_id) then
   raise exception 'claim exists' using errcode='23505';
  end if;

  delete from public.match_candidates where report_id = p_report_id;

  with r as (select public.cf_tokens(v_report.description) as toks),
  scored as (
   select f.id as item_id,
    (case when cardinality(r.toks) = 0 then 0
      else (select count(*) from unnest(r.toks) t where t = any(public.cf_tokens(f.description || ' ' || coalesce(f.color,''))))::numeric
           / cardinality(r.toks) end) as overlap,
    (v_report.color is not null and f.color is not null and lower(trim(v_report.color)) = lower(trim(f.color))) as color_match,
    (v_report.location_id is not null and v_report.location_id = f.location_id) as location_match,
    greatest(0, 1 - abs(extract(epoch from (f.occurred_at - v_report.occurred_at))) / (14 * 86400.0)) as time_score
   from public.found_items f, r
   where f.institution_id = p_institution_id
    and f.status = 'available'
    and f.category = v_report.category
    and f.occurred_at >= v_report.occurred_at - interval '1 day'
  ),
  final as (
   select item_id,
    round(least(1, 0.30 + 0.30 * overlap + case when color_match then 0.15 else 0 end
      + case when location_match then 0.10 else 0 end + 0.15 * time_score), 4) as score,
    overlap, color_match, location_match, time_score
   from scored
  ),
  ranked as (
   select *, row_number() over (order by score desc, item_id) as rnk
   from final where score >= 0.45
  )
  insert into public.match_candidates(institution_id, report_id, found_item_id, rank, score, method, version, reasons)
  select p_institution_id, p_report_id, item_id, rnk, score, 'rules_only', 'rules-v1',
   to_jsonb(array_remove(array[
    'Same category',
    case when overlap >= 0.5 then 'Description closely matches'
         when overlap > 0 then 'Description partially matches' end,
    case when color_match then 'Same color' end,
    case when location_match then 'Found at the reported location' end,
    case when time_score >= 0.7 then 'Found within a few days of the loss' end
   ], null))
  from ranked where rnk <= 3;

  get diagnostics v_count = row_count;
  return v_count;
 end $$;

-- Safe candidate projection: never returns private evidence, custody notes or staff identities.
create function public.cf_report_candidates(p_institution_id uuid, p_report_id uuid)
returns table(id uuid, rank smallint, score numeric, description text, category public.cf_category,
  color text, location_label text, reasons jsonb, method text, version text)
language plpgsql stable security definer set search_path='' as $$
 declare v_actor uuid := auth.uid();
 begin
  if v_actor is null then raise exception 'forbidden' using errcode='42501'; end if;
  if not (
   public.cf_has_role(p_institution_id, array['staff','institution_admin']::public.cf_role[])
   or (public.cf_has_role(p_institution_id, array['student']::public.cf_role[])
       and exists(select 1 from public.lost_reports l
                  where l.id = p_report_id and l.institution_id = p_institution_id and l.owner_id = v_actor))
  ) then raise exception 'forbidden' using errcode='42501'; end if;
  return query
   select m.id, m.rank, m.score, f.description, f.category, f.color, loc.name, m.reasons, m.method, m.version
   from public.match_candidates m
   join public.found_items f on f.id = m.found_item_id and f.institution_id = m.institution_id
   left join public.campus_locations loc on loc.id = f.location_id and loc.institution_id = f.institution_id
   where m.report_id = p_report_id and m.institution_id = p_institution_id
   order by m.rank;
 end $$;

revoke all on function public.cf_run_rules_match(uuid,uuid) from public, anon;
revoke all on function public.cf_report_candidates(uuid,uuid) from public, anon;
grant execute on function public.cf_run_rules_match(uuid,uuid) to authenticated;
grant execute on function public.cf_report_candidates(uuid,uuid) to authenticated;
commit;
