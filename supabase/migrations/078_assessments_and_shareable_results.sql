-- ═══════════════════════════════════════════════════════════════════════
-- 078 — ASSESSMENTS, RANDOMISED RUNS AND LEARNER-CONTROLLED RESULTS
--
-- Learning Partners can create objective assessments for a class, cohort
-- or explicitly assigned learners. Runs may be manual, daily or weekly;
-- questions/options can be deterministically randomised per run. Results
-- stay private unless the learner explicitly publishes an individual
-- attempt. Public sharing is never forced by a partner or institution.
-- ═══════════════════════════════════════════════════════════════════════

create table public.assessment_templates (
  id                         uuid primary key default gen_random_uuid(),
  creator_id                 uuid not null references public.profiles(id) on delete cascade,
  session_id                 uuid references public.sessions(id) on delete cascade,
  cohort_id                  uuid references public.cohorts(id) on delete cascade,
  title                      text not null check (length(trim(title)) between 5 and 160),
  description                text check (description is null or length(trim(description)) <= 1600),
  vertical_key               text references public.verticals(key),
  language                   text not null default 'en' check (language in ('en','hi','bn')),
  cadence                    text not null default 'manual' check (cadence in ('manual','daily','weekly')),
  next_run_at                timestamptz,
  cadence_timezone           text not null default 'Asia/Kolkata',
  window_minutes             integer not null default 1440 check (window_minutes between 10 and 10080),
  duration_minutes           integer not null default 30 check (duration_minutes between 5 and 240),
  question_limit             integer not null default 10 check (question_limit between 1 and 100),
  randomize_questions        boolean not null default true,
  randomize_options          boolean not null default false,
  unannounced                boolean not null default false,
  pass_bps                   integer not null default 4000 check (pass_bps between 0 and 10000),
  max_attempts               integer not null default 1 check (max_attempts between 1 and 10),
  status                     text not null default 'draft' check (status in ('draft','published','archived')),
  public_results_allowed     boolean not null default false,
  attendance_share_allowed  boolean not null default false,
  created_at                 timestamptz not null default now(),
  updated_at                 timestamptz not null default now(),
  constraint assessment_scope_single check (num_nonnulls(session_id,cohort_id) <= 1),
  constraint scheduled_assessment_has_next check (cadence='manual' or next_run_at is not null)
);

create table public.assessment_questions (
  id                uuid primary key default gen_random_uuid(),
  template_id       uuid not null references public.assessment_templates(id) on delete cascade,
  sequence_no       integer not null check (sequence_no between 1 and 1000),
  kind              text not null check (kind in ('single_choice','multiple_choice','true_false')),
  prompt            text not null check (length(trim(prompt)) between 3 and 2000),
  options            jsonb not null default '[]'::jsonb,
  points             integer not null default 1 check (points between 1 and 100),
  explanation        text check (explanation is null or length(trim(explanation)) <= 1600),
  active             boolean not null default true,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique(template_id,sequence_no),
  constraint assessment_options_array check (jsonb_typeof(options)='array' and jsonb_array_length(options) between 2 and 12)
);

-- Kept separate so an accidental ordinary question read cannot disclose
-- answer keys. This table is RPC-only under RLS.
create table public.assessment_answer_keys (
  question_id       uuid primary key references public.assessment_questions(id) on delete cascade,
  correct_answers   jsonb not null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint assessment_answers_array check (jsonb_typeof(correct_answers)='array' and jsonb_array_length(correct_answers) between 1 and 12)
);

create table public.assessment_runs (
  id                uuid primary key default gen_random_uuid(),
  template_id       uuid not null references public.assessment_templates(id) on delete cascade,
  source            text not null default 'manual' check (source in ('manual','scheduled')),
  opens_at          timestamptz not null,
  closes_at         timestamptz not null,
  status            text not null default 'scheduled' check (status in ('scheduled','open','closed','cancelled')),
  question_order    uuid[] not null default '{}',
  created_by        uuid references public.profiles(id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint assessment_run_window check (closes_at > opens_at),
  unique(template_id,opens_at)
);

create table public.assessment_assignments (
  run_id            uuid not null references public.assessment_runs(id) on delete cascade,
  learner_id        uuid not null references public.profiles(id) on delete cascade,
  required          boolean not null default false,
  assigned_by       uuid not null references public.profiles(id),
  status            text not null default 'assigned' check (status in ('assigned','started','submitted','excused')),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  primary key(run_id,learner_id)
);

create table public.assessment_attempts (
  id                uuid primary key default gen_random_uuid(),
  run_id            uuid not null references public.assessment_runs(id) on delete cascade,
  learner_id        uuid not null references public.profiles(id) on delete cascade,
  attempt_no        integer not null check (attempt_no between 1 and 10),
  answers           jsonb not null default '{}'::jsonb,
  score_points      integer,
  max_points        integer,
  score_bps         integer check (score_bps is null or score_bps between 0 and 10000),
  passed            boolean,
  status            text not null default 'in_progress' check (status in ('in_progress','submitted','graded','void')),
  started_at        timestamptz not null default now(),
  submitted_at      timestamptz,
  graded_at         timestamptz,
  public_enabled    boolean not null default false,
  public_code       text unique,
  share_attendance  boolean not null default false,
  disclosure_text   text check (disclosure_text is null or length(trim(disclosure_text)) <= 500),
  published_at      timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique(run_id,learner_id,attempt_no),
  constraint assessment_public_whole check (
    (public_enabled and public_code is not null and published_at is not null)
    or (not public_enabled and public_code is null and published_at is null)
  )
);

create index idx_assessment_templates_creator on public.assessment_templates(creator_id,status,updated_at desc);
create index idx_assessment_templates_due on public.assessment_templates(status,next_run_at) where cadence<>'manual';
create index idx_assessment_runs_template on public.assessment_runs(template_id,opens_at desc);
create index idx_assessment_assignments_learner on public.assessment_assignments(learner_id,status,created_at desc);
create index idx_assessment_attempts_learner on public.assessment_attempts(learner_id,created_at desc);
create index idx_assessment_attempts_public on public.assessment_attempts(public_code) where public_enabled;

create trigger trg_touch_assessment_templates before update on public.assessment_templates
for each row execute function public.touch_updated_at();
create trigger trg_touch_assessment_questions before update on public.assessment_questions
for each row execute function public.touch_updated_at();
create trigger trg_touch_assessment_answer_keys before update on public.assessment_answer_keys
for each row execute function public.touch_updated_at();
create trigger trg_touch_assessment_runs before update on public.assessment_runs
for each row execute function public.touch_updated_at();
create trigger trg_touch_assessment_assignments before update on public.assessment_assignments
for each row execute function public.touch_updated_at();
create trigger trg_touch_assessment_attempts before update on public.assessment_attempts
for each row execute function public.touch_updated_at();

alter table public.assessment_templates enable row level security;
alter table public.assessment_questions enable row level security;
alter table public.assessment_answer_keys enable row level security;
alter table public.assessment_runs enable row level security;
alter table public.assessment_assignments enable row level security;
alter table public.assessment_attempts enable row level security;

create or replace function public.is_assessment_creator(p_template_id uuid,p_uid uuid)
returns boolean language sql stable security definer set search_path=public as $$
  select exists(select 1 from public.assessment_templates where id=p_template_id and creator_id=p_uid);
$$;

create or replace function public.is_assessment_eligible(p_run_id uuid,p_uid uuid)
returns boolean language sql stable security definer set search_path=public as $$
  select exists(
    select 1
      from public.assessment_runs r
      join public.assessment_templates t on t.id=r.template_id
     where r.id=p_run_id and (
       t.creator_id=p_uid
       or exists(select 1 from public.assessment_assignments a where a.run_id=r.id and a.learner_id=p_uid and a.status<>'excused')
       or (t.session_id is not null and exists(select 1 from public.session_participants sp where sp.session_id=t.session_id and sp.user_id=p_uid and sp.seat_status<>'released'))
       or (t.cohort_id is not null and exists(select 1 from public.cohort_members cm where cm.cohort_id=t.cohort_id and cm.user_id=p_uid and cm.status='active'))
     )
  );
$$;

create policy assessment_templates_read on public.assessment_templates for select using (
  creator_id=auth.uid()
  or (status='published' and (
    exists(select 1 from public.session_participants sp where sp.session_id=session_id and sp.user_id=auth.uid() and sp.seat_status<>'released')
    or exists(select 1 from public.cohort_members cm where cm.cohort_id=cohort_id and cm.user_id=auth.uid() and cm.status='active')
    or exists(select 1 from public.assessment_runs r join public.assessment_assignments a on a.run_id=r.id where r.template_id=id and a.learner_id=auth.uid() and a.status<>'excused')
  ))
);
create policy assessment_questions_read on public.assessment_questions for select using (
  public.is_assessment_creator(template_id,auth.uid())
  or exists(select 1 from public.assessment_runs r where r.template_id=template_id and public.is_assessment_eligible(r.id,auth.uid()))
);
create policy assessment_answer_keys_rpc_only on public.assessment_answer_keys for select using (false);
create policy assessment_runs_read on public.assessment_runs for select using (
  public.is_assessment_creator(template_id,auth.uid()) or public.is_assessment_eligible(id,auth.uid())
);
create policy assessment_assignments_read on public.assessment_assignments for select using (
  learner_id=auth.uid() or exists(select 1 from public.assessment_runs r where r.id=run_id and public.is_assessment_creator(r.template_id,auth.uid()))
);
create policy assessment_attempts_read on public.assessment_attempts for select using (
  learner_id=auth.uid() or exists(select 1 from public.assessment_runs r where r.id=run_id and public.is_assessment_creator(r.template_id,auth.uid()))
);

-- All mutations are RPC-only.
create policy assessment_templates_no_direct_insert on public.assessment_templates for insert with check(false);
create policy assessment_templates_no_direct_update on public.assessment_templates for update using(false);
create policy assessment_questions_no_direct_insert on public.assessment_questions for insert with check(false);
create policy assessment_questions_no_direct_update on public.assessment_questions for update using(false);
create policy assessment_runs_no_direct_insert on public.assessment_runs for insert with check(false);
create policy assessment_runs_no_direct_update on public.assessment_runs for update using(false);
create policy assessment_assignments_no_direct_insert on public.assessment_assignments for insert with check(false);
create policy assessment_assignments_no_direct_update on public.assessment_assignments for update using(false);
create policy assessment_attempts_no_direct_insert on public.assessment_attempts for insert with check(false);
create policy assessment_attempts_no_direct_update on public.assessment_attempts for update using(false);

create or replace function public.assessment_flag_enabled(p_key text,p_role text)
returns boolean language sql stable security definer set search_path=public as $$
  select coalesce((select enabled from public.feature_flags_for_current_user(p_role) where key=p_key),false);
$$;

create or replace function public.create_assessment_template(
  p_session_id uuid,p_cohort_id uuid,p_title text,p_description text,p_vertical_key text,p_language text,
  p_cadence text,p_next_run_at timestamptz,p_cadence_timezone text,p_window_minutes integer,
  p_duration_minutes integer,p_question_limit integer,p_randomize_questions boolean,p_randomize_options boolean,
  p_unannounced boolean,p_pass_bps integer,p_max_attempts integer,p_public_results_allowed boolean,
  p_attendance_share_allowed boolean
) returns uuid
language plpgsql security definer set search_path=public as $$
declare v_uid uuid:=auth.uid(); v_id uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.assessment_flag_enabled('enableAssessments','mentor') then raise exception 'FEATURE_DISABLED'; end if;
  if not public.is_verified_mentor(v_uid) then raise exception 'MENTOR_NOT_VERIFIED'; end if;
  if num_nonnulls(p_session_id,p_cohort_id)>1 then raise exception 'VALIDATION_FAILED'; end if;
  if p_session_id is not null and not exists(select 1 from public.sessions where id=p_session_id and mentor_id=v_uid) then raise exception 'FORBIDDEN'; end if;
  if p_cohort_id is not null and not exists(
    select 1 from public.cohorts c
     where c.id=p_cohort_id and (c.created_by=v_uid or exists(select 1 from public.institution_admins ia where ia.institution_id=c.institution_id and ia.user_id=v_uid))
  ) then raise exception 'FORBIDDEN'; end if;
  if p_cadence<>'manual' and not public.assessment_flag_enabled('enableScheduledAssessments','mentor') then raise exception 'FEATURE_DISABLED'; end if;
  if coalesce(p_randomize_questions,false) or coalesce(p_randomize_options,false) then
    if not public.assessment_flag_enabled('enableAssessmentRandomization','mentor') then raise exception 'FEATURE_DISABLED'; end if;
  end if;
  insert into public.assessment_templates(
    creator_id,session_id,cohort_id,title,description,vertical_key,language,cadence,next_run_at,cadence_timezone,
    window_minutes,duration_minutes,question_limit,randomize_questions,randomize_options,unannounced,pass_bps,max_attempts,
    public_results_allowed,attendance_share_allowed
  ) values (
    v_uid,p_session_id,p_cohort_id,trim(p_title),nullif(trim(coalesce(p_description,'')),''),p_vertical_key,p_language,p_cadence,
    p_next_run_at,coalesce(nullif(trim(p_cadence_timezone),''),'Asia/Kolkata'),p_window_minutes,p_duration_minutes,p_question_limit,
    coalesce(p_randomize_questions,true),coalesce(p_randomize_options,false),coalesce(p_unannounced,false),p_pass_bps,p_max_attempts,
    coalesce(p_public_results_allowed,false),coalesce(p_attendance_share_allowed,false)
  ) returning id into v_id;
  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
  values(v_uid,'mentor','assessment.template_created','assessment_template',v_id,jsonb_build_object('cadence',p_cadence,'session_id',p_session_id,'cohort_id',p_cohort_id));
  return v_id;
end;
$$;

create or replace function public.upsert_assessment_question(
  p_template_id uuid,p_question_id uuid,p_sequence_no integer,p_kind text,p_prompt text,p_options jsonb,
  p_correct_answers text[],p_points integer,p_explanation text
) returns uuid
language plpgsql security definer set search_path=public as $$
declare v_uid uuid:=auth.uid(); v_id uuid; v_status text; v_answer text;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  select status into v_status from public.assessment_templates where id=p_template_id and creator_id=v_uid for update;
  if v_status is null then raise exception 'FORBIDDEN'; end if;
  if v_status<>'draft' then raise exception 'CONFLICT'; end if;
  if p_kind not in ('single_choice','multiple_choice','true_false') then raise exception 'VALIDATION_FAILED'; end if;
  if jsonb_typeof(p_options)<>'array' or jsonb_array_length(p_options) not between 2 and 12 then raise exception 'VALIDATION_FAILED'; end if;
  if coalesce(array_length(p_correct_answers,1),0)<1 then raise exception 'VALIDATION_FAILED'; end if;
  foreach v_answer in array p_correct_answers loop
    if not exists(select 1 from jsonb_array_elements_text(p_options) option_value where option_value=v_answer) then raise exception 'VALIDATION_FAILED'; end if;
  end loop;
  if p_kind in ('single_choice','true_false') and array_length(p_correct_answers,1)<>1 then raise exception 'VALIDATION_FAILED'; end if;
  if p_question_id is null then
    insert into public.assessment_questions(template_id,sequence_no,kind,prompt,options,points,explanation)
    values(p_template_id,p_sequence_no,p_kind,trim(p_prompt),p_options,p_points,nullif(trim(coalesce(p_explanation,'')),'')) returning id into v_id;
  else
    update public.assessment_questions set sequence_no=p_sequence_no,kind=p_kind,prompt=trim(p_prompt),options=p_options,points=p_points,
      explanation=nullif(trim(coalesce(p_explanation,'')),'') where id=p_question_id and template_id=p_template_id returning id into v_id;
    if v_id is null then raise exception 'NOT_FOUND'; end if;
  end if;
  insert into public.assessment_answer_keys(question_id,correct_answers)
  values(v_id,to_jsonb(p_correct_answers))
  on conflict(question_id) do update set correct_answers=excluded.correct_answers,updated_at=now();
  return v_id;
end;
$$;

create or replace function public.publish_assessment_template(p_template_id uuid)
returns void language plpgsql security definer set search_path=public as $$
declare v_uid uuid:=auth.uid(); v_template public.assessment_templates%rowtype; v_count integer;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  select * into v_template from public.assessment_templates where id=p_template_id and creator_id=v_uid for update;
  if not found then raise exception 'FORBIDDEN'; end if;
  if v_template.status<>'draft' then raise exception 'CONFLICT'; end if;
  select count(*) into v_count from public.assessment_questions where template_id=p_template_id and active;
  if v_count<1 then raise exception 'ASSESSMENT_QUESTION_REQUIRED'; end if;
  update public.assessment_templates set status='published' where id=p_template_id;
  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
  values(v_uid,'mentor','assessment.template_published','assessment_template',p_template_id,jsonb_build_object('question_count',v_count));
end;
$$;

create or replace function public.create_assessment_run(p_template_id uuid,p_opens_at timestamptz,p_source text default 'manual')
returns uuid language plpgsql security definer set search_path=public as $$
declare v_uid uuid:=auth.uid(); v_template public.assessment_templates%rowtype; v_id uuid; v_order uuid[];
begin
  if v_uid is null and p_source<>'scheduled' then raise exception 'UNAUTHENTICATED'; end if;
  select * into v_template from public.assessment_templates where id=p_template_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_template.status<>'published' then raise exception 'CONFLICT'; end if;
  if p_source='manual' and v_template.creator_id<>v_uid then raise exception 'FORBIDDEN'; end if;
  select coalesce(array_agg(id order by
    case when v_template.randomize_questions then md5(id::text||p_opens_at::text) else lpad(sequence_no::text,8,'0') end
  ),'{}'::uuid[]) into v_order
  from (select id,sequence_no from public.assessment_questions where template_id=p_template_id and active limit v_template.question_limit) q;
  if coalesce(array_length(v_order,1),0)<1 then raise exception 'ASSESSMENT_QUESTION_REQUIRED'; end if;
  insert into public.assessment_runs(template_id,source,opens_at,closes_at,status,question_order,created_by)
  values(p_template_id,p_source,p_opens_at,p_opens_at+make_interval(mins=>v_template.window_minutes),
    case when p_opens_at<=now() then 'open' else 'scheduled' end,v_order,v_uid)
  on conflict(template_id,opens_at) do update set updated_at=now()
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.generate_due_assessment_runs()
returns json language plpgsql security definer set search_path=public as $$
declare v_template public.assessment_templates%rowtype; v_id uuid; v_created integer:=0;
begin
  if auth.uid() is not null then raise exception 'FORBIDDEN'; end if;
  for v_template in select * from public.assessment_templates where status='published' and cadence<>'manual' and next_run_at<=now() order by next_run_at for update skip locked loop
    v_id:=public.create_assessment_run(v_template.id,v_template.next_run_at,'scheduled');
    update public.assessment_templates set next_run_at=case cadence when 'daily' then next_run_at+interval '1 day' else next_run_at+interval '7 days' end where id=v_template.id;
    v_created:=v_created+1;
  end loop;
  update public.assessment_runs set status='open' where status='scheduled' and opens_at<=now();
  update public.assessment_runs set status='closed' where status in ('scheduled','open') and closes_at<=now();
  return json_build_object('runs_created',v_created);
end;
$$;

create or replace function public.assign_assessment_learner(p_run_id uuid,p_username text,p_required boolean default false)
returns uuid language plpgsql security definer set search_path=public as $$
declare v_uid uuid:=auth.uid(); v_target uuid; v_template uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  select template_id into v_template from public.assessment_runs where id=p_run_id;
  if v_template is null or not public.is_assessment_creator(v_template,v_uid) then raise exception 'FORBIDDEN'; end if;
  select id into v_target from public.profiles where lower(username)=lower(trim(p_username));
  if v_target is null then raise exception 'NOT_FOUND'; end if;
  if not exists(select 1 from public.role_memberships where user_id=v_target and role='learner' and status='active') then raise exception 'ROLE_NOT_HELD'; end if;
  insert into public.assessment_assignments(run_id,learner_id,required,assigned_by)
  values(p_run_id,v_target,coalesce(p_required,false),v_uid)
  on conflict(run_id,learner_id) do update set required=excluded.required,status='assigned',assigned_by=v_uid,updated_at=now();
  return v_target;
end;
$$;

create or replace function public.start_assessment_attempt(p_run_id uuid)
returns json language plpgsql security definer set search_path=public as $$
declare v_uid uuid:=auth.uid(); v_run public.assessment_runs%rowtype; v_template public.assessment_templates%rowtype; v_attempt public.assessment_attempts%rowtype; v_next integer;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.assessment_flag_enabled('enableAssessments','learner') then raise exception 'FEATURE_DISABLED'; end if;
  select * into v_run from public.assessment_runs where id=p_run_id;
  if not found then raise exception 'NOT_FOUND'; end if;
  select * into v_template from public.assessment_templates where id=v_run.template_id;
  if not public.is_assessment_eligible(p_run_id,v_uid) then raise exception 'FORBIDDEN'; end if;
  if now()<v_run.opens_at or now()>=v_run.closes_at or v_run.status not in ('scheduled','open') then raise exception 'WINDOW_CLOSED'; end if;
  select * into v_attempt from public.assessment_attempts where run_id=p_run_id and learner_id=v_uid and status='in_progress' order by attempt_no desc limit 1;
  if found then return json_build_object('attempt_id',v_attempt.id,'attempt_no',v_attempt.attempt_no); end if;
  select coalesce(max(attempt_no),0)+1 into v_next from public.assessment_attempts where run_id=p_run_id and learner_id=v_uid;
  if v_next>v_template.max_attempts then raise exception 'ATTEMPT_LIMIT_REACHED'; end if;
  insert into public.assessment_attempts(run_id,learner_id,attempt_no) values(p_run_id,v_uid,v_next) returning * into v_attempt;
  insert into public.assessment_assignments(run_id,learner_id,required,assigned_by,status)
  values(p_run_id,v_uid,false,v_template.creator_id,'started')
  on conflict(run_id,learner_id) do update set status='started',updated_at=now();
  return json_build_object('attempt_id',v_attempt.id,'attempt_no',v_attempt.attempt_no);
end;
$$;

create or replace function public.assessment_attempt_payload(p_attempt_id uuid)
returns json language plpgsql stable security definer set search_path=public as $$
declare v_uid uuid:=auth.uid(); v_attempt public.assessment_attempts%rowtype; v_run public.assessment_runs%rowtype; v_template public.assessment_templates%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  select * into v_attempt from public.assessment_attempts where id=p_attempt_id and learner_id=v_uid;
  if not found then raise exception 'NOT_FOUND'; end if;
  select * into v_run from public.assessment_runs where id=v_attempt.run_id;
  select * into v_template from public.assessment_templates where id=v_run.template_id;
  return json_build_object(
    'attempt_id',v_attempt.id,'attempt_no',v_attempt.attempt_no,'status',v_attempt.status,
    'title',v_template.title,'description',v_template.description,'duration_minutes',v_template.duration_minutes,
    'opens_at',v_run.opens_at,'closes_at',v_run.closes_at,'randomize_options',v_template.randomize_options,
    'questions',(select coalesce(json_agg(json_build_object(
      'id',q.id,'kind',q.kind,'prompt',q.prompt,'options',case when v_template.randomize_options then
        (select jsonb_agg(value order by md5(value#>>'{}'||v_attempt.id::text)) from jsonb_array_elements(q.options)) else q.options end,
      'points',q.points
    ) order by array_position(v_run.question_order,q.id)),'[]'::json)
    from public.assessment_questions q where q.id=any(v_run.question_order) and q.active)
  );
end;
$$;

create or replace function public.submit_assessment_attempt(p_attempt_id uuid,p_answers jsonb)
returns json language plpgsql security definer set search_path=public as $$
declare v_uid uuid:=auth.uid(); v_attempt public.assessment_attempts%rowtype; v_run public.assessment_runs%rowtype; v_template public.assessment_templates%rowtype;
  v_question record; v_given text[]; v_correct text[]; v_score integer:=0; v_max integer:=0; v_bps integer;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if jsonb_typeof(p_answers)<>'object' then raise exception 'VALIDATION_FAILED'; end if;
  select * into v_attempt from public.assessment_attempts where id=p_attempt_id and learner_id=v_uid for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_attempt.status<>'in_progress' then raise exception 'CONFLICT'; end if;
  select * into v_run from public.assessment_runs where id=v_attempt.run_id;
  select * into v_template from public.assessment_templates where id=v_run.template_id;
  if now()>=v_run.closes_at then raise exception 'WINDOW_CLOSED'; end if;
  for v_question in
    select q.id,q.points,k.correct_answers from public.assessment_questions q join public.assessment_answer_keys k on k.question_id=q.id
    where q.id=any(v_run.question_order) and q.active
  loop
    v_max:=v_max+v_question.points;
    select coalesce(array_agg(value order by value),'{}'::text[]) into v_given from jsonb_array_elements_text(coalesce(p_answers->v_question.id::text,'[]'::jsonb));
    select coalesce(array_agg(value order by value),'{}'::text[]) into v_correct from jsonb_array_elements_text(v_question.correct_answers);
    if v_given=v_correct then v_score:=v_score+v_question.points; end if;
  end loop;
  v_bps:=case when v_max=0 then 0 else round(v_score::numeric*10000/v_max)::integer end;
  update public.assessment_attempts set answers=p_answers,score_points=v_score,max_points=v_max,score_bps=v_bps,
    passed=(v_bps>=v_template.pass_bps),status='graded',submitted_at=now(),graded_at=now() where id=p_attempt_id;
  update public.assessment_assignments set status='submitted',updated_at=now() where run_id=v_attempt.run_id and learner_id=v_uid;
  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
  values(v_uid,'learner','assessment.attempt_submitted','assessment_attempt',p_attempt_id,jsonb_build_object('score_bps',v_bps,'passed',v_bps>=v_template.pass_bps));
  return json_build_object('attempt_id',p_attempt_id,'score_points',v_score,'max_points',v_max,'score_bps',v_bps,'passed',v_bps>=v_template.pass_bps);
end;
$$;

create or replace function public.publish_assessment_result(
  p_attempt_id uuid,p_publish boolean,p_share_attendance boolean default false,p_disclosure_text text default null
) returns text language plpgsql security definer set search_path=public as $$
declare v_uid uuid:=auth.uid(); v_attempt public.assessment_attempts%rowtype; v_template public.assessment_templates%rowtype; v_code text;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  select a.* into v_attempt from public.assessment_attempts a where a.id=p_attempt_id and a.learner_id=v_uid and a.status='graded' for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  select t.* into v_template from public.assessment_runs r join public.assessment_templates t on t.id=r.template_id where r.id=v_attempt.run_id;
  if p_publish then
    if not public.assessment_flag_enabled('enableAssessmentPublicResults','learner') or not v_template.public_results_allowed then raise exception 'FEATURE_DISABLED'; end if;
    if p_share_attendance and (not v_template.attendance_share_allowed or v_template.session_id is null) then raise exception 'VALIDATION_FAILED'; end if;
    v_code:=coalesce(v_attempt.public_code,lower(substr(replace(gen_random_uuid()::text,'-',''),1,20)));
    update public.assessment_attempts set public_enabled=true,public_code=v_code,share_attendance=coalesce(p_share_attendance,false),
      disclosure_text=nullif(trim(coalesce(p_disclosure_text,'')),''),published_at=coalesce(published_at,now()) where id=p_attempt_id;
  else
    update public.assessment_attempts set public_enabled=false,public_code=null,share_attendance=false,disclosure_text=null,published_at=null where id=p_attempt_id;
    v_code:=null;
  end if;
  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
  values(v_uid,'learner',case when p_publish then 'assessment.result_published' else 'assessment.result_unpublished' end,
    'assessment_attempt',p_attempt_id,jsonb_build_object('share_attendance',coalesce(p_share_attendance,false)));
  return v_code;
end;
$$;

create or replace function public.assessments_for_current_user()
returns table(
  run_id uuid,template_id uuid,title text,description text,creator_name text,opens_at timestamptz,closes_at timestamptz,
  run_status text,attempt_id uuid,attempt_status text,score_bps integer,passed boolean,public_code text
) language sql stable security definer set search_path=public as $$
  select r.id,t.id,t.title,t.description,p.full_name,r.opens_at,r.closes_at,r.status,
    a.id,a.status,a.score_bps,a.passed,a.public_code
  from public.assessment_runs r join public.assessment_templates t on t.id=r.template_id join public.profiles p on p.id=t.creator_id
  left join lateral (select * from public.assessment_attempts x where x.run_id=r.id and x.learner_id=auth.uid() order by attempt_no desc limit 1) a on true
  where public.is_assessment_eligible(r.id,auth.uid())
  order by r.opens_at desc;
$$;

create or replace function public.assessment_templates_for_creator()
returns table(
  id uuid,title text,description text,cadence text,next_run_at timestamptz,status text,question_count bigint,run_count bigint,
  public_results_allowed boolean,attendance_share_allowed boolean,created_at timestamptz
) language sql stable security definer set search_path=public as $$
  select t.id,t.title,t.description,t.cadence,t.next_run_at,t.status,
    (select count(*) from public.assessment_questions q where q.template_id=t.id and q.active),
    (select count(*) from public.assessment_runs r where r.template_id=t.id),
    t.public_results_allowed,t.attendance_share_allowed,t.created_at
  from public.assessment_templates t where t.creator_id=auth.uid() order by t.created_at desc;
$$;

create or replace function public.public_assessment_result(p_code text)
returns table(
  code text,learner_username text,learner_name text,title text,description text,creator_name text,score_points integer,
  max_points integer,score_bps integer,passed boolean,submitted_at timestamptz,attendance_confirmed boolean,
  disclosure_text text,verification_label text
) language sql stable security definer set search_path=public as $$
  select a.public_code,p.username,p.full_name,t.title,t.description,creator.full_name,a.score_points,a.max_points,a.score_bps,a.passed,a.submitted_at,
    case when a.share_attendance then exists(select 1 from public.session_participants sp where sp.session_id=t.session_id and sp.user_id=a.learner_id and sp.attended) else null end,
    a.disclosure_text,'MentorPool assessment result'::text
  from public.assessment_attempts a join public.assessment_runs r on r.id=a.run_id join public.assessment_templates t on t.id=r.template_id
  join public.profiles p on p.id=a.learner_id join public.profiles creator on creator.id=t.creator_id
  where a.public_enabled and a.public_code=p_code;
$$;

revoke all on function public.create_assessment_template(uuid,uuid,text,text,text,text,text,timestamptz,text,integer,integer,integer,boolean,boolean,boolean,integer,integer,boolean,boolean) from public;
revoke all on function public.upsert_assessment_question(uuid,uuid,integer,text,text,jsonb,text[],integer,text) from public;
revoke all on function public.publish_assessment_template(uuid) from public;
revoke all on function public.create_assessment_run(uuid,timestamptz,text) from public;
revoke all on function public.generate_due_assessment_runs() from public;
revoke all on function public.assign_assessment_learner(uuid,text,boolean) from public;
revoke all on function public.start_assessment_attempt(uuid) from public;
revoke all on function public.assessment_attempt_payload(uuid) from public;
revoke all on function public.submit_assessment_attempt(uuid,jsonb) from public;
revoke all on function public.publish_assessment_result(uuid,boolean,boolean,text) from public;
revoke all on function public.assessments_for_current_user() from public;
revoke all on function public.assessment_templates_for_creator() from public;
revoke all on function public.public_assessment_result(text) from public;

grant execute on function public.create_assessment_template(uuid,uuid,text,text,text,text,text,timestamptz,text,integer,integer,integer,boolean,boolean,boolean,integer,integer,boolean,boolean) to authenticated;
grant execute on function public.upsert_assessment_question(uuid,uuid,integer,text,text,jsonb,text[],integer,text) to authenticated;
grant execute on function public.publish_assessment_template(uuid) to authenticated;
grant execute on function public.create_assessment_run(uuid,timestamptz,text) to authenticated;
grant execute on function public.assign_assessment_learner(uuid,text,boolean) to authenticated;
grant execute on function public.start_assessment_attempt(uuid) to authenticated;
grant execute on function public.assessment_attempt_payload(uuid) to authenticated;
grant execute on function public.submit_assessment_attempt(uuid,jsonb) to authenticated;
grant execute on function public.publish_assessment_result(uuid,boolean,boolean,text) to authenticated;
grant execute on function public.assessments_for_current_user() to authenticated;
grant execute on function public.assessment_templates_for_creator() to authenticated;
grant execute on function public.public_assessment_result(text) to anon,authenticated;
-- generate_due_assessment_runs remains service-role only.

insert into public.feature_flags(
  key,enabled,label,description,category,risk_level,lifecycle,
  learner_enabled,mentor_enabled,anonymous_enabled,is_guardrail,is_connected
) values
  ('enableAssessments',false,'Assessments and knowledge checks',
   'Allow Learning Partners to create objective tests and learners to complete scored attempts. Results are private by default.',
   'learning','medium','beta',null,null,false,true,true),
  ('enableScheduledAssessments',false,'Daily and weekly assessments',
   'Generate assessment runs automatically on a daily or weekly schedule through the existing trusted sweep.',
   'operations','medium','beta',false,null,false,true,true),
  ('enableAssessmentRandomization',false,'Randomised assessment delivery',
   'Randomise question and option order per run while keeping scoring deterministic and auditable.',
   'learning','medium','beta',null,null,false,true,true),
  ('enableAssessmentPublicResults',false,'Learner-controlled public results',
   'Let a learner explicitly publish an individual score and, when permitted, attendance. Partners and institutions cannot force public publication.',
   'trust','high','beta',null,false,true,true,true),
  ('enableAssessmentSocialSharing',false,'Share verified result links',
   'Show native share, copy-link and LinkedIn actions for a learner-published assessment result.',
   'growth','medium','beta',null,false,true,true,true)
on conflict(key) do update set
  label=excluded.label,description=excluded.description,category=excluded.category,risk_level=excluded.risk_level,
  lifecycle=excluded.lifecycle,is_guardrail=excluded.is_guardrail,is_connected=excluded.is_connected;
