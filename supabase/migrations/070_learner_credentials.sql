-- ═══════════════════════════════════════════════════════════════════════
--  070 — LEARNER CREDENTIAL WALLET, PUBLIC PROOF + PARTNER ENDORSEMENT
--
--  A learner may publish evidence, but the public view always labels the
--  trust level: self-declared, external link, Learning-Partner endorsed,
--  MentorPool-issued, manually verified, or DigiLocker-verified. A URL is
--  evidence, not verification. DigiLocker remains OFF until the operator
--  has approved Requester access and configured the connector.
-- ═══════════════════════════════════════════════════════════════════════

insert into public.feature_flags(
  key,enabled,description,label,category,risk_level,lifecycle,
  learner_enabled,mentor_enabled,anonymous_enabled,is_guardrail,is_connected
) values
  ('enableLearnerCredentials',true,
   'Learners can keep a structured credential wallet for exam results, education, employment, certificates, courses and badges. Every item displays its evidence and verification level.',
   'Learner credential wallet','trust','medium','active',null,false,false,true,true),
  ('enablePublicLearnerProfiles',false,
   'Learners may explicitly publish a minimal profile and selected credentials. Private contact details, reviewer notes and non-public credentials are never projected.',
   'Public learner credibility profiles','trust','high','beta',null,false,true,true,true),
  ('enableCredentialEndorsements',true,
   'A verified Learning Partner can confirm a course credential that names them as instructor. Endorsement does not verify unrelated exams, employment or qualifications.',
   'Learning Partner course endorsements','trust','medium','active',null,null,false,true,true),
  ('enableDigiLockerCredentials',false,
   'Allow consented DigiLocker credential import/review. Keep OFF until approved Requester credentials, callback URLs and operational review are configured.',
   'DigiLocker credential verification','trust','high','planned',null,false,false,true,true)
on conflict(key) do update set
  description=excluded.description,label=excluded.label,category=excluded.category,
  risk_level=excluded.risk_level,lifecycle=excluded.lifecycle,
  is_guardrail=excluded.is_guardrail,is_connected=excluded.is_connected;

create table public.learner_credential_profiles(
  user_id uuid primary key references public.profiles(id) on delete cascade,
  headline text check (headline is null or length(trim(headline)) between 3 and 160),
  summary text check (summary is null or length(summary)<=1200),
  public_enabled boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.learner_credentials(
  id uuid primary key default gen_random_uuid(),
  learner_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check(kind in (
    'exam_result','school','college','certification','employment','course','badge','other'
  )),
  title text not null check(length(trim(title)) between 3 and 180),
  issuer_name text not null check(length(trim(issuer_name)) between 2 and 180),
  field_of_study text check(field_of_study is null or length(field_of_study)<=180),
  result_summary text check(result_summary is null or length(result_summary)<=500),
  credential_id text check(credential_id is null or length(credential_id)<=180),
  evidence_source text not null default 'self_declared'
    check(evidence_source in ('self_declared','external_link','digilocker','mentorpool')),
  evidence_url text check(
    evidence_url is null or (
      evidence_url ~ '^https://[^[:space:]]+$'
      and evidence_url !~ '^https://[^/@]+:[^/@]+@'
      and length(evidence_url)<=1000
    )
  ),
  evidence_host text check(evidence_host is null or length(evidence_host)<=255),
  started_on date,
  completed_on date,
  expires_on date,
  instructor_user_id uuid references public.profiles(id) on delete set null,
  instructor_name text check(instructor_name is null or length(instructor_name)<=180),
  duration_months integer check(duration_months is null or duration_months between 1 and 240),
  public_enabled boolean not null default false,
  verification_status text not null default 'self_declared'
    check(verification_status in ('self_declared','pending','verified','rejected')),
  verification_method text check(verification_method is null or verification_method in (
    'manual','digilocker','mentorpool','partner_endorsement'
  )),
  verified_by uuid references public.profiles(id) on delete set null,
  verified_at timestamptz,
  reviewer_note text check(reviewer_note is null or length(reviewer_note)<=1200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint learner_credential_date_order check(
    started_on is null or completed_on is null or completed_on>=started_on
  ),
  constraint learner_credential_expiry_order check(
    completed_on is null or expires_on is null or expires_on>=completed_on
  ),
  constraint learner_credential_no_self_instructor check(
    instructor_user_id is null or instructor_user_id<>learner_id
  )
);
create index idx_learner_credentials_owner on public.learner_credentials(learner_id,created_at desc);
create index idx_learner_credentials_review on public.learner_credentials(verification_status,created_at)
  where verification_status='pending';

create table public.learner_credential_endorsements(
  id uuid primary key default gen_random_uuid(),
  credential_id uuid not null references public.learner_credentials(id) on delete cascade,
  partner_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'pending' check(status in ('pending','accepted','declined','revoked')),
  request_note text check(request_note is null or length(request_note)<=500),
  response_note text check(response_note is null or length(response_note)<=500),
  requested_at timestamptz not null default now(),
  responded_at timestamptz,
  unique(credential_id,partner_id)
);
create index idx_credential_endorsements_partner on public.learner_credential_endorsements(partner_id,status,requested_at);

create table public.learner_digilocker_requests(
  id uuid primary key default gen_random_uuid(),
  learner_id uuid not null references public.profiles(id) on delete cascade,
  credential_id uuid not null references public.learner_credentials(id) on delete cascade,
  document_uri text not null check(length(trim(document_uri)) between 3 and 1000),
  issuer_id text check(issuer_id is null or length(issuer_id)<=180),
  document_type text check(document_type is null or length(document_type)<=180),
  consented_at timestamptz not null,
  status text not null default 'pending' check(status in ('pending','verified','rejected','cancelled')),
  provider_reference text unique,
  provider_metadata jsonb not null default '{}'::jsonb,
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  unique(credential_id)
);

create trigger trg_touch_learner_credential_profiles before update on public.learner_credential_profiles
for each row execute function public.touch_updated_at();
create trigger trg_touch_learner_credentials before update on public.learner_credentials
for each row execute function public.touch_updated_at();

alter table public.learner_credential_profiles enable row level security;
alter table public.learner_credentials enable row level security;
alter table public.learner_credential_endorsements enable row level security;
alter table public.learner_digilocker_requests enable row level security;

create policy learner_credential_profile_owner_read on public.learner_credential_profiles
for select using(user_id=auth.uid() or public.has_scope('verification'));
create policy learner_credentials_owner_read on public.learner_credentials
for select using(learner_id=auth.uid() or public.has_scope('verification'));
/**
 * ⚠️  AN UNQUALIFIED COLUMN NAME CAPTURED THE WRONG TABLE, AND THE ONLY
 *     REASON WE FOUND OUT IS THAT THE TYPES DID NOT MATCH.
 *
 *     This read `c.id = credential_id`. Unqualified, so Postgres resolves it
 *     against the INNERMOST scope — `learner_credentials c` — which has its
 *     own `credential_id text` column at line 51: the issuer's certificate
 *     number. Not the outer table's uuid foreign key.
 *
 *     So the policy compared each credential's uuid primary key to its own
 *     printed certificate reference, and Postgres refused with
 *     `operator does not exist: uuid = text`.
 *
 *     ⚠️  HAD BOTH COLUMNS BEEN uuid, THIS WOULD HAVE COMPILED AND BEEN
 *         SILENTLY WRONG. `c.id = c.credential_id` matches nothing, so the
 *         `exists` would always be false and every endorsement would have
 *         been invisible to the learner whose credential it endorses — while
 *         the partner who wrote it could still see it. A learner would be
 *         told nobody had endorsed them. The type mismatch is the only thing
 *         that turned a silent access bug into a loud one.
 *
 *     Qualified explicitly. `learner_credential_endorsements.credential_id`
 *     rather than an alias, because a policy has no alias for its own table
 *     and the full name is the only unambiguous way to say it.
 */
create policy learner_credential_endorsement_party_read on public.learner_credential_endorsements
for select using(
  partner_id=auth.uid() or exists(
    select 1 from public.learner_credentials c
     where c.id = learner_credential_endorsements.credential_id
       and c.learner_id = auth.uid()
  ) or public.has_scope('verification')
);
create policy learner_digilocker_request_owner_read on public.learner_digilocker_requests
for select using(learner_id=auth.uid() or public.has_scope('verification'));

create or replace function public.learner_credential_flag_on(p_key text,p_role text default 'learner')
returns boolean language sql stable security definer set search_path=public as $$
  select coalesce((select enabled from public.feature_flags_for_current_user(p_role) where key=p_key),false)
$$;
revoke all on function public.learner_credential_flag_on(text,text) from public;
grant execute on function public.learner_credential_flag_on(text,text) to authenticated,anon,service_role;

create or replace function public.upsert_learner_credential_profile(
  p_headline text,p_summary text,p_public_enabled boolean
) returns void language plpgsql security definer set search_path=public as $$
declare v_uid uuid:=auth.uid();
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.learner_credential_flag_on('enableLearnerCredentials','learner') then raise exception 'FEATURE_DISABLED'; end if;
  if not exists(select 1 from public.role_memberships where user_id=v_uid and role='learner' and status='active') then
    raise exception 'ROLE_NOT_HELD';
  end if;
  if coalesce(p_public_enabled,false) and not public.learner_credential_flag_on('enablePublicLearnerProfiles','learner') then
    raise exception 'FEATURE_DISABLED';
  end if;
  insert into public.learner_credential_profiles(user_id,headline,summary,public_enabled)
  values(v_uid,nullif(trim(p_headline),''),nullif(trim(p_summary),''),coalesce(p_public_enabled,false))
  on conflict(user_id) do update set headline=excluded.headline,summary=excluded.summary,
    public_enabled=excluded.public_enabled,updated_at=now();
  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
  values(v_uid,'learner','learner_credential.profile_updated','learner_credential_profile',v_uid::text,
    jsonb_build_object('public_enabled',coalesce(p_public_enabled,false)));
end;$$;

create or replace function public.create_learner_credential(
  p_kind text,p_title text,p_issuer_name text,p_field_of_study text,
  p_result_summary text,p_credential_id text,p_evidence_url text,
  p_started_on date,p_completed_on date,p_expires_on date,
  p_instructor_name text,p_duration_months integer,p_public_enabled boolean
) returns json language plpgsql security definer set search_path=public as $$
declare v_uid uuid:=auth.uid(); v_id uuid; v_source text; v_host text;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.learner_credential_flag_on('enableLearnerCredentials','learner') then raise exception 'FEATURE_DISABLED'; end if;
  if not exists(select 1 from public.role_memberships where user_id=v_uid and role='learner' and status='active') then raise exception 'ROLE_NOT_HELD'; end if;
  if coalesce(p_public_enabled,false) and not public.learner_credential_flag_on('enablePublicLearnerProfiles','learner') then raise exception 'FEATURE_DISABLED'; end if;
  if p_kind not in ('exam_result','school','college','certification','employment','course','badge','other') then raise exception 'VALIDATION_FAILED'; end if;
  if p_evidence_url is not null and trim(p_evidence_url)<>'' then
    if p_evidence_url !~ '^https://[^[:space:]]+$' or p_evidence_url ~ '^https://[^/@]+:[^/@]+@' then raise exception 'VALIDATION_FAILED'; end if;
    v_source:='external_link';
    v_host:=lower(split_part(split_part(p_evidence_url,'://',2),'/',1));
  else v_source:='self_declared'; v_host:=null; end if;
  insert into public.learner_credentials(
    learner_id,kind,title,issuer_name,field_of_study,result_summary,credential_id,
    evidence_source,evidence_url,evidence_host,started_on,completed_on,expires_on,
    instructor_name,duration_months,public_enabled,verification_status
  ) values(
    v_uid,p_kind,trim(p_title),trim(p_issuer_name),nullif(trim(p_field_of_study),''),
    nullif(trim(p_result_summary),''),nullif(trim(p_credential_id),''),v_source,
    nullif(trim(p_evidence_url),''),v_host,p_started_on,p_completed_on,p_expires_on,
    nullif(trim(p_instructor_name),''),p_duration_months,coalesce(p_public_enabled,false),'self_declared'
  ) returning id into v_id;
  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
  values(v_uid,'learner','learner_credential.created','learner_credential',v_id::text,
    jsonb_build_object('kind',p_kind,'evidence_source',v_source,'public_enabled',coalesce(p_public_enabled,false)));
  return json_build_object('id',v_id);
end;$$;

create or replace function public.update_learner_credential(
  p_id uuid,p_title text,p_issuer_name text,p_field_of_study text,p_result_summary text,
  p_credential_id text,p_evidence_url text,p_started_on date,p_completed_on date,
  p_expires_on date,p_instructor_name text,p_duration_months integer,p_public_enabled boolean
) returns void language plpgsql security definer set search_path=public as $$
declare v_uid uuid:=auth.uid(); v_old public.learner_credentials%rowtype; v_source text; v_host text; v_evidence_changed boolean;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  select * into v_old from public.learner_credentials where id=p_id and learner_id=v_uid for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if coalesce(p_public_enabled,false) and not public.learner_credential_flag_on('enablePublicLearnerProfiles','learner') then raise exception 'FEATURE_DISABLED'; end if;
  if p_evidence_url is not null and trim(p_evidence_url)<>'' then
    if p_evidence_url !~ '^https://[^[:space:]]+$' or p_evidence_url ~ '^https://[^/@]+:[^/@]+@' then raise exception 'VALIDATION_FAILED'; end if;
    v_source:=case when v_old.evidence_source in ('digilocker','mentorpool') then v_old.evidence_source else 'external_link' end;
    v_host:=lower(split_part(split_part(p_evidence_url,'://',2),'/',1));
  else v_source:=case when v_old.evidence_source in ('digilocker','mentorpool') then v_old.evidence_source else 'self_declared' end; v_host:=null; end if;
  v_evidence_changed := row(trim(p_title),trim(p_issuer_name),nullif(trim(p_credential_id),''),nullif(trim(p_evidence_url),''),p_completed_on)
    is distinct from row(v_old.title,v_old.issuer_name,v_old.credential_id,v_old.evidence_url,v_old.completed_on);
  update public.learner_credentials set
    title=trim(p_title),issuer_name=trim(p_issuer_name),field_of_study=nullif(trim(p_field_of_study),''),
    result_summary=nullif(trim(p_result_summary),''),credential_id=nullif(trim(p_credential_id),''),
    evidence_url=nullif(trim(p_evidence_url),''),evidence_host=v_host,evidence_source=v_source,
    started_on=p_started_on,completed_on=p_completed_on,expires_on=p_expires_on,
    instructor_name=nullif(trim(p_instructor_name),''),duration_months=p_duration_months,
    public_enabled=coalesce(p_public_enabled,false),
    verification_status=case when v_evidence_changed and verification_status='verified' then 'pending' else verification_status end,
    verification_method=case when v_evidence_changed and verification_status='verified' then null else verification_method end,
    verified_by=case when v_evidence_changed and verification_status='verified' then null else verified_by end,
    verified_at=case when v_evidence_changed and verification_status='verified' then null else verified_at end,
    reviewer_note=case when v_evidence_changed and verification_status='verified' then null else reviewer_note end
  where id=p_id;
  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
  values(v_uid,'learner','learner_credential.updated','learner_credential',p_id::text,
    jsonb_build_object('evidence_changed',v_evidence_changed,'public_enabled',coalesce(p_public_enabled,false)));
end;$$;

create or replace function public.delete_learner_credential(p_id uuid)
returns void language plpgsql security definer set search_path=public as $$
declare v_uid uuid:=auth.uid();
begin
  delete from public.learner_credentials where id=p_id and learner_id=v_uid;
  if not found then raise exception 'NOT_FOUND'; end if;
  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id)
  values(v_uid,'learner','learner_credential.deleted','learner_credential',p_id::text);
end;$$;

create or replace function public.my_learner_credentials()
returns table(
  id uuid,kind text,title text,issuer_name text,field_of_study text,result_summary text,
  credential_id text,evidence_source text,evidence_url text,evidence_host text,
  started_on date,completed_on date,expires_on date,instructor_user_id uuid,instructor_name text,
  duration_months integer,public_enabled boolean,verification_status text,
  verification_method text,verified_at timestamptz,reviewer_note text,created_at timestamptz,updated_at timestamptz
) language sql stable security definer set search_path=public as $$
  select c.id,c.kind,c.title,c.issuer_name,c.field_of_study,c.result_summary,c.credential_id,
    c.evidence_source,c.evidence_url,c.evidence_host,c.started_on,c.completed_on,c.expires_on,
    c.instructor_user_id,c.instructor_name,c.duration_months,c.public_enabled,c.verification_status,
    c.verification_method,c.verified_at,c.reviewer_note,c.created_at,c.updated_at
  from public.learner_credentials c where c.learner_id=auth.uid() order by c.created_at desc
$$;

create or replace function public.public_learner_profile(p_username text)
returns table(
  username text,full_name text,headline text,summary text,
  credential_count integer,verified_count integer,joined_at timestamptz
) language plpgsql stable security definer set search_path=public as $$
begin
  if not public.learner_credential_flag_on('enablePublicLearnerProfiles',null) then return; end if;
  return query
  select p.username,p.full_name,cp.headline,cp.summary,
    count(c.id)::integer,count(c.id) filter(where c.verification_status='verified')::integer,p.created_at
  from public.profiles p join public.learner_credential_profiles cp on cp.user_id=p.id and cp.public_enabled
  left join public.learner_credentials c on c.learner_id=p.id and c.public_enabled
  where lower(p.username)=lower(trim(p_username))
  group by p.username,p.full_name,cp.headline,cp.summary,p.created_at;
end;$$;

create or replace function public.public_learner_credentials(p_username text)
returns table(
  id uuid,kind text,title text,issuer_name text,field_of_study text,result_summary text,
  credential_id text,evidence_source text,evidence_url text,evidence_host text,
  started_on date,completed_on date,expires_on date,instructor_name text,duration_months integer,
  verification_status text,verification_method text,verified_at timestamptz
) language plpgsql stable security definer set search_path=public as $$
begin
  if not public.learner_credential_flag_on('enablePublicLearnerProfiles',null) then return; end if;
  return query
  select c.id,c.kind,c.title,c.issuer_name,c.field_of_study,c.result_summary,c.credential_id,
    c.evidence_source,c.evidence_url,c.evidence_host,c.started_on,c.completed_on,c.expires_on,
    c.instructor_name,c.duration_months,c.verification_status,c.verification_method,c.verified_at
  from public.learner_credentials c
  join public.profiles p on p.id=c.learner_id
  join public.learner_credential_profiles cp on cp.user_id=c.learner_id and cp.public_enabled
  where lower(p.username)=lower(trim(p_username)) and c.public_enabled
  order by coalesce(c.completed_on,c.started_on,current_date) desc,c.created_at desc;
end;$$;

create or replace function public.request_credential_endorsement(
  p_credential_id uuid,p_partner_username text,p_note text default null
) returns json language plpgsql security definer set search_path=public as $$
declare v_uid uuid:=auth.uid(); v_credential public.learner_credentials%rowtype; v_partner uuid; v_id uuid;
begin
  if not public.learner_credential_flag_on('enableCredentialEndorsements','learner') then raise exception 'FEATURE_DISABLED'; end if;
  select * into v_credential from public.learner_credentials where id=p_credential_id and learner_id=v_uid for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_credential.kind<>'course' then raise exception 'CONFLICT: only a course credential can be instructor-endorsed'; end if;
  select p.id into v_partner from public.profiles p
    where lower(p.username)=lower(trim(p_partner_username)) and public.is_verified_mentor(p.id);
  if v_partner is null then raise exception 'NOT_FOUND: verified Learning Partner not found'; end if;
  if v_partner=v_uid then raise exception 'CONFLICT: a learner cannot endorse their own credential'; end if;
  insert into public.learner_credential_endorsements(credential_id,partner_id,request_note)
  values(p_credential_id,v_partner,nullif(trim(p_note),''))
  on conflict(credential_id,partner_id) do update set status='pending',request_note=excluded.request_note,
    requested_at=now(),responded_at=null,response_note=null returning id into v_id;
  update public.learner_credentials set instructor_user_id=v_partner,
    instructor_name=coalesce(instructor_name,(select full_name from public.profiles where id=v_partner)),
    verification_status=case when verification_method='partner_endorsement' then 'pending' else verification_status end,
    verification_method=case when verification_method='partner_endorsement' then null else verification_method end,
    verified_by=case when verification_method='partner_endorsement' then null else verified_by end,
    verified_at=case when verification_method='partner_endorsement' then null else verified_at end
  where id=p_credential_id;
  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
  values(v_uid,'learner','learner_credential.endorsement_requested','learner_credential',p_credential_id::text,
    jsonb_build_object('partner_id',v_partner,'endorsement_id',v_id));
  return json_build_object('id',v_id,'partner_id',v_partner);
end;$$;

create or replace function public.my_credential_endorsement_requests()
returns table(
  id uuid,credential_id uuid,learner_id uuid,learner_name text,title text,issuer_name text,
  started_on date,completed_on date,duration_months integer,request_note text,status text,requested_at timestamptz
) language sql stable security definer set search_path=public as $$
  select e.id,c.id,c.learner_id,p.full_name,c.title,c.issuer_name,c.started_on,c.completed_on,
    c.duration_months,e.request_note,e.status,e.requested_at
  from public.learner_credential_endorsements e
  join public.learner_credentials c on c.id=e.credential_id
  join public.profiles p on p.id=c.learner_id
  where e.partner_id=auth.uid() order by e.requested_at desc
$$;

create or replace function public.respond_credential_endorsement(
  p_endorsement_id uuid,p_accept boolean,p_note text default null
) returns void language plpgsql security definer set search_path=public as $$
declare v_uid uuid:=auth.uid(); v_e public.learner_credential_endorsements%rowtype; v_c public.learner_credentials%rowtype;
begin
  if not public.learner_credential_flag_on('enableCredentialEndorsements','mentor') then raise exception 'FEATURE_DISABLED'; end if;
  select * into v_e from public.learner_credential_endorsements where id=p_endorsement_id and partner_id=v_uid for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_e.status<>'pending' then raise exception 'CONFLICT'; end if;
  if not public.is_verified_mentor(v_uid) then raise exception 'FORBIDDEN'; end if;
  select * into v_c from public.learner_credentials where id=v_e.credential_id for update;
  if v_c.learner_id=v_uid or v_c.kind<>'course' then raise exception 'CONFLICT'; end if;
  update public.learner_credential_endorsements set status=case when p_accept then 'accepted' else 'declined' end,
    response_note=nullif(trim(p_note),''),responded_at=now() where id=p_endorsement_id;
  if p_accept then
    update public.learner_credentials set verification_status='verified',verification_method='partner_endorsement',
      verified_by=v_uid,verified_at=now(),reviewer_note=null where id=v_e.credential_id;
  end if;
  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,reason,metadata)
  values(v_uid,'mentor',case when p_accept then 'learner_credential.endorsed' else 'learner_credential.endorsement_declined' end,
    'learner_credential',v_e.credential_id::text,nullif(trim(p_note),''),jsonb_build_object('endorsement_id',p_endorsement_id));
end;$$;

create or replace function public.submit_digilocker_credential(
  p_kind text,p_title text,p_issuer_name text,p_result_summary text,p_credential_id text,
  p_document_uri text,p_issuer_id text,p_document_type text,p_completed_on date,p_public_enabled boolean
) returns json language plpgsql security definer set search_path=public as $$
declare v_uid uuid:=auth.uid(); v_credential uuid; v_request uuid;
begin
  if not public.learner_credential_flag_on('enableDigiLockerCredentials','learner') then raise exception 'FEATURE_DISABLED'; end if;
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if p_document_uri is null or length(trim(p_document_uri))<3 or p_document_uri ~ '[[:space:]]' then raise exception 'VALIDATION_FAILED'; end if;
  if coalesce(p_public_enabled,false) and not public.learner_credential_flag_on('enablePublicLearnerProfiles','learner') then raise exception 'FEATURE_DISABLED'; end if;
  insert into public.learner_credentials(
    learner_id,kind,title,issuer_name,result_summary,credential_id,evidence_source,
    completed_on,public_enabled,verification_status
  ) values(v_uid,p_kind,trim(p_title),trim(p_issuer_name),nullif(trim(p_result_summary),''),
    nullif(trim(p_credential_id),''),'digilocker',p_completed_on,coalesce(p_public_enabled,false),'pending')
  returning id into v_credential;
  insert into public.learner_digilocker_requests(
    learner_id,credential_id,document_uri,issuer_id,document_type,consented_at
  ) values(v_uid,v_credential,trim(p_document_uri),nullif(trim(p_issuer_id),''),
    nullif(trim(p_document_type),''),now()) returning id into v_request;
  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
  values(v_uid,'learner','learner_credential.digilocker_submitted','learner_credential',v_credential::text,
    jsonb_build_object('request_id',v_request,'consent_recorded',true));
  return json_build_object('credential_id',v_credential,'request_id',v_request);
end;$$;

create or replace function public.admin_list_learner_credentials(p_status text default 'pending',p_limit integer default 100)
returns table(
  id uuid,learner_id uuid,learner_name text,learner_username text,kind text,title text,issuer_name text,
  result_summary text,credential_id text,evidence_source text,evidence_url text,document_uri text,
  verification_status text,created_at timestamptz
) language plpgsql stable security definer set search_path=public as $$
begin
  if not public.has_scope('verification') then raise exception 'SCOPE_REQUIRED'; end if;
  return query
  select c.id,c.learner_id,p.full_name,p.username,c.kind,c.title,c.issuer_name,c.result_summary,
    c.credential_id,c.evidence_source,c.evidence_url,d.document_uri,c.verification_status,c.created_at
  from public.learner_credentials c join public.profiles p on p.id=c.learner_id
  left join public.learner_digilocker_requests d on d.credential_id=c.id
  where p_status is null or c.verification_status=p_status
  order by c.created_at asc limit least(greatest(coalesce(p_limit,100),1),500);
end;$$;

create or replace function public.admin_review_learner_credential(
  p_credential_id uuid,p_decision text,p_method text,p_note text
) returns void language plpgsql security definer set search_path=public as $$
declare v_uid uuid:=auth.uid(); v_c public.learner_credentials%rowtype;
begin
  if not public.has_scope('verification') then raise exception 'SCOPE_REQUIRED'; end if;
  if p_decision not in ('approve','reject') then raise exception 'VALIDATION_FAILED'; end if;
  if p_method not in ('manual','digilocker') then raise exception 'VALIDATION_FAILED'; end if;
  if p_note is null or length(trim(p_note))<5 then raise exception 'REASON_REQUIRED'; end if;
  select * into v_c from public.learner_credentials where id=p_credential_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if p_method='digilocker' and v_c.evidence_source<>'digilocker' then raise exception 'CONFLICT'; end if;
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

revoke all on function public.upsert_learner_credential_profile(text,text,boolean) from public;
revoke all on function public.create_learner_credential(text,text,text,text,text,text,text,date,date,date,text,integer,boolean) from public;
revoke all on function public.update_learner_credential(uuid,text,text,text,text,text,text,date,date,date,text,integer,boolean) from public;
revoke all on function public.delete_learner_credential(uuid) from public;
revoke all on function public.my_learner_credentials() from public;
revoke all on function public.request_credential_endorsement(uuid,text,text) from public;
revoke all on function public.my_credential_endorsement_requests() from public;
revoke all on function public.respond_credential_endorsement(uuid,boolean,text) from public;
revoke all on function public.submit_digilocker_credential(text,text,text,text,text,text,text,text,date,boolean) from public;
revoke all on function public.admin_list_learner_credentials(text,integer) from public;
revoke all on function public.admin_review_learner_credential(uuid,text,text,text) from public;

grant execute on function public.upsert_learner_credential_profile(text,text,boolean) to authenticated;
grant execute on function public.create_learner_credential(text,text,text,text,text,text,text,date,date,date,text,integer,boolean) to authenticated;
grant execute on function public.update_learner_credential(uuid,text,text,text,text,text,text,date,date,date,text,integer,boolean) to authenticated;
grant execute on function public.delete_learner_credential(uuid) to authenticated;
grant execute on function public.my_learner_credentials() to authenticated;
grant execute on function public.request_credential_endorsement(uuid,text,text) to authenticated;
grant execute on function public.my_credential_endorsement_requests() to authenticated;
grant execute on function public.respond_credential_endorsement(uuid,boolean,text) to authenticated;
grant execute on function public.submit_digilocker_credential(text,text,text,text,text,text,text,text,date,boolean) to authenticated;
grant execute on function public.admin_list_learner_credentials(text,integer) to authenticated;
grant execute on function public.admin_review_learner_credential(uuid,text,text,text) to authenticated;

grant execute on function public.public_learner_profile(text) to anon,authenticated;
grant execute on function public.public_learner_credentials(text) to anon,authenticated;
