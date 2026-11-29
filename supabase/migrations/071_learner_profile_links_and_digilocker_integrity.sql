-- ═══════════════════════════════════════════════════════════════════════
-- 071 — LEARNER PROFESSIONAL LINKS + HONEST DIGILOCKER TRUST LEVELS
--
-- A pasted link is evidence, not proof. A human review of a DigiLocker
-- reference is not the same as an API-verified document. This migration
-- makes those trust levels explicit and adds an opt-in professional-link
-- section for LinkedIn, Credly, company, institution and portfolio URLs.
-- ═══════════════════════════════════════════════════════════════════════

insert into public.feature_flags(
  key,enabled,description,label,category,risk_level,lifecycle,
  learner_enabled,mentor_enabled,anonymous_enabled,is_guardrail,is_connected
) values (
  'enableLearnerProfileLinks',true,
  'Learners may save and selectively publish professional or institution links. Links are labelled as external evidence unless an authorised reviewer verifies them.',
  'Learner professional and institution links','trust','medium','active',
  null,false,true,true,true
) on conflict(key) do update set
  description=excluded.description,label=excluded.label,category=excluded.category,
  risk_level=excluded.risk_level,lifecycle=excluded.lifecycle,
  is_guardrail=excluded.is_guardrail,is_connected=excluded.is_connected;

-- Existing manual reviews must not be represented as provider verification.
update public.learner_credentials
set verification_method='digilocker_reference'
where verification_method='digilocker';

alter table public.learner_credentials
  drop constraint if exists learner_credentials_verification_method_check;
alter table public.learner_credentials
  add constraint learner_credentials_verification_method_check check(
    verification_method is null or verification_method in (
      'manual','digilocker_reference','digilocker_api','mentorpool','partner_endorsement'
    )
  );

create table public.learner_profile_links(
  id uuid primary key default gen_random_uuid(),
  learner_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check(kind in (
    'linkedin','github','portfolio','company','credly','institution','other'
  )),
  label text not null check(length(trim(label)) between 2 and 100),
  url text not null check(
    url ~ '^https://[^[:space:]]+$'
    and url !~ '^https://[^/@]+:[^/@]+@'
    and length(url)<=1000
  ),
  host text not null check(length(host) between 3 and 255),
  public_enabled boolean not null default false,
  verification_status text not null default 'self_declared'
    check(verification_status in ('self_declared','pending','verified','rejected')),
  verified_by uuid references public.profiles(id) on delete set null,
  verified_at timestamptz,
  reviewer_note text check(reviewer_note is null or length(reviewer_note)<=1200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(learner_id,url)
);
create index idx_learner_profile_links_owner on public.learner_profile_links(learner_id,created_at desc);
create index idx_learner_profile_links_review on public.learner_profile_links(verification_status,created_at)
  where verification_status='pending';
create trigger trg_touch_learner_profile_links before update on public.learner_profile_links
for each row execute function public.touch_updated_at();
alter table public.learner_profile_links enable row level security;
create policy learner_profile_links_owner_read on public.learner_profile_links
for select using(learner_id=auth.uid() or public.has_scope('verification'));

create or replace function public.learner_profile_link_host(p_url text)
returns text language plpgsql immutable as $$
declare v_host text;
begin
  if p_url is null or p_url !~ '^https://[^[:space:]]+$' or p_url ~ '^https://[^/@]+:[^/@]+@' then
    raise exception 'VALIDATION_FAILED';
  end if;
  v_host:=lower(split_part(split_part(trim(p_url),'://',2),'/',1));
  -- No local/private literal hosts. These links are never fetched by the
  -- server, but accepting them would still create misleading public proof.
  if v_host in ('localhost','localhost.localdomain')
     or v_host ~ '^(127\\.|0\\.|10\\.|192\\.168\\.|169\\.254\\.)'
     or v_host ~ '^172\\.(1[6-9]|2[0-9]|3[01])\\.'
     or v_host ~ '^\\[?::1\\]?$' then
    raise exception 'VALIDATION_FAILED';
  end if;
  return v_host;
end;$$;

create or replace function public.save_learner_profile_link(
  p_id uuid,p_kind text,p_label text,p_url text,p_public_enabled boolean
) returns json language plpgsql security definer set search_path=public as $$
declare v_uid uuid:=auth.uid(); v_id uuid; v_host text; v_existing public.learner_profile_links%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.learner_credential_flag_on('enableLearnerProfileLinks','learner') then raise exception 'FEATURE_DISABLED'; end if;
  if not exists(select 1 from public.role_memberships where user_id=v_uid and role='learner' and status='active') then raise exception 'ROLE_NOT_HELD'; end if;
  if p_kind not in ('linkedin','github','portfolio','company','credly','institution','other') then raise exception 'VALIDATION_FAILED'; end if;
  if length(trim(coalesce(p_label,''))) not between 2 and 100 then raise exception 'VALIDATION_FAILED'; end if;
  if length(trim(coalesce(p_url,'')))>1000 then raise exception 'VALIDATION_FAILED'; end if;
  if coalesce(p_public_enabled,false) and not public.learner_credential_flag_on('enablePublicLearnerProfiles','learner') then raise exception 'FEATURE_DISABLED'; end if;
  v_host:=public.learner_profile_link_host(trim(p_url));

  if p_id is null then
    if (select count(*) from public.learner_profile_links where learner_id=v_uid)>=20 then raise exception 'RATE_LIMITED'; end if;
    insert into public.learner_profile_links(learner_id,kind,label,url,host,public_enabled)
    values(v_uid,p_kind,trim(p_label),trim(p_url),v_host,coalesce(p_public_enabled,false))
    returning id into v_id;
  else
    select * into v_existing from public.learner_profile_links where id=p_id and learner_id=v_uid for update;
    if not found then raise exception 'NOT_FOUND'; end if;
    update public.learner_profile_links set kind=p_kind,label=trim(p_label),url=trim(p_url),host=v_host,
      public_enabled=coalesce(p_public_enabled,false),
      verification_status=case when url is distinct from trim(p_url) then 'pending' else verification_status end,
      verified_by=case when url is distinct from trim(p_url) then null else verified_by end,
      verified_at=case when url is distinct from trim(p_url) then null else verified_at end,
      reviewer_note=case when url is distinct from trim(p_url) then null else reviewer_note end
    where id=p_id returning id into v_id;
  end if;
  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
  values(v_uid,'learner',case when p_id is null then 'learner_profile_link.created' else 'learner_profile_link.updated' end,
    'learner_profile_link',v_id::text,jsonb_build_object('kind',p_kind,'host',v_host,'public_enabled',coalesce(p_public_enabled,false)));
  return json_build_object('id',v_id);
end;$$;

create or replace function public.delete_learner_profile_link(p_id uuid)
returns void language plpgsql security definer set search_path=public as $$
declare v_uid uuid:=auth.uid();
begin
  delete from public.learner_profile_links where id=p_id and learner_id=v_uid;
  if not found then raise exception 'NOT_FOUND'; end if;
  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id)
  values(v_uid,'learner','learner_profile_link.deleted','learner_profile_link',p_id::text);
end;$$;

create or replace function public.my_learner_profile_links()
returns table(
  id uuid,kind text,label text,url text,host text,public_enabled boolean,
  verification_status text,verified_at timestamptz,reviewer_note text,created_at timestamptz,updated_at timestamptz
) language sql stable security definer set search_path=public as $$
  select l.id,l.kind,l.label,l.url,l.host,l.public_enabled,l.verification_status,l.verified_at,
    l.reviewer_note,l.created_at,l.updated_at
  from public.learner_profile_links l where l.learner_id=auth.uid() order by l.created_at desc
$$;

create or replace function public.public_learner_profile_links(p_username text)
returns table(
  id uuid,kind text,label text,url text,host text,verification_status text,verified_at timestamptz
) language plpgsql stable security definer set search_path=public as $$
begin
  if not public.learner_credential_flag_on('enablePublicLearnerProfiles',null)
     or not public.learner_credential_flag_on('enableLearnerProfileLinks',null) then return; end if;
  return query
  select l.id,l.kind,l.label,l.url,l.host,l.verification_status,l.verified_at
  from public.learner_profile_links l
  join public.profiles p on p.id=l.learner_id
  join public.learner_credential_profiles cp on cp.user_id=l.learner_id and cp.public_enabled
  where lower(p.username)=lower(trim(p_username)) and l.public_enabled
  order by l.kind,l.created_at;
end;$$;

create or replace function public.admin_list_learner_profile_links(p_status text default 'pending',p_limit integer default 100)
returns table(
  id uuid,learner_id uuid,learner_name text,learner_username text,kind text,label text,url text,host text,
  verification_status text,created_at timestamptz
) language plpgsql stable security definer set search_path=public as $$
begin
  if not public.has_scope('verification') then raise exception 'SCOPE_REQUIRED'; end if;
  return query
  select l.id,l.learner_id,p.full_name,p.username,l.kind,l.label,l.url,l.host,l.verification_status,l.created_at
  from public.learner_profile_links l join public.profiles p on p.id=l.learner_id
  where p_status is null or l.verification_status=p_status
  order by l.created_at asc limit least(greatest(coalesce(p_limit,100),1),500);
end;$$;

create or replace function public.admin_review_learner_profile_link(
  p_link_id uuid,p_decision text,p_note text
) returns void language plpgsql security definer set search_path=public as $$
declare v_uid uuid:=auth.uid();
begin
  if not public.has_scope('verification') then raise exception 'SCOPE_REQUIRED'; end if;
  if p_decision not in ('approve','reject') then raise exception 'VALIDATION_FAILED'; end if;
  if p_note is null or length(trim(p_note))<5 then raise exception 'REASON_REQUIRED'; end if;
  update public.learner_profile_links set
    verification_status=case when p_decision='approve' then 'verified' else 'rejected' end,
    verified_by=case when p_decision='approve' then v_uid else null end,
    verified_at=case when p_decision='approve' then now() else null end,
    reviewer_note=trim(p_note)
  where id=p_link_id;
  if not found then raise exception 'NOT_FOUND'; end if;
  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,reason,metadata)
  values(v_uid,'admin','learner_profile_link.reviewed','learner_profile_link',p_link_id::text,trim(p_note),
    jsonb_build_object('decision',p_decision));
end;$$;

-- Human review of a consented DigiLocker reference is explicitly distinct
-- from provider/API verification.
create or replace function public.admin_review_learner_credential(
  p_credential_id uuid,p_decision text,p_method text,p_note text
) returns void language plpgsql security definer set search_path=public as $$
declare v_uid uuid:=auth.uid(); v_c public.learner_credentials%rowtype; v_d public.learner_digilocker_requests%rowtype;
begin
  if not public.has_scope('verification') then raise exception 'SCOPE_REQUIRED'; end if;
  if p_decision not in ('approve','reject') then raise exception 'VALIDATION_FAILED'; end if;
  if p_method not in ('manual','digilocker_reference') then raise exception 'VALIDATION_FAILED'; end if;
  if p_note is null or length(trim(p_note))<5 then raise exception 'REASON_REQUIRED'; end if;
  select * into v_c from public.learner_credentials where id=p_credential_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if p_method='digilocker_reference' then
    if v_c.evidence_source<>'digilocker' then raise exception 'CONFLICT'; end if;
    select * into v_d from public.learner_digilocker_requests where credential_id=p_credential_id;
    if not found then raise exception 'CONFLICT'; end if;
  end if;
  update public.learner_credentials set
    verification_status=case when p_decision='approve' then 'verified' else 'rejected' end,
    verification_method=case when p_decision='approve' then p_method else null end,
    verified_by=case when p_decision='approve' then v_uid else null end,
    verified_at=case when p_decision='approve' then now() else null end,
    reviewer_note=trim(p_note)
  where id=p_credential_id;
  update public.learner_digilocker_requests set
    status=case when p_decision='approve' then 'verified' else 'rejected' end,
    reviewed_by=v_uid,reviewed_at=now()
  where credential_id=p_credential_id;
  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,reason,metadata)
  values(v_uid,'admin','learner_credential.reviewed','learner_credential',p_credential_id::text,trim(p_note),
    jsonb_build_object('decision',p_decision,'method',p_method));
end;$$;

-- Called only by a trusted DigiLocker requester integration after consent,
-- token exchange and document validation have completed. The app never calls
-- this from a learner or administrator browser request.
create or replace function public.record_digilocker_provider_verification(
  p_request_id uuid,p_provider_reference text,p_provider_metadata jsonb
) returns void language plpgsql security definer set search_path=public as $$
declare v_request public.learner_digilocker_requests%rowtype;
begin
  select * into v_request from public.learner_digilocker_requests where id=p_request_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_request.status not in ('pending','verified') then raise exception 'CONFLICT'; end if;
  if p_provider_reference is null or length(trim(p_provider_reference))<3 then raise exception 'VALIDATION_FAILED'; end if;
  update public.learner_digilocker_requests set status='verified',provider_reference=trim(p_provider_reference),
    provider_metadata=coalesce(p_provider_metadata,'{}'::jsonb),reviewed_by=null,reviewed_at=now()
  where id=p_request_id;
  update public.learner_credentials set verification_status='verified',verification_method='digilocker_api',
    verified_by=null,verified_at=now(),reviewer_note='Verified through the configured DigiLocker requester integration.'
  where id=v_request.credential_id;
  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
  values(null,'system','learner_credential.digilocker_provider_verified','learner_credential',v_request.credential_id::text,
    jsonb_build_object('request_id',p_request_id,'provider_reference',trim(p_provider_reference)));
end;$$;

revoke all on function public.learner_profile_link_host(text) from public;
revoke all on function public.save_learner_profile_link(uuid,text,text,text,boolean) from public;
revoke all on function public.delete_learner_profile_link(uuid) from public;
revoke all on function public.my_learner_profile_links() from public;
revoke all on function public.public_learner_profile_links(text) from public;
revoke all on function public.admin_list_learner_profile_links(text,integer) from public;
revoke all on function public.admin_review_learner_profile_link(uuid,text,text) from public;
revoke all on function public.record_digilocker_provider_verification(uuid,text,jsonb) from public;

grant execute on function public.save_learner_profile_link(uuid,text,text,text,boolean) to authenticated;
grant execute on function public.delete_learner_profile_link(uuid) to authenticated;
grant execute on function public.my_learner_profile_links() to authenticated;
grant execute on function public.public_learner_profile_links(text) to anon,authenticated;
grant execute on function public.admin_list_learner_profile_links(text,integer) to authenticated;
grant execute on function public.admin_review_learner_profile_link(uuid,text,text) to authenticated;
grant execute on function public.record_digilocker_provider_verification(uuid,text,jsonb) to service_role;
