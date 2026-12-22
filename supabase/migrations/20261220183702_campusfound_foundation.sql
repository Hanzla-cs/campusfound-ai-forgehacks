-- Phase 1. Run only on a dedicated CampusFound development project.
-- No demo users or real student identifiers are created by this migration.
begin;
create type public.cf_role as enum ('student','staff','institution_admin');
create type public.cf_category as enum ('electronics','bags','wallets','keys','clothing','stationery','bottles','other');
create type public.cf_report_status as enum ('open','claim_pending','resolved','closed');
create type public.cf_inventory_status as enum ('available','reserved','returned');
create type public.cf_claim_status as enum ('submitted','approved','rejected','returned','withdrawn');
create table public.institutions (
 id uuid primary key default gen_random_uuid(), name text not null check (length(trim(name)) between 1 and 120),
 created_at timestamptz not null default now()
);
create table public.memberships (
 institution_id uuid not null references public.institutions(id), user_id uuid not null references auth.users(id),
 role public.cf_role not null, active boolean not null default true, created_at timestamptz not null default now(),
 primary key (institution_id,user_id)
);
create table public.campus_locations (
 id uuid primary key default gen_random_uuid(), institution_id uuid not null references public.institutions(id), name text not null check(length(trim(name)) between 1 and 120),
 unique(institution_id,id), unique(institution_id,name)
);
create table public.lost_reports (
 id uuid primary key default gen_random_uuid(), institution_id uuid not null references public.institutions(id),
 owner_id uuid not null, category public.cf_category not null, description text not null check(length(trim(description)) between 3 and 500),
 color text check(length(color)<=50), location_id uuid, occurred_at timestamptz not null, status public.cf_report_status not null default 'open',
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(institution_id,id), unique(institution_id,id,owner_id),
 foreign key(institution_id,owner_id) references public.memberships(institution_id,user_id),
 foreign key(institution_id,location_id) references public.campus_locations(institution_id,id)
);
create table public.found_items (
 id uuid primary key default gen_random_uuid(), institution_id uuid not null references public.institutions(id),
 registered_by uuid not null, category public.cf_category not null, description text not null check(length(trim(description)) between 3 and 500),
 color text check(length(color)<=50), location_id uuid, occurred_at timestamptz not null, status public.cf_inventory_status not null default 'available',
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(institution_id,id),
 foreign key(institution_id,registered_by) references public.memberships(institution_id,user_id),
 foreign key(institution_id,location_id) references public.campus_locations(institution_id,id)
);
create table public.found_evidence (
 institution_id uuid not null, item_id uuid primary key, identifying_detail text not null check(length(trim(identifying_detail)) between 3 and 1000),
 custody_note text check(length(custody_note)<=500),
 foreign key(institution_id,item_id) references public.found_items(institution_id,id)
);
create table public.item_images (
 id uuid primary key default gen_random_uuid(), institution_id uuid not null references public.institutions(id),
 report_id uuid, found_item_id uuid, object_path text not null unique check(length(object_path)<=300),
 created_at timestamptz not null default now(),
 check(num_nonnulls(report_id,found_item_id)=1),
 foreign key(institution_id,report_id) references public.lost_reports(institution_id,id),
 foreign key(institution_id,found_item_id) references public.found_items(institution_id,id)
);
create table public.match_candidates (
 id uuid primary key default gen_random_uuid(), institution_id uuid not null, report_id uuid not null, found_item_id uuid not null,
 rank smallint not null check(rank between 1 and 3), score numeric(5,4) not null check(score between 0 and 1),
 method text not null check(method in ('semantic','multimodal','rules_only')), version text not null check(length(version) between 1 and 80),
 reasons jsonb not null check(jsonb_typeof(reasons)='array'), created_at timestamptz not null default now(),
 foreign key(institution_id,report_id) references public.lost_reports(institution_id,id),
 foreign key(institution_id,found_item_id) references public.found_items(institution_id,id),
 unique(institution_id,report_id,found_item_id,id), unique(report_id,found_item_id), unique(report_id,rank)
);
create table public.claims (
 id uuid primary key default gen_random_uuid(), institution_id uuid not null, report_id uuid not null, found_item_id uuid not null,
 candidate_id uuid not null, claimant_id uuid not null, status public.cf_claim_status not null default 'submitted',
 decision_by uuid, decided_at timestamptz, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 foreign key(institution_id,report_id,claimant_id) references public.lost_reports(institution_id,id,owner_id),
 foreign key(institution_id,report_id,found_item_id,candidate_id) references public.match_candidates(institution_id,report_id,found_item_id,id),
 foreign key(institution_id,decision_by) references public.memberships(institution_id,user_id),
 unique(institution_id,id), unique(institution_id,id,found_item_id),
 check((decision_by is null)=(decided_at is null)),
 check(status not in ('approved','rejected','returned') or decision_by is not null)
);
create unique index cf_one_open_claim_per_pair on public.claims(report_id,found_item_id) where status in ('submitted','approved');
create unique index cf_one_approved_or_returned_per_item on public.claims(found_item_id) where status in ('approved','returned');
create table public.claim_evidence (
 institution_id uuid not null, claim_id uuid primary key, evidence text not null check(length(trim(evidence)) between 3 and 1000),
 foreign key(institution_id,claim_id) references public.claims(institution_id,id)
);
create table public.verification_events (
 id uuid primary key default gen_random_uuid(), institution_id uuid not null, claim_id uuid not null, actor_id uuid not null,
 reason_code text not null check(length(reason_code) between 1 and 80), created_at timestamptz not null default now(),
 foreign key(institution_id,claim_id) references public.claims(institution_id,id),
 foreign key(institution_id,actor_id) references public.memberships(institution_id,user_id)
);
create table public.handover_authorizations (
 id uuid primary key default gen_random_uuid(), institution_id uuid not null, claim_id uuid not null, found_item_id uuid not null,
 token_digest text not null unique check(token_digest ~ '^[0-9a-f]{64}$'), expires_at timestamptz not null,
 consumed_at timestamptz, revoked_at timestamptz, created_at timestamptz not null default now(),
 foreign key(institution_id,claim_id,found_item_id) references public.claims(institution_id,id,found_item_id),
 check(expires_at>created_at), check(consumed_at is null or (consumed_at>=created_at and consumed_at<=expires_at and revoked_at is null))
);
create unique index cf_one_consumed_handover_per_item on public.handover_authorizations(found_item_id) where consumed_at is not null;
create table public.case_events (
 id uuid primary key default gen_random_uuid(), institution_id uuid not null references public.institutions(id), actor_id uuid not null,
 entity_kind text not null check(entity_kind in ('report','item','claim','handover')),
 entity_id uuid not null, event_kind text not null check(event_kind in ('lost_reported','found_registered','claim_submitted','claim_approved','claim_rejected','pickup_issued','returned')),
 created_at timestamptz not null default now(),
 foreign key(institution_id,actor_id) references public.memberships(institution_id,user_id)
);
create index cf_reports_owner on public.lost_reports(institution_id,owner_id,created_at desc);
create index cf_inventory_status on public.found_items(institution_id,status,category,occurred_at);
create index cf_claim_queue on public.claims(institution_id,status,created_at);
create index cf_case_history on public.case_events(institution_id,entity_kind,entity_id,created_at);

-- RLS predicates run with a fixed search_path. Nothing trusts user-supplied role claims.
create function public.cf_has_role(p_institution_id uuid,p_roles public.cf_role[]) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.memberships m
 where m.institution_id=p_institution_id and m.user_id=auth.uid() and m.active and m.role=any(p_roles))
$$;
revoke all on function public.cf_has_role(uuid,public.cf_role[]) from public,anon;
grant execute on function public.cf_has_role(uuid,public.cf_role[]) to authenticated;
-- Deny direct client mutations wholesale. Explicitly grant scoped read access only.
do $$ declare t text; begin
 foreach t in array array['institutions','memberships','campus_locations','lost_reports','found_items','found_evidence','item_images','match_candidates','claims','claim_evidence','verification_events','handover_authorizations','case_events'] loop
 execute format('alter table public.%I enable row level security',t);
 execute format('revoke all on public.%I from public, anon, authenticated',t);
 end loop;
end $$;
grant select on public.institutions,public.memberships,public.campus_locations,public.lost_reports,public.found_items,public.found_evidence,public.claims,public.claim_evidence,public.verification_events,public.case_events to authenticated;
create policy cf_membership_self on public.memberships for select to authenticated using(user_id=auth.uid() and active);
create policy cf_institution_member on public.institutions for select to authenticated using(public.cf_has_role(id,array['student','staff','institution_admin']::public.cf_role[]));
create policy cf_location_member on public.campus_locations for select to authenticated using(public.cf_has_role(institution_id,array['student','staff','institution_admin']::public.cf_role[]));
create policy cf_report_owner on public.lost_reports for select to authenticated using(owner_id=auth.uid() and public.cf_has_role(institution_id,array['student']::public.cf_role[]));
create policy cf_inventory_staff on public.found_items for select to authenticated using(public.cf_has_role(institution_id,array['staff','institution_admin']::public.cf_role[]));
create policy cf_evidence_staff on public.found_evidence for select to authenticated using(public.cf_has_role(institution_id,array['staff','institution_admin']::public.cf_role[]));
create policy cf_claim_read on public.claims for select to authenticated using((claimant_id=auth.uid() and public.cf_has_role(institution_id,array['student']::public.cf_role[])) or public.cf_has_role(institution_id,array['staff','institution_admin']::public.cf_role[]));
create policy cf_claim_evidence_staff on public.claim_evidence for select to authenticated using(public.cf_has_role(institution_id,array['staff','institution_admin']::public.cf_role[]));
create policy cf_verification_staff on public.verification_events for select to authenticated using(public.cf_has_role(institution_id,array['staff','institution_admin']::public.cf_role[]));
create policy cf_events_staff on public.case_events for select to authenticated using(public.cf_has_role(institution_id,array['staff','institution_admin']::public.cf_role[]));
-- No client grants/policies for candidates, image metadata or handover authorization digests yet.
-- Future controlled server RPCs must return safe role-scoped projections.

-- Only two Phase 1 write operations: authenticated, role-scoped RPCs with atomic audit record.
create function public.cf_create_lost_report(
 p_institution_id uuid,p_category public.cf_category,p_description text,p_color text,p_location_id uuid,p_occurred_at timestamptz
) returns uuid language plpgsql security definer set search_path='' as $$
 declare v_id uuid; v_actor uuid:=auth.uid();
 begin
 if v_actor is null or not public.cf_has_role(p_institution_id,array['student']::public.cf_role[]) then raise exception 'forbidden' using errcode='42501'; end if;
 if p_occurred_at is null or p_occurred_at>now()+interval '1 day' then raise exception 'invalid occurrence' using errcode='22023'; end if;
 insert into public.lost_reports(institution_id,owner_id,category,description,color,location_id,occurred_at)
 values(p_institution_id,v_actor,p_category,trim(p_description),p_color,p_location_id,p_occurred_at) returning id into v_id;
 insert into public.case_events(institution_id,actor_id,entity_kind,entity_id,event_kind) values(p_institution_id,v_actor,'report',v_id,'lost_reported');
 return v_id;
 end $$;
create function public.cf_register_found_item(
 p_institution_id uuid,p_category public.cf_category,p_description text,p_color text,p_location_id uuid,p_occurred_at timestamptz,p_private_evidence text,p_custody_note text
) returns uuid language plpgsql security definer set search_path='' as $$
 declare v_id uuid; v_actor uuid:=auth.uid();
 begin
 if v_actor is null or not public.cf_has_role(p_institution_id,array['staff','institution_admin']::public.cf_role[]) then raise exception 'forbidden' using errcode='42501'; end if;
 if p_occurred_at is null or p_occurred_at>now()+interval '1 day' then raise exception 'invalid occurrence' using errcode='22023'; end if;
 insert into public.found_items(institution_id,registered_by,category,description,color,location_id,occurred_at)
 values(p_institution_id,v_actor,p_category,trim(p_description),p_color,p_location_id,p_occurred_at) returning id into v_id;
 insert into public.found_evidence(institution_id,item_id,identifying_detail,custody_note) values(p_institution_id,v_id,trim(p_private_evidence),p_custody_note);
 insert into public.case_events(institution_id,actor_id,entity_kind,entity_id,event_kind) values(p_institution_id,v_actor,'item',v_id,'found_registered');
 return v_id;
 end $$;
revoke all on function public.cf_create_lost_report(uuid,public.cf_category,text,text,uuid,timestamptz) from public,anon;
revoke all on function public.cf_register_found_item(uuid,public.cf_category,text,text,uuid,timestamptz,text,text) from public,anon;
grant execute on function public.cf_create_lost_report(uuid,public.cf_category,text,text,uuid,timestamptz) to authenticated;
grant execute on function public.cf_register_found_item(uuid,public.cf_category,text,text,uuid,timestamptz,text,text) to authenticated;
-- Private bucket, deliberately no client object policies until verified upload phase.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('campusfound-items','campusfound-items',false,5242880,array['image/jpeg','image/png','image/webp'])
 on conflict(id) do nothing;
do $$ begin if exists(select 1 from storage.buckets where id='campusfound-items' and public) then raise exception 'CampusFound bucket must be private'; end if; end $$;
commit;
