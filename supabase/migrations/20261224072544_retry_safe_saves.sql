-- PROPOSED, NOT APPROVED. When the answer to a save is lost, sending it again must not save it twice. The app sends one key per form, and the
-- database remembers what that key saved. The functions without a key stay for the release before this one,
-- until 20261224040000 turns them off.
begin;
set local lock_timeout = '5s';

create table cf_recovery.saved_requests(
  actor_id uuid not null references auth.users(id) on delete cascade,
  request_key uuid not null,
  institution_id uuid not null references public.institutions(id) on delete cascade,
  operation text not null check (operation in ('lost_report', 'found_item', 'quick_intake', 'claim')),
  -- A digest, so no description or proof is kept a second time.
  content_digest text not null check (content_digest ~ '^[0-9a-f]{64}$'),
  result_id uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  primary key (actor_id, request_key)
);
create index saved_requests_institution on cf_recovery.saved_requests(institution_id);
alter table cf_recovery.saved_requests enable row level security;
revoke all on cf_recovery.saved_requests from public, anon, authenticated, service_role;

create function cf_recovery.digest(content jsonb) returns text
language sql immutable set search_path = '' as $$ select encode(sha256(convert_to(content::text, 'UTF8')), 'hex') $$;

-- What this key saved before, or null. A second request with the same key waits here until the first one has finished.
create function cf_recovery.saved_before(institution uuid, key uuid, op text, content jsonb) returns uuid
language plpgsql set search_path = '' as $$
declare
  actor uuid := auth.uid();
  earlier cf_recovery.saved_requests%rowtype;
begin
  if actor is null then raise exception 'Forbidden' using errcode = '42501'; end if;
  if key is null then raise exception 'A request key is required' using errcode = '22023'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(actor::text || key::text, 812944));
  select * into earlier from cf_recovery.saved_requests r where r.actor_id = actor and r.request_key = key;
  if not found then return null; end if;
  if (earlier.institution_id, earlier.operation, earlier.content_digest)
      is distinct from (institution, op, cf_recovery.digest(content)) then
    raise exception 'This key already saved something else' using errcode = 'CF422';
  end if;
  return earlier.result_id;
end $$;

create function cf_recovery.remember(institution uuid, key uuid, op text, content jsonb, result uuid) returns uuid
language sql set search_path = '' as $$
  insert into cf_recovery.saved_requests(actor_id, request_key, institution_id, operation, content_digest, result_id)
    values (auth.uid(), key, institution, op, cf_recovery.digest(content), result) returning result_id
$$;

create function public.cf_create_lost_report(p_institution_id uuid, p_category public.cf_category, p_description text,
  p_color text, p_location_id uuid, p_occurred_at timestamptz, p_request_key uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  content jsonb := jsonb_build_array(p_category, p_description, p_color, p_location_id, extract(epoch from p_occurred_at));
  id uuid;
begin
  perform cf_recovery.actor(p_institution_id, array['student']::public.cf_role[]);
  id := cf_recovery.saved_before(p_institution_id, p_request_key, 'lost_report', content);
  if id is not null then return id; end if;
  return cf_recovery.remember(p_institution_id, p_request_key, 'lost_report', content,
    public.cf_create_lost_report(p_institution_id, p_category, p_description, p_color, p_location_id, p_occurred_at));
end $$;

create function public.cf_register_found_item(p_institution_id uuid, p_category public.cf_category, p_description text,
  p_color text, p_location_id uuid, p_occurred_at timestamptz, p_private_evidence text, p_custody_note text, p_request_key uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  content jsonb := jsonb_build_array(p_category, p_description, p_color, p_location_id, extract(epoch from p_occurred_at),
    p_private_evidence, p_custody_note);
  id uuid;
begin
  perform cf_recovery.actor(p_institution_id, array['staff','institution_admin']::public.cf_role[]);
  id := cf_recovery.saved_before(p_institution_id, p_request_key, 'found_item', content);
  if id is not null then return id; end if;
  return cf_recovery.remember(p_institution_id, p_request_key, 'found_item', content,
    public.cf_register_found_item(p_institution_id, p_category, p_description, p_color, p_location_id, p_occurred_at,
      p_private_evidence, p_custody_note));
end $$;

create function public.cf_quick_intake(p_institution_id uuid, p_category public.cf_category,
  p_received_location_id uuid, p_custody_confirmed boolean, p_color text, p_description text,
  p_found_location_id uuid, p_found_at timestamptz, p_storage_location text, p_request_key uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  content jsonb := jsonb_build_array(p_category, p_received_location_id, p_custody_confirmed, p_color, p_description,
    p_found_location_id, extract(epoch from p_found_at), p_storage_location);
  id uuid;
begin
  perform cf_recovery.actor(p_institution_id, array['staff','institution_admin']::public.cf_role[]);
  id := cf_recovery.saved_before(p_institution_id, p_request_key, 'quick_intake', content);
  if id is not null then return id; end if;
  return cf_recovery.remember(p_institution_id, p_request_key, 'quick_intake', content,
    public.cf_quick_intake(p_institution_id, p_category, p_received_location_id, p_custody_confirmed, p_color,
      p_description, p_found_location_id, p_found_at, p_storage_location));
end $$;

create function public.cf_submit_claim(p_institution_id uuid, p_report_id uuid, p_candidate_id uuid,
  p_details text, p_context text, p_provenance text, p_request_key uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  content jsonb := jsonb_build_array(p_report_id, p_candidate_id, p_details, p_context, p_provenance);
  id uuid;
begin
  perform cf_recovery.actor(p_institution_id, array['student']::public.cf_role[]);
  id := cf_recovery.saved_before(p_institution_id, p_request_key, 'claim', content);
  if id is not null then return id; end if;
  return cf_recovery.remember(p_institution_id, p_request_key, 'claim', content,
    public.cf_submit_claim(p_institution_id, p_report_id, p_candidate_id, p_details, p_context, p_provenance));
end $$;

revoke execute on all functions in schema cf_recovery from public, anon, authenticated;
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace
    and 'p_request_key' = any (p.proargnames)
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

commit;
