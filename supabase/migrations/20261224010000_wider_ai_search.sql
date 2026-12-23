-- PROPOSED, NOT APPROVED. The AI search looked only at the 50 items closest in time, so on a busy campus the right item
-- could be left out without a word. The app now names how many it can compare, and items that share specific words
-- with the report come first. An app that names no number still gets 50, so the release before this one keeps working.
begin;
set local lock_timeout = '5s';

drop function public.cf_ai_match_context(uuid, uuid, uuid);
create function public.cf_ai_match_context(p_institution_id uuid, p_report_id uuid, p_student_id uuid,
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
revoke all on function public.cf_ai_match_context(uuid, uuid, uuid, integer) from public, anon, authenticated, service_role;
grant execute on function public.cf_ai_match_context(uuid, uuid, uuid, integer) to service_role;

commit;
