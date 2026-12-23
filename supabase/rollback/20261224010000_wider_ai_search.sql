-- Takes back 20261224010000_wider_ai_search. Roll the app back first. Needs the project owner's approval, like a migration.
-- Loses no data.
begin;
set local lock_timeout = '5s';

drop function public.cf_ai_match_context(uuid, uuid, uuid, integer);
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
revoke all on function public.cf_ai_match_context(uuid, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.cf_ai_match_context(uuid, uuid, uuid) to service_role;

commit;
