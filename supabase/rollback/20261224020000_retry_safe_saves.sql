-- Takes back 20261224020000_retry_safe_saves. Roll the app back first. Needs the project owner's approval, like a migration.
-- Forgets which forms were already saved. Reports, items and claims stay as they are.
begin;
set local lock_timeout = '5s';

drop function public.cf_create_lost_report(uuid, public.cf_category, text, text, uuid, timestamptz, uuid);
drop function public.cf_register_found_item(uuid, public.cf_category, text, text, uuid, timestamptz, text, text, uuid);
drop function public.cf_quick_intake(uuid, public.cf_category, uuid, boolean, text, text, uuid, timestamptz, text, uuid);
drop function public.cf_submit_claim(uuid, uuid, uuid, text, text, text, uuid);
drop function cf_recovery.remember(uuid, uuid, text, jsonb, uuid);
drop function cf_recovery.saved_before(uuid, uuid, text, jsonb);
drop function cf_recovery.digest(jsonb);
drop table cf_recovery.saved_requests;

commit;
