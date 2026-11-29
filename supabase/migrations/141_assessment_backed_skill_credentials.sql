-- ═══════════════════════════════════════════════════════════════════════
-- 141 — ASSESSMENT-BACKED SKILL CREDENTIALS
--
-- This is deliberately a DIFFERENT claim from the existing attendance
-- certificate. Issuance requires all four of these independently:
--   1. the session is completed;
--   2. attendance was recorded for the learner;
--   3. a session-scoped assessment attempt was graded and passed;
--   4. the Learning Partner supplies project/evidence + endorsement text.
--
-- The feature flag stops NEW issuance. Already-issued credentials remain
-- verifiable if the feature is later killed; a flag must not invalidate a
-- factual claim somebody has already shared with a recruiter.
--
-- Open Badges 3.0 interoperability is prepared as versioned metadata only.
-- It is explicitly NOT represented as a signed/certified OpenBadgeCredential
-- until proper issuer keys, Data Integrity proofs and conformance testing are
-- added. The preview has its own safe-off flag.
-- ═══════════════════════════════════════════════════════════════════════

insert into public.feature_flags (
  key, enabled, rollout, description, label, category, risk_level, lifecycle,
  learner_enabled, mentor_enabled, anonymous_enabled, is_guardrail, is_connected
) values
(
  'enableSkillCredentials', false, 'none',
  'Allow Learning Partners to issue a separate assessed-skill credential only after recorded attendance, a passed session-scoped assessment, project/evidence and an explicit mentor endorsement. Existing credentials remain verifiable when this switch is off.',
  'Assessment-backed skill credentials', 'trust', 'medium', 'beta',
  false, null, false, true, true
),
(
  'enableSkillCredentialOpenBadgePreview', false, 'none',
  'Expose Open Badges 3.0-aligned metadata previews for LearnRelay skill credentials. Preview metadata is not a signed or 1EdTech-certified OpenBadgeCredential.',
  'Open Badges metadata preview', 'experimental', 'medium', 'beta',
  false, false, true, true, true
)
on conflict (key) do update set
  description=excluded.description,label=excluded.label,category=excluded.category,
  risk_level=excluded.risk_level,lifecycle=excluded.lifecycle,
  learner_enabled=excluded.learner_enabled,mentor_enabled=excluded.mentor_enabled,
  anonymous_enabled=excluded.anonymous_enabled,is_guardrail=excluded.is_guardrail,
  is_connected=excluded.is_connected;

create table public.skill_credentials (
  id                    uuid primary key default gen_random_uuid(),
  code                  text not null unique,
  learner_id            uuid not null references public.profiles(id) on delete cascade,
  session_id            uuid not null references public.sessions(id) on delete restrict,
  assessment_attempt_id uuid not null unique references public.assessment_attempts(id) on delete restrict,
  issued_by             uuid not null references public.profiles(id) on delete restrict,

  -- Snapshot the claim. Public verification must not silently change when a
  -- profile, mentor title, assessment title or class name changes later.
  learner_name          text not null,
  skill_name            text not null check (length(trim(skill_name)) between 3 and 160),
  session_title         text not null,
  assessment_title      text not null,
  mentor_name           text not null,
  mentor_title          text not null,
  vertical_key          text not null,
  score_bps             integer not null check (score_bps between 0 and 10000),
  pass_bps              integer not null check (pass_bps between 0 and 10000),
  project_title         text not null check (length(trim(project_title)) between 3 and 180),
  evidence_url          text not null check (length(evidence_url)<=1200 and evidence_url ~ '^https://[^[:space:]]+$'),
  criteria_text         text not null check (length(trim(criteria_text)) between 10 and 1200),
  mentor_endorsement    text not null check (length(trim(mentor_endorsement)) between 10 and 1200),
  issued_at             timestamptz not null default now()
);

create index idx_skill_credentials_learner on public.skill_credentials(learner_id,issued_at desc);
create index idx_skill_credentials_session on public.skill_credentials(session_id,issued_at desc);

create table public.skill_credential_revocations (
  credential_id uuid primary key references public.skill_credentials(id) on delete cascade,
  revoked_by uuid not null references public.profiles(id),
  reason text not null check (length(trim(reason)) between 5 and 500),
  revoked_at timestamptz not null default now()
);

alter table public.skill_credentials enable row level security;
alter table public.skill_credential_revocations enable row level security;

create policy skill_credentials_own_read on public.skill_credentials
  for select using (learner_id=auth.uid() or public.is_admin());
create policy skill_credential_revocations_admin_read on public.skill_credential_revocations
  for select using (public.is_admin());

create or replace function public.issue_skill_credential(
  p_attempt_id uuid,
  p_skill_name text,
  p_project_title text,
  p_evidence_url text,
  p_criteria_text text,
  p_mentor_endorsement text
) returns jsonb
language plpgsql security definer set search_path=public
as $$
declare
  v_uid uuid:=auth.uid();
  v_attempt public.assessment_attempts%rowtype;
  v_run public.assessment_runs%rowtype;
  v_template public.assessment_templates%rowtype;
  v_session public.sessions%rowtype;
  v_learner public.profiles%rowtype;
  v_endorser public.profiles%rowtype;
  v_endorser_id uuid;
  v_mentor_title text;
  v_id uuid;
  v_code text;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not coalesce((select enabled from public.feature_flags_for_current_user('mentor') where key='enableSkillCredentials'),false)
     and not public.is_admin() then raise exception 'FEATURE_DISABLED'; end if;

  select * into v_attempt from public.assessment_attempts where id=p_attempt_id;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_attempt.status<>'graded' or v_attempt.passed is not true then raise exception 'ASSESSMENT_NOT_PASSED'; end if;

  select * into v_run from public.assessment_runs where id=v_attempt.run_id;
  select * into v_template from public.assessment_templates where id=v_run.template_id;
  if v_template.session_id is null then raise exception 'SESSION_ASSESSMENT_REQUIRED'; end if;
  select * into v_session from public.sessions where id=v_template.session_id;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_session.status<>'completed' then raise exception 'SESSION_NOT_COMPLETED'; end if;

  if v_uid<>v_session.mentor_id
     and not exists(
       select 1 from public.session_co_mentors cm
        where cm.session_id=v_session.id and cm.mentor_id=v_uid and cm.accepted_at is not null
     )
     and not public.is_admin() then raise exception 'FORBIDDEN'; end if;
  if not exists(
    select 1 from public.session_participants sp
     where sp.session_id=v_session.id and sp.user_id=v_attempt.learner_id and sp.attended=true
  ) then raise exception 'ATTENDANCE_REQUIRED'; end if;

  if length(trim(coalesce(p_skill_name,''))) not between 3 and 160 then raise exception 'VALIDATION_FAILED'; end if;
  if length(trim(coalesce(p_project_title,''))) not between 3 and 180 then raise exception 'VALIDATION_FAILED'; end if;
  if p_evidence_url is null or length(p_evidence_url)>1200 or p_evidence_url !~ '^https://[^[:space:]]+$' then raise exception 'VALIDATION_FAILED'; end if;
  if length(trim(coalesce(p_criteria_text,''))) not between 10 and 1200 then raise exception 'VALIDATION_FAILED'; end if;
  if length(trim(coalesce(p_mentor_endorsement,''))) not between 10 and 1200 then raise exception 'VALIDATION_FAILED'; end if;

  select * into v_learner from public.profiles where id=v_attempt.learner_id;
  -- The public endorsement must name the person who actually issued it. An
  -- admin recovery issuance snapshots the lead Learning Partner rather than
  -- presenting the admin as the subject-matter endorser.
  v_endorser_id:=case when public.is_admin() then v_session.mentor_id else v_uid end;
  select * into v_endorser from public.profiles where id=v_endorser_id;
  select coalesce(mp.display_title,mp.verified_title,'Learning Partner') into v_mentor_title
    from public.mentor_profiles mp where mp.user_id=v_endorser_id;

  v_code:=upper(substr(replace(gen_random_uuid()::text,'-',''),1,16));

  insert into public.skill_credentials(
    code,learner_id,session_id,assessment_attempt_id,issued_by,learner_name,skill_name,
    session_title,assessment_title,mentor_name,mentor_title,vertical_key,
    score_bps,pass_bps,project_title,evidence_url,criteria_text,mentor_endorsement
  ) values(
    v_code,v_attempt.learner_id,v_session.id,v_attempt.id,v_endorser_id,
    coalesce(v_learner.full_name,'Learner'),trim(p_skill_name),v_session.title,v_template.title,
    coalesce(v_endorser.full_name,'Learning Partner'),coalesce(v_mentor_title,'Learning Partner'),v_session.vertical_key,
    coalesce(v_attempt.score_bps,0),v_template.pass_bps,trim(p_project_title),p_evidence_url,
    trim(p_criteria_text),trim(p_mentor_endorsement)
  )
  on conflict (assessment_attempt_id) do nothing
  returning id,code into v_id,v_code;

  if v_id is null then
    select id,code into v_id,v_code from public.skill_credentials where assessment_attempt_id=p_attempt_id;
  else
    insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
    values(v_uid,case when public.is_admin() then 'admin' else 'mentor' end,
           'skill_credential.issued','skill_credential',v_id::text,
           jsonb_build_object('sessionId',v_session.id,'attemptId',p_attempt_id,'scoreBps',v_attempt.score_bps));
  end if;

  return jsonb_build_object('id',v_id,'code',v_code);
end;
$$;

create or replace function public.my_skill_credentials()
returns table(
  id uuid,code text,skill_name text,session_title text,assessment_title text,
  mentor_name text,mentor_title text,vertical_key text,score_bps integer,pass_bps integer,
  project_title text,evidence_url text,criteria_text text,mentor_endorsement text,
  issued_at timestamptz,revoked boolean
)
language sql stable security definer set search_path=public
as $$
  select c.id,c.code,c.skill_name,c.session_title,c.assessment_title,c.mentor_name,c.mentor_title,
         c.vertical_key,c.score_bps,c.pass_bps,c.project_title,c.evidence_url,c.criteria_text,
         c.mentor_endorsement,c.issued_at,(r.credential_id is not null)
    from public.skill_credentials c
    left join public.skill_credential_revocations r on r.credential_id=c.id
   where c.learner_id=auth.uid()
   order by c.issued_at desc;
$$;

create or replace function public.verify_skill_credential(p_code text)
returns table(
  valid boolean,learner_name text,skill_name text,session_title text,assessment_title text,
  mentor_name text,mentor_title text,vertical_key text,score_bps integer,pass_bps integer,
  project_title text,evidence_url text,criteria_text text,mentor_endorsement text,issued_at timestamptz
)
language sql stable security definer set search_path=public
as $$
  select (r.credential_id is null),c.learner_name,c.skill_name,c.session_title,c.assessment_title,
         c.mentor_name,c.mentor_title,c.vertical_key,c.score_bps,c.pass_bps,
         c.project_title,c.evidence_url,c.criteria_text,c.mentor_endorsement,c.issued_at
    from public.skill_credentials c
    left join public.skill_credential_revocations r on r.credential_id=c.id
   where c.code=upper(trim(p_code));
$$;

create or replace function public.revoke_skill_credential(p_code text,p_reason text)
returns void
language plpgsql security definer set search_path=public
as $$
declare v_uid uuid:=auth.uid(); v_credential public.skill_credentials%rowtype; v_session public.sessions%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  select * into v_credential from public.skill_credentials where code=upper(trim(p_code));
  if not found then raise exception 'NOT_FOUND'; end if;
  select * into v_session from public.sessions where id=v_credential.session_id;
  if v_uid<>v_credential.issued_by and v_uid<>v_session.mentor_id and not public.is_admin() then raise exception 'FORBIDDEN'; end if;
  if length(trim(coalesce(p_reason,''))) not between 5 and 500 then raise exception 'VALIDATION_FAILED'; end if;
  insert into public.skill_credential_revocations(credential_id,revoked_by,reason)
  values(v_credential.id,v_uid,trim(p_reason)) on conflict(credential_id) do nothing;
  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,reason)
  values(v_uid,case when public.is_admin() then 'admin' else 'mentor' end,'skill_credential.revoked','skill_credential',v_credential.id::text,trim(p_reason));
end;
$$;

revoke all on function public.issue_skill_credential(uuid,text,text,text,text,text) from public,anon;
revoke all on function public.my_skill_credentials() from public,anon;
revoke all on function public.verify_skill_credential(text) from public;
revoke all on function public.revoke_skill_credential(text,text) from public,anon;

grant execute on function public.issue_skill_credential(uuid,text,text,text,text,text) to authenticated;
grant execute on function public.my_skill_credentials() to authenticated;
grant execute on function public.verify_skill_credential(text) to anon,authenticated;
grant execute on function public.revoke_skill_credential(text,text) to authenticated;
