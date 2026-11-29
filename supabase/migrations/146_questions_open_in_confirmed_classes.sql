-- ═══════════════════════════════════════════════════════════════════════
--  146 — A CONFIRMED CLASS STILL TAKES QUESTIONS
-- ═══════════════════════════════════════════════════════════════════════
--  Found by driving the UI: a learner enrolled in a CONFIRMED class typed a
--  question, pressed Ask, and the server answered
--  `409 SESSION_CLOSED`.
--
--  ⚠️  `confirmed` MEANS THE CLASS IS DEFINITELY HAPPENING. It is the state
--      a session reaches when its learner floor is met — still in the
--      future, usually with seats free. Refusing questions there switches
--      the feature off at the exact moment a class succeeds, and for a
--      prospective joiner it removes the pre-join question just when they
--      are deciding whether to pay.
--
--  ⚠️  THESE TWO FUNCTIONS WERE THE OUTLIERS, NOT THE RULE. Everything
--      else already treats the open states as a set:
--
--        029_live_delivery.sql:148   ('scheduled','confirmed')
--        084_low_cost_channels:234   ('scheduled','confirmed','live')
--        084_low_cost_channels:279   ('scheduled','confirmed','live')
--        119_mid_join_pays:382       ('scheduled','confirmed','live')
--
--      Only `ask_question` (028, re-declared by 065) and
--      `ask_prejoin_question` (065) used `<> 'scheduled'`.
--
--      This is the THIRD instance of the same oversight. `enrol()` had it
--      too — see src/lib/sessions/enrol.test.ts, "A class must not stop
--      taking learners the moment it succeeds" — and the session page's own
--      `canAsk` gate had it, fixed alongside this. A pair that keeps being
--      written as a single value wants a name, which is why the page now
--      uses `OPEN_FOR_QUESTIONS`.
--
--  ⚠️  `live` IS DELIBERATELY NOT ADDED. Questions during delivery are the
--      live room's chat and pace signals, which have their own gates in
--      029. Widening these two functions to cover `live` would be a scope
--      change nobody asked for, not a bug fix.
--
--  Both bodies below are reproduced VERBATIM from 065 apart from the single
--  status line, following 129's precedent: re-declaring a function from a
--  half-remembered summary is how a guard silently loses a check.
-- ═══════════════════════════════════════════════════════════════════════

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
  -- 146: was `<> 'scheduled'`, which refused a class that had met its floor.
  if v_status not in ('scheduled','confirmed') then raise exception 'SESSION_CLOSED'; end if;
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
  -- 146: was `<> 'scheduled'`. The `scheduled_at` guard is untouched — a
  -- pre-join question about a class that has already started is a late-join
  -- question, which is a different feature (043).
  if v_session.status not in ('scheduled','confirmed') or v_session.scheduled_at <= now() then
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

comment on function public.ask_question is
  'Enrolled learner asks a question. Open while the class is scheduled OR confirmed — confirmed means the floor was met, not that the door closed (146).';
comment on function public.ask_prejoin_question is
  'Prospective learner asks before committing. Open while scheduled or confirmed and still in the future (146).';
