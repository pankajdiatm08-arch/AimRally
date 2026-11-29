-- ═══════════════════════════════════════════════════════════════════════
--  065 — PRE-JOIN QUESTIONS WITH ATTENTION AND ABUSE CONTROLS
--
--  A prospective learner may ask a concise question before paying or
--  reserving a seat. The Learning Partner can answer it publicly, which
--  reduces uncertainty without turning the class page into a free private
--  consulting channel.
--
--  The safeguards are structural:
--    · signed-in active learners only
--    · two unanswered questions per learner/session
--    · per-minute and per-day database rate limits
--    · duplicate and contact-detail/link refusal
--    · creator moderation with an audit trail
--    · prospective askers are never named in the public projection
--    · direct table reads/writes are denied; every view is projected
-- ═══════════════════════════════════════════════════════════════════════

alter table public.session_questions
  add column if not exists question_kind text not null default 'participant',
  add column if not exists moderation_status text not null default 'visible',
  add column if not exists body_fingerprint text,
  add column if not exists hidden_at timestamptz,
  add column if not exists hidden_by uuid references public.profiles(id) on delete set null,
  add column if not exists hidden_reason text;

alter table public.session_questions
  drop constraint if exists session_questions_question_kind_check,
  add constraint session_questions_question_kind_check
    check (question_kind in ('participant','pre_join')),
  drop constraint if exists session_questions_moderation_status_check,
  add constraint session_questions_moderation_status_check
    check (moderation_status in ('visible','hidden')),
  drop constraint if exists session_questions_hidden_is_whole,
  add constraint session_questions_hidden_is_whole check (
    (moderation_status = 'visible' and hidden_at is null and hidden_by is null and hidden_reason is null)
    or
    (moderation_status = 'hidden' and hidden_at is not null and hidden_by is not null
      and length(trim(coalesce(hidden_reason,''))) between 3 and 300)
  );

update public.session_questions
   set body_fingerprint = encode(
     digest(lower(regexp_replace(trim(body), '\s+', ' ', 'g')), 'sha256'),
     'hex'
   )
 where body_fingerprint is null;

alter table public.session_questions alter column body_fingerprint set not null;

create index if not exists idx_questions_prejoin_open
  on public.session_questions(session_id, asked_by, created_at desc)
  where question_kind = 'pre_join' and answer is null and moderation_status = 'visible';
create index if not exists idx_questions_fingerprint
  on public.session_questions(session_id, body_fingerprint, created_at desc);

create table public.session_question_settings (
  session_id                  uuid primary key references public.sessions(id) on delete cascade,
  prejoin_enabled             boolean not null default true,
  max_open_per_learner        smallint not null default 2 check (max_open_per_learner between 1 and 5),
  updated_by                  uuid not null references public.profiles(id),
  updated_at                  timestamptz not null default now()
);

alter table public.session_question_settings enable row level security;
create policy question_settings_no_direct_access on public.session_question_settings
for select using (false);

-- Question text is not a place for phone numbers, email addresses,
-- messaging handles or off-platform promotional links. The learner can
-- still ask a normal substantive question containing punctuation or a
-- technology name; this is deliberately narrower than a profanity filter.
create or replace function public.question_content_flagged(p_text text)
returns boolean language sql immutable as $$
  select p_text is null
    or length(trim(p_text)) < 5
    or p_text ~* 'https?://|www\.'
    or p_text ~* '\y[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\y'
    or p_text ~* '(\+?91[- .]?)?[6-9][0-9]{9}'
    or p_text ~* '\y(whatsapp|telegram|signal|instagram|dm me|call me|text me)\y'
    or p_text ~ '(.)\1{14,}';
$$;

create or replace function public.question_feature_enabled(p_key text, p_role text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select enabled from public.feature_flags_for_current_user(p_role)
     where key = p_key
  ), false);
$$;

create or replace function public.question_settings(p_session_id uuid)
returns json language plpgsql stable security definer set search_path = public as $$
declare v_row public.session_question_settings%rowtype;
begin
  if not exists (select 1 from public.sessions where id = p_session_id) then
    raise exception 'NOT_FOUND';
  end if;
  select * into v_row from public.session_question_settings where session_id = p_session_id;
  return json_build_object(
    'prejoin_enabled', coalesce(v_row.prejoin_enabled, true),
    'max_open_per_learner', coalesce(v_row.max_open_per_learner, 2)
  );
end;
$$;

create or replace function public.set_prejoin_questions(
  p_session_id uuid, p_enabled boolean
) returns json
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not exists (
    select 1 from public.sessions where id = p_session_id and mentor_id = v_uid
  ) then raise exception 'FORBIDDEN'; end if;

  insert into public.session_question_settings(session_id,prejoin_enabled,updated_by)
  values (p_session_id,coalesce(p_enabled,false),v_uid)
  on conflict (session_id) do update
    set prejoin_enabled=excluded.prejoin_enabled,updated_by=v_uid,updated_at=now();

  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
  values (v_uid,'mentor','session.prejoin_questions_changed','session',p_session_id,
          jsonb_build_object('enabled',coalesce(p_enabled,false)));
  return json_build_object('enabled',coalesce(p_enabled,false));
end;
$$;

-- Existing enrolled-participant question flow, now with the same bounded
-- attention and content protections. This replaces the 028 definition.
create or replace function public.ask_question(
  p_session_id uuid, p_body text, p_anonymous boolean default false
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid(); v_id uuid; v_status text; v_limit json;
  v_body text := trim(coalesce(p_body,''));
  v_fingerprint text;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.question_feature_enabled('enableSessionQuestions','learner') then
    raise exception 'FEATURE_DISABLED';
  end if;

  select status into v_status from public.sessions where id = p_session_id;
  if v_status is null then raise exception 'NOT_FOUND'; end if;
  if v_status <> 'scheduled' then raise exception 'SESSION_CLOSED'; end if;
  if length(v_body) not between 5 and 1000 or public.question_content_flagged(v_body) then
    raise exception 'QUESTION_CONTENT_NOT_ALLOWED';
  end if;
  if not exists (
    select 1 from public.session_participants
     where session_id = p_session_id and user_id = v_uid and seat_status <> 'released'
  ) then raise exception 'NOT_A_PARTICIPANT'; end if;

  select public.consume_rate_limit('session_question_minute',v_uid::text,3,60) into v_limit;
  if coalesce((v_limit->>'allowed')::boolean,false) is false then raise exception 'RATE_LIMITED'; end if;
  select public.consume_rate_limit('session_question_day',v_uid::text,20,86400) into v_limit;
  if coalesce((v_limit->>'allowed')::boolean,false) is false then raise exception 'RATE_LIMITED'; end if;

  v_fingerprint := encode(digest(lower(regexp_replace(v_body,'\s+',' ','g')),'sha256'),'hex');
  if exists (
    select 1 from public.session_questions
     where session_id=p_session_id and asked_by=v_uid and body_fingerprint=v_fingerprint
       and created_at > now() - interval '30 days'
  ) then raise exception 'DUPLICATE_QUESTION'; end if;

  insert into public.session_questions(
    session_id,asked_by,body,anonymous,question_kind,body_fingerprint
  ) values (
    p_session_id,v_uid,v_body,coalesce(p_anonymous,false),'participant',v_fingerprint
  ) returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.ask_prejoin_question(
  p_session_id uuid, p_body text
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid(); v_id uuid; v_session public.sessions%rowtype;
  v_settings public.session_question_settings%rowtype;
  v_limit json; v_body text := trim(coalesce(p_body,'')); v_fingerprint text;
  v_max int := 2;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.question_feature_enabled('enableSessionQuestions','learner')
     or not public.question_feature_enabled('enablePreJoinQuestions','learner') then
    raise exception 'FEATURE_DISABLED';
  end if;
  if not exists (
    select 1 from public.role_memberships
     where user_id=v_uid and role='learner' and status='active'
  ) then raise exception 'ROLE_NOT_HELD'; end if;

  select * into v_session from public.sessions where id=p_session_id;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_session.status <> 'scheduled' or v_session.scheduled_at <= now() then
    raise exception 'SESSION_CLOSED';
  end if;
  if v_session.mentor_id = v_uid then raise exception 'CONFLICT'; end if;
  if exists (
    select 1 from public.session_participants
     where session_id=p_session_id and user_id=v_uid and seat_status <> 'released'
  ) then raise exception 'ALREADY_A_PARTICIPANT'; end if;
  if public.is_blocked_between(v_uid,v_session.mentor_id) then raise exception 'BLOCKED'; end if;

  select * into v_settings from public.session_question_settings where session_id=p_session_id;
  if found then
    if not v_settings.prejoin_enabled then raise exception 'PREJOIN_QUESTIONS_CLOSED'; end if;
    v_max := v_settings.max_open_per_learner;
  end if;

  if length(v_body) not between 10 and 500 or public.question_content_flagged(v_body) then
    raise exception 'QUESTION_CONTENT_NOT_ALLOWED';
  end if;

  select public.consume_rate_limit('prejoin_question_minute',v_uid::text,1,60) into v_limit;
  if coalesce((v_limit->>'allowed')::boolean,false) is false then raise exception 'RATE_LIMITED'; end if;
  select public.consume_rate_limit('prejoin_question_day',v_uid::text,5,86400) into v_limit;
  if coalesce((v_limit->>'allowed')::boolean,false) is false then raise exception 'RATE_LIMITED'; end if;

  -- The open-question and session-cap checks below are followed by an
  -- insert. Serialise that small critical section per session so two tabs
  -- cannot both observe the same remaining slot and exceed either cap.
  perform pg_advisory_xact_lock(
    hashtextextended('prejoin-question:' || p_session_id::text, 0)
  );

  if (select count(*) from public.session_questions
       where session_id=p_session_id and asked_by=v_uid and question_kind='pre_join'
         and answer is null and moderation_status='visible') >= v_max then
    raise exception 'OPEN_QUESTION_LIMIT';
  end if;
  if (select count(*) from public.session_questions
       where session_id=p_session_id and question_kind='pre_join'
         and moderation_status='visible') >= 100 then
    raise exception 'QUESTION_CAP_REACHED';
  end if;

  v_fingerprint := encode(digest(lower(regexp_replace(v_body,'\s+',' ','g')),'sha256'),'hex');
  if exists (
    select 1 from public.session_questions
     where session_id=p_session_id and body_fingerprint=v_fingerprint
       and created_at > now() - interval '30 days'
  ) then raise exception 'DUPLICATE_QUESTION'; end if;

  insert into public.session_questions(
    session_id,asked_by,body,anonymous,question_kind,body_fingerprint
  ) values (p_session_id,v_uid,v_body,true,'pre_join',v_fingerprint)
  returning id into v_id;

  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
  values (v_uid,'learner','session.prejoin_question_asked','session_question',v_id,
          jsonb_build_object('session_id',p_session_id));
  return v_id;
end;
$$;

create or replace function public.answer_question(p_question_id uuid, p_answer text)
returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_question public.session_questions%rowtype; v_mentor uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.question_feature_enabled('enableSessionQuestions','mentor') then
    raise exception 'FEATURE_DISABLED';
  end if;
  select * into v_question from public.session_questions where id=p_question_id;
  if not found then raise exception 'NOT_FOUND'; end if;
  select mentor_id into v_mentor from public.sessions where id=v_question.session_id;
  if v_mentor <> v_uid then raise exception 'FORBIDDEN'; end if;
  if v_question.question_kind='pre_join'
     and not public.question_feature_enabled('enablePreJoinQuestions','mentor') then
    raise exception 'FEATURE_DISABLED';
  end if;
  if v_question.moderation_status <> 'visible' then raise exception 'QUESTION_HIDDEN'; end if;
  if length(trim(coalesce(p_answer,''))) not between 2 and 2000 then raise exception 'VALIDATION_FAILED'; end if;
  if public.question_content_flagged(p_answer) then raise exception 'QUESTION_CONTENT_NOT_ALLOWED'; end if;

  update public.session_questions set answer=trim(p_answer),answered_at=now()
   where id=p_question_id;
  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
  values (v_uid,'mentor','session.question_answered','session_question',p_question_id,
          jsonb_build_object('kind',v_question.question_kind));
end;
$$;

create or replace function public.moderate_session_question(
  p_question_id uuid, p_hidden boolean, p_reason text default null
) returns json
language plpgsql security definer set search_path = public as $$
declare v_uid uuid:=auth.uid(); v_question public.session_questions%rowtype; v_session public.sessions%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  select * into v_question from public.session_questions where id=p_question_id;
  if not found then raise exception 'NOT_FOUND'; end if;
  select * into v_session from public.sessions where id=v_question.session_id;
  if v_session.mentor_id <> v_uid and not public.has_scope('platform') and not public.has_scope('safety') then
    raise exception 'FORBIDDEN';
  end if;
  if coalesce(p_hidden,false) and length(trim(coalesce(p_reason,''))) < 3 then
    raise exception 'REASON_REQUIRED';
  end if;

  update public.session_questions
     set moderation_status=case when coalesce(p_hidden,false) then 'hidden' else 'visible' end,
         hidden_at=case when coalesce(p_hidden,false) then now() else null end,
         hidden_by=case when coalesce(p_hidden,false) then v_uid else null end,
         hidden_reason=case when coalesce(p_hidden,false) then trim(p_reason) else null end
   where id=p_question_id;

  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,reason,metadata)
  values (v_uid,case when v_session.mentor_id=v_uid then 'mentor' else 'admin' end,
          case when coalesce(p_hidden,false) then 'session.question_hidden' else 'session.question_restored' end,
          'session_question',p_question_id,nullif(trim(coalesce(p_reason,'')),''),
          jsonb_build_object('session_id',v_question.session_id,'kind',v_question.question_kind));
  return json_build_object('hidden',coalesce(p_hidden,false));
end;
$$;

drop function if exists public.vote_question(uuid);
create or replace function public.vote_question(p_question_id uuid, p_voted boolean default null)
returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid:=auth.uid(); v_removed int; v_question public.session_questions%rowtype;
  v_session public.sessions%rowtype; v_limit json;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.question_feature_enabled('enableSessionQuestions','learner') then
    raise exception 'FEATURE_DISABLED';
  end if;
  select * into v_question from public.session_questions where id=p_question_id;
  if not found or v_question.moderation_status <> 'visible' then raise exception 'NOT_FOUND'; end if;
  if v_question.question_kind='pre_join'
     and not public.question_feature_enabled('enablePreJoinQuestions','learner') then
    raise exception 'FEATURE_DISABLED';
  end if;
  if v_question.asked_by=v_uid then raise exception 'SELF_VOTE_NOT_ALLOWED'; end if;
  select * into v_session from public.sessions where id=v_question.session_id;

  if v_question.question_kind='participant' then
    if not exists (select 1 from public.session_participants
      where session_id=v_question.session_id and user_id=v_uid and seat_status <> 'released') then
      raise exception 'NOT_A_PARTICIPANT';
    end if;
  else
    if not exists (select 1 from public.role_memberships
      where user_id=v_uid and role='learner' and status='active') then
      raise exception 'ROLE_NOT_HELD';
    end if;
    if public.is_blocked_between(v_uid,v_session.mentor_id) then raise exception 'BLOCKED'; end if;
  end if;

  select public.consume_rate_limit('question_vote_day',v_uid::text,50,86400) into v_limit;
  if coalesce((v_limit->>'allowed')::boolean,false) is false then raise exception 'RATE_LIMITED'; end if;

  if p_voted is true then
    insert into public.question_votes(question_id,user_id)
    values (p_question_id,v_uid) on conflict do nothing;
    return json_build_object('voted',true);
  elsif p_voted is false then
    delete from public.question_votes where question_id=p_question_id and user_id=v_uid;
    return json_build_object('voted',false);
  end if;

  -- Backward-compatible toggle for older callers. New application clients
  -- always send an explicit desired state so retries and double clicks are
  -- idempotent rather than vote-then-unvote.
  delete from public.question_votes where question_id=p_question_id and user_id=v_uid;
  get diagnostics v_removed=row_count;
  if v_removed=0 then
    insert into public.question_votes(question_id,user_id) values (p_question_id,v_uid);
  end if;
  return json_build_object('voted',v_removed=0);
end;
$$;

-- Direct table reads exposed anonymous askers in 028 because RLS can grant
-- a row but cannot redact asked_by. All reads now go through list_questions.
drop policy if exists questions_participant_read on public.session_questions;
drop policy if exists questions_insert on public.session_questions;
drop policy if exists votes_own on public.question_votes;
create policy questions_no_direct_access on public.session_questions for select using (false);
create policy question_votes_no_direct_access on public.question_votes for select using (false);

-- Widens the return type (pre-join columns), which `create or replace`
-- cannot do — Postgres names the fix in its own hint: DROP FUNCTION first.
-- This rejection took 146 with it.
drop function if exists public.list_questions(uuid);

create function public.list_questions(p_session_id uuid)
returns table (
  id uuid, body text, anonymous boolean, asker_name text, asker_id uuid,
  upvotes int, answer text, answered_at timestamptz, voted boolean,
  question_kind text, mine boolean, can_vote boolean, moderation_status text,
  created_at timestamptz
)
language plpgsql security definer set search_path = public stable as $$
declare
  v_uid uuid:=auth.uid(); v_is_participant boolean:=false; v_is_mentor boolean:=false;
  v_questions_enabled boolean:=false; v_prejoin_enabled boolean:=false;
begin
  if not exists (select 1 from public.sessions where id=p_session_id) then raise exception 'NOT_FOUND'; end if;
  if v_uid is not null then
    select exists(select 1 from public.session_participants
      where session_id=p_session_id and user_id=v_uid and seat_status <> 'released') into v_is_participant;
    select exists(select 1 from public.sessions where id=p_session_id and mentor_id=v_uid) into v_is_mentor;
  end if;
  v_questions_enabled:=public.question_feature_enabled(
    'enableSessionQuestions',case when v_is_mentor then 'mentor' else 'learner' end
  );
  if not v_questions_enabled then return; end if;
  v_prejoin_enabled:=public.question_feature_enabled(
    'enablePreJoinQuestions',case when v_is_mentor then 'mentor' else 'learner' end
  );

  return query
  select q.id,q.body,
         case when q.question_kind='pre_join' then true else q.anonymous end,
         case
           when q.question_kind='pre_join' then null
           when q.anonymous then null
           when v_is_participant or v_is_mentor then p.full_name
           else null
         end,
         case
           when q.asked_by=v_uid then q.asked_by
           when q.question_kind='participant' and not q.anonymous and (v_is_participant or v_is_mentor) then q.asked_by
           else null
         end,
         q.upvotes,q.answer,q.answered_at,
         exists(select 1 from public.question_votes v where v.question_id=q.id and v.user_id=v_uid),
         q.question_kind,q.asked_by=v_uid,
         v_uid is not null and q.asked_by<>v_uid and (
           (q.question_kind='participant' and v_is_participant)
           or
           (q.question_kind='pre_join' and exists(select 1 from public.role_memberships r
              where r.user_id=v_uid and r.role='learner' and r.status='active'))
         ),
         q.moderation_status,q.created_at
    from public.session_questions q
    join public.profiles p on p.id=q.asked_by
   where q.session_id=p_session_id
     and q.moderation_status='visible'
     and (q.question_kind<>'pre_join' or v_prejoin_enabled)
     and (
       v_is_participant or v_is_mentor
       or q.asked_by=v_uid
       or (q.question_kind='pre_join' and q.answer is not null)
     )
   order by case when q.answer is null then 0 else 1 end,q.upvotes desc,q.created_at;
end;
$$;

insert into public.feature_flags(
  key,enabled,description,label,category,risk_level,lifecycle,
  learner_enabled,mentor_enabled,anonymous_enabled,is_guardrail,is_connected
) values (
  'enablePreJoinQuestions',true,
  'Let a signed-in prospective learner ask a limited public question before reserving a seat. Database rate limits, duplicate detection, contact-detail blocking and creator moderation protect partner attention.',
  'Questions before joining','learning','medium','beta',null,null,true,true,true
) on conflict (key) do update set
  description=excluded.description,label=excluded.label,category=excluded.category,
  risk_level=excluded.risk_level,lifecycle=excluded.lifecycle,
  is_guardrail=excluded.is_guardrail,is_connected=excluded.is_connected;
