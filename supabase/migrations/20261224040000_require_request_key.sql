-- PROPOSED, NOT APPROVED. Turns off saving without a request key, so nothing can go around the retry-safe functions of 20261224020000.
-- Apply it only when the app that sends keys has been live for a while. The release before it (4a93273) can't save anything afterwards.
begin;
set local lock_timeout = '5s';

-- Refuses while the old app may still be in use: the newest record must have been saved with a key. An empty database passes.
do $$
declare newest uuid;
begin
  select r.id into newest from (
    select id, created_at from public.lost_reports
    union all select id, created_at from public.found_items
    union all select id, created_at from public.claims) r
  order by r.created_at desc limit 1;
  if newest is not null and not exists (select from cf_recovery.saved_requests s where s.result_id = newest) then
    raise exception 'The newest record was saved without a request key. Deploy the app that sends keys and save something with it first'
      using errcode = '55000';
  end if;
end $$;

-- The functions stay, because the ones with a key call them as their owner. Nobody else can.
revoke all on function public.cf_create_lost_report(uuid, public.cf_category, text, text, uuid, timestamptz)
  from public, anon, authenticated, service_role;
revoke all on function public.cf_register_found_item(uuid, public.cf_category, text, text, uuid, timestamptz, text, text)
  from public, anon, authenticated, service_role;
revoke all on function public.cf_quick_intake(uuid, public.cf_category, uuid, boolean, text, text, uuid, timestamptz, text)
  from public, anon, authenticated, service_role;
revoke all on function public.cf_submit_claim(uuid, uuid, uuid, text, text, text)
  from public, anon, authenticated, service_role;

commit;
