-- Takes back 20261224080000_require_request_key. Run it BEFORE rolling the app back to 4a93273, which can't save anything without it.
-- Needs the project owner's approval, like a migration. Changes permissions only.
begin;
set local lock_timeout = '5s';

grant execute on function public.cf_create_lost_report(uuid, public.cf_category, text, text, uuid, timestamptz)
  to authenticated, service_role;
grant execute on function public.cf_register_found_item(uuid, public.cf_category, text, text, uuid, timestamptz, text, text)
  to authenticated, service_role;
grant execute on function public.cf_quick_intake(uuid, public.cf_category, uuid, boolean, text, text, uuid, timestamptz, text)
  to authenticated;
grant execute on function public.cf_submit_claim(uuid, uuid, uuid, text, text, text)
  to authenticated;

commit;
