-- ═══════════════════════════════════════════════════════════════════════
--  120 — EVERY CANDIDATE GETS THEIR OWN PAPER, THE CLOCK IS REAL, AND
--  NOTHING IS LOST WHEN A BROWSER DIES
--
--  078 built a genuine assessment engine — answer keys unreadable by
--  learners, scoring server-side, results private until published. Three
--  things in it do not survive contact with an actual exam:
--
--  ⚠️  1. THE SHUFFLE WAS PER RUN, NOT PER CANDIDATE. `question_order` is
--         computed once in `create_assessment_run` from
--         `md5(id||opens_at)` and stored on the run, so every candidate in
--         that run saw the SAME questions in the SAME order. Two people
--         side by side had identical papers, which is the one thing
--         randomisation exists to prevent. (Option order was already
--         per-attempt — `md5(value||attempt.id)` — so the intent was there;
--         the question order simply never got the same treatment.)
--
--  ⚠️  2. `duration_minutes` WAS NEVER ENFORCED. `submit_assessment_attempt`
--         checked only `run.closes_at`, and a run's window defaults to 1440
--         minutes. A "30-minute test" inside a one-day window could be taken
--         over twenty-four hours. The number was displayed to candidates and
--         meant nothing.
--
--  ⚠️  3. ANSWERS EXISTED ONLY IN THE BROWSER UNTIL SUBMIT. The whole
--         attempt arrived as one `p_answers` blob at the end, so a crash, a
--         flat battery or a dropped connection lost everything. For a
--         30-minute exam on Indian mobile data that is not an edge case.
--
--  WHAT THIS CHANGES
--
--  · The attempt PERSISTS its own paper. `question_ids` is drawn per attempt
--    and stored, rather than re-derived — a stored draw is auditable, and it
--    cannot shift under a candidate if the creator edits the template
--    mid-window.
--  · A pool larger than `question_limit` now means each candidate gets a
--    different SUBSET, not just a different order. That is what "a different
--    paper each" actually requires.
--  · `deadline_at` = least(started + duration, run closes). Enforced on
--    every save and on submit, and swept by `expire_assessment_attempts()`
--    so an abandoned attempt is graded on what was saved rather than
--    hanging in_progress forever.
--  · `save_assessment_answer` writes one question at a time, so review and
--    changing an answer work naturally and a dead browser costs nothing.
--    Last write wins per question, which makes it idempotent by nature.
--  · Integrity SIGNALS are recorded and shown to the creator as counts.
--
--  ⚠️  A SIGNAL IS EVIDENCE FOR A HUMAN, NEVER A VERDICT. Every one of these
--      is advisory and spoofable: a browser cannot prevent a second device,
--      cannot close another app, and cannot stop a phone camera. Recording
--      "the tab lost focus four times" is honest; concluding "cheated" from
--      it is not, so nothing here touches a score or a pass flag.
-- ═══════════════════════════════════════════════════════════════════════

alter table public.assessment_attempts
  add column if not exists question_ids uuid[] not null default '{}',
  add column if not exists deadline_at timestamptz;

/**
 * The run now holds the POOL, not a pre-truncated paper.
 *
 * 078 applied `limit question_limit` here, which is what forced every
 * candidate onto the same questions: the run had already decided which ten of
 * the fifty were "the" ten. Keeping the whole pool is what lets each attempt
 * draw its own subset — and for a template whose pool is exactly
 * `question_limit` long, nothing changes at all.
 *
 * `question_order` keeps its name and its meaning as the run's own ordering;
 * it is simply no longer the last word on what a candidate sees.
 */
-- ⚠️  REMOVES A PARAMETER DEFAULT, which `create or replace` also cannot do —
--     Postgres treats defaults as part of the signature. Its hint names the
--     fix: DROP FUNCTION create_assessment_run(uuid, timestamptz, text) first.
drop function if exists public.create_assessment_run(uuid, timestamptz, text);

create function public.create_assessment_run(p_template_id uuid,p_opens_at timestamptz,p_source text)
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
  from (select id,sequence_no from public.assessment_questions where template_id=p_template_id and active) q;

  if coalesce(array_length(v_order,1),0)<1 then raise exception 'ASSESSMENT_QUESTION_REQUIRED'; end if;
  insert into public.assessment_runs(template_id,source,opens_at,closes_at,status,question_order,created_by)
  values(p_template_id,p_source,p_opens_at,p_opens_at+make_interval(mins=>v_template.window_minutes),
    case when p_opens_at<=now() then 'open' else 'scheduled' end,v_order,v_uid)
  on conflict(template_id,opens_at) do update set updated_at=now()
  returning id into v_id;
  return v_id;
end;
$$;

comment on column public.assessment_attempts.question_ids is
  'This candidate''s own paper: the questions drawn for this attempt, in their order. Stored rather than re-derived so it is auditable and cannot shift under them mid-attempt.';
comment on column public.assessment_attempts.deadline_at is
  'least(started_at + template.duration_minutes, run.closes_at). The clock that is actually enforced.';

-- ── Integrity signals ─────────────────────────────────────────────────
create table public.assessment_attempt_signals (
  attempt_id  uuid not null references public.assessment_attempts(id) on delete cascade,
  kind        text not null check (kind in (
                'tab_hidden','window_blur','fullscreen_exit','copy_blocked',
                'paste_blocked','context_menu_blocked','camera_lost')),
  occurrences integer not null default 1 check (occurrences > 0),
  first_at    timestamptz not null default now(),
  last_at     timestamptz not null default now(),
  primary key (attempt_id, kind)
);

comment on table public.assessment_attempt_signals is
  'Advisory integrity counts for one attempt. Evidence for a human reviewer, never an automated verdict - every signal here is client-reported and spoofable, and none of them touch a score.';

alter table public.assessment_attempt_signals enable row level security;

-- The candidate may see their own (nothing here is secret from them - they
-- generated it), and the creator may see it for their own assessment.
create policy assessment_signals_read on public.assessment_attempt_signals
  for select using (
    exists (
      select 1 from public.assessment_attempts a
       where a.id = attempt_id
         and (
           a.learner_id = auth.uid()
           or exists (
             select 1 from public.assessment_runs r
               join public.assessment_templates t on t.id = r.template_id
              where r.id = a.run_id and t.creator_id = auth.uid()
           )
         )
    )
    or public.is_admin()
  );

-- ── The per-candidate draw ────────────────────────────────────────────
/**
 * Deterministic, seeded on the ATTEMPT: the same candidate reloading gets
 * the same paper, two candidates get different ones. `order by md5(...)` is
 * a stable pseudo-shuffle without needing a session-level setseed, which
 * would not survive the connection pooler.
 */
create or replace function public.draw_attempt_paper(
  p_attempt_id uuid, p_pool uuid[], p_limit integer, p_randomize boolean
) returns uuid[]
language sql immutable set search_path = public as $$
  select coalesce(array_agg(id order by ord), '{}'::uuid[])
  from (
    select id,
           case when p_randomize
                then md5(id::text || p_attempt_id::text)
                -- Not randomised: keep the pool's own order.
                else lpad(idx::text, 8, '0')
           end as ord
      from unnest(p_pool) with ordinality as p(id, idx)
     order by case when p_randomize
                   then md5(id::text || p_attempt_id::text)
                   else lpad(idx::text, 8, '0') end
     limit greatest(p_limit, 1)
  ) drawn;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  A CANDIDATE MAY READ THEIR OWN DRAWN QUESTIONS, NOT THE WHOLE BANK
--
--  078's `assessment_questions_read` let anyone eligible for a run read
--  EVERY active question in the template — harmless before this migration,
--  because the run's own `question_order` (capped at `question_limit`) WAS
--  the paper, so "the whole bank" and "the paper" were the same set. Now
--  that each attempt draws its own subset (`draw_attempt_paper`, above),
--  the bank is bigger than any one candidate's paper, and the old policy
--  hands out every OTHER candidate's questions too — readable directly by
--  a plain PostgREST call, no app code required. That defeats the entire
--  point of a per-candidate draw: reading the bank directly reconstructs
--  everyone's paper regardless of what was actually drawn for anyone.
--
--  ⚠️  SCOPED TO THE CALLER'S OWN ATTEMPT, NOT THE RUN. A question is
--      visible to a candidate once it is in `question_ids` on an attempt
--      THEY own. Before starting, a candidate has no attempt yet and the
--      product never needs this table directly before `start_assessment_attempt`
--      runs — that RPC is `security definer` and draws the paper itself,
--      unaffected by this policy either way.
--  ⚠️  THE CREATOR IS UNCHANGED — still every question in their own
--      template, for authoring.
-- ═══════════════════════════════════════════════════════════════════════
alter policy assessment_questions_read on public.assessment_questions
  using (
    public.is_assessment_creator(template_id, auth.uid())
    or exists (
      select 1 from public.assessment_attempts att
        join public.assessment_runs r on r.id = att.run_id
       where r.template_id = assessment_questions.template_id
         and att.learner_id = auth.uid()
         and assessment_questions.id = any(att.question_ids)
    )
  );

create or replace function public.start_assessment_attempt(p_run_id uuid)
returns json language plpgsql security definer set search_path=public as $$
declare
  v_uid uuid:=auth.uid();
  v_run public.assessment_runs%rowtype;
  v_template public.assessment_templates%rowtype;
  v_attempt public.assessment_attempts%rowtype;
  v_next integer;
  v_pool uuid[];
  v_paper uuid[];
  v_deadline timestamptz;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.assessment_flag_enabled('enableAssessments','learner') then raise exception 'FEATURE_DISABLED'; end if;
  select * into v_run from public.assessment_runs where id=p_run_id;
  if not found then raise exception 'NOT_FOUND'; end if;
  select * into v_template from public.assessment_templates where id=v_run.template_id;
  if not public.is_assessment_eligible(p_run_id,v_uid) then raise exception 'FORBIDDEN'; end if;
  if now()<v_run.opens_at or now()>=v_run.closes_at or v_run.status not in ('scheduled','open') then raise exception 'WINDOW_CLOSED'; end if;

  -- Resume rather than restart: same attempt, same paper, same deadline.
  select * into v_attempt from public.assessment_attempts
   where run_id=p_run_id and learner_id=v_uid and status='in_progress'
   order by attempt_no desc limit 1;
  if found then
    return json_build_object('attempt_id',v_attempt.id,'attempt_no',v_attempt.attempt_no,
                             'deadline_at',v_attempt.deadline_at,'resumed',true);
  end if;

  select coalesce(max(attempt_no),0)+1 into v_next from public.assessment_attempts where run_id=p_run_id and learner_id=v_uid;
  if v_next>v_template.max_attempts then raise exception 'ATTEMPT_LIMIT_REACHED'; end if;

  -- The pool is whatever the run selected; the PAPER is this candidate's own
  -- draw from it. A pool bigger than question_limit therefore means a
  -- different subset per candidate, not merely a different order.
  v_pool := v_run.question_order;
  if coalesce(array_length(v_pool,1),0) < 1 then raise exception 'ASSESSMENT_QUESTION_REQUIRED'; end if;

  insert into public.assessment_attempts(run_id,learner_id,attempt_no)
  values(p_run_id,v_uid,v_next) returning * into v_attempt;

  v_paper := public.draw_attempt_paper(v_attempt.id, v_pool, v_template.question_limit, v_template.randomize_questions);
  -- The clock a candidate is actually held to: their own duration, but never
  -- past the moment the run itself shuts.
  v_deadline := least(now() + make_interval(mins => v_template.duration_minutes), v_run.closes_at);

  update public.assessment_attempts
     set question_ids = v_paper, deadline_at = v_deadline
   where id = v_attempt.id;

  insert into public.assessment_assignments(run_id,learner_id,required,assigned_by,status)
  values(p_run_id,v_uid,false,v_template.creator_id,'started')
  on conflict(run_id,learner_id) do update set status='started',updated_at=now();

  return json_build_object('attempt_id',v_attempt.id,'attempt_no',v_attempt.attempt_no,
                           'deadline_at',v_deadline,'resumed',false);
end;
$$;

/**
 * The attempt as its own candidate sees it: THEIR questions, in THEIR order,
 * with the answers already saved so a reload resumes exactly where they were.
 */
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
    'opens_at',v_run.opens_at,'closes_at',v_run.closes_at,
    'deadline_at',v_attempt.deadline_at,
    -- Already-saved answers travel with the payload: that is what makes
    -- "go back and change it" survive a reload.
    'saved_answers',coalesce(v_attempt.answers,'{}'::jsonb),
    'randomize_options',v_template.randomize_options,
    'questions',(select coalesce(json_agg(json_build_object(
      'id',q.id,'kind',q.kind,'prompt',q.prompt,'options',case when v_template.randomize_options then
        (select jsonb_agg(value order by md5(value#>>'{}'||v_attempt.id::text)) from jsonb_array_elements(q.options)) else q.options end,
      'points',q.points
    ) order by array_position(v_attempt.question_ids,q.id)),'[]'::json)
    from public.assessment_questions q where q.id=any(v_attempt.question_ids) and q.active)
  );
end;
$$;

/**
 * Save ONE answer. Called as the candidate works, so review and changing an
 * answer are ordinary actions rather than a final all-or-nothing submit.
 *
 * Idempotent by nature: last write wins for that question.
 */
create or replace function public.save_assessment_answer(
  p_attempt_id uuid, p_question_id uuid, p_answers jsonb
) returns json
language plpgsql security definer set search_path=public as $$
declare v_uid uuid:=auth.uid(); v_attempt public.assessment_attempts%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if jsonb_typeof(p_answers) <> 'array' then raise exception 'VALIDATION_FAILED'; end if;

  select * into v_attempt from public.assessment_attempts
   where id=p_attempt_id and learner_id=v_uid for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_attempt.status <> 'in_progress' then raise exception 'CONFLICT'; end if;
  if v_attempt.deadline_at is not null and now() > v_attempt.deadline_at then
    raise exception 'ATTEMPT_EXPIRED';
  end if;
  -- Only a question on THIS candidate's paper. Answering something they were
  -- never served would score against a question they never saw.
  if not (p_question_id = any(v_attempt.question_ids)) then raise exception 'QUESTION_NOT_IN_ATTEMPT'; end if;

  update public.assessment_attempts
     set answers = jsonb_set(coalesce(answers,'{}'::jsonb), array[p_question_id::text], p_answers, true),
         updated_at = now()
   where id = p_attempt_id;

  return json_build_object('saved',true,'question_id',p_question_id);
end;
$$;

/**
 * Record an integrity signal. Counts, not a log of every flicker: a tab
 * switched forty times is one row with occurrences=40, which is what a
 * reviewer needs and is bounded.
 */
create or replace function public.record_assessment_signal(
  p_attempt_id uuid, p_kind text
) returns void
language plpgsql security definer set search_path=public as $$
declare v_uid uuid:=auth.uid();
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not exists (
    select 1 from public.assessment_attempts
     where id=p_attempt_id and learner_id=v_uid and status='in_progress'
  ) then raise exception 'NOT_FOUND'; end if;

  insert into public.assessment_attempt_signals(attempt_id,kind)
  values(p_attempt_id,p_kind)
  on conflict (attempt_id,kind) do update
    set occurrences = public.assessment_attempt_signals.occurrences + 1,
        last_at = now();
end;
$$;

/**
 * Grade what an expired attempt had saved, rather than leaving it
 * in_progress forever. Service-role, called from the same cron route pattern
 * the campaign sweep already uses — not pg_cron.
 *
 * This is what makes "finish within the time" true: the clock closes the
 * attempt whether or not the candidate's browser is still alive.
 */
create or replace function public.expire_assessment_attempts()
returns integer
language plpgsql security definer set search_path=public as $$
declare v_attempt public.assessment_attempts%rowtype; v_count integer:=0;
begin
  if coalesce(auth.jwt()->>'role','') <> 'service_role' then raise exception 'FORBIDDEN'; end if;

  for v_attempt in
    select * from public.assessment_attempts
     where status='in_progress' and deadline_at is not null and now() > deadline_at
  loop
    perform public.grade_assessment_attempt(v_attempt.id);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

/**
 * The scoring half of submit, extracted so the expiry sweep grades by
 * exactly the same rules a candidate's own submit does — one scorer, not
 * two that can drift.
 *
 * Scores over the ATTEMPT's paper, not the run's pool: with a per-candidate
 * subset those are no longer the same set, and scoring the pool would mark
 * someone against questions they were never shown.
 */
create or replace function public.grade_assessment_attempt(p_attempt_id uuid)
returns json
language plpgsql security definer set search_path=public as $$
declare
  v_attempt public.assessment_attempts%rowtype;
  v_run public.assessment_runs%rowtype;
  v_template public.assessment_templates%rowtype;
  v_question record; v_given text[]; v_correct text[];
  v_score integer:=0; v_max integer:=0; v_bps integer;
begin
  select * into v_attempt from public.assessment_attempts where id=p_attempt_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_attempt.status <> 'in_progress' then raise exception 'CONFLICT'; end if;
  select * into v_run from public.assessment_runs where id=v_attempt.run_id;
  select * into v_template from public.assessment_templates where id=v_run.template_id;

  for v_question in
    select q.id,q.points,k.correct_answers
      from public.assessment_questions q
      join public.assessment_answer_keys k on k.question_id=q.id
     where q.id = any(v_attempt.question_ids) and q.active
  loop
    v_max := v_max + v_question.points;
    select coalesce(array_agg(value order by value),'{}'::text[]) into v_given
      from jsonb_array_elements_text(coalesce(v_attempt.answers->v_question.id::text,'[]'::jsonb));
    select coalesce(array_agg(value order by value),'{}'::text[]) into v_correct
      from jsonb_array_elements_text(v_question.correct_answers);
    if v_given = v_correct then v_score := v_score + v_question.points; end if;
  end loop;

  v_bps := case when v_max=0 then 0 else round(v_score::numeric*10000/v_max)::integer end;

  update public.assessment_attempts
     set score_points=v_score,max_points=v_max,score_bps=v_bps,
         passed=(v_bps>=v_template.pass_bps),status='graded',
         submitted_at=coalesce(submitted_at,now()),graded_at=now()
   where id=p_attempt_id;

  update public.assessment_assignments set status='submitted',updated_at=now()
   where run_id=v_attempt.run_id and learner_id=v_attempt.learner_id;

  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
  values(v_attempt.learner_id,'learner','assessment.attempt_graded','assessment_attempt',p_attempt_id::text,
         jsonb_build_object('score_bps',v_bps,'passed',v_bps>=v_template.pass_bps,
                            'questions',coalesce(array_length(v_attempt.question_ids,1),0)));

  return json_build_object('score_points',v_score,'max_points',v_max,'score_bps',v_bps,
                           'passed',v_bps>=v_template.pass_bps);
end;
$$;

/**
 * Submit. Answers may still arrive in one blob (an older client, or a
 * candidate who never triggered a save), and each one is merged through the
 * same per-question path so the stored paper stays the source of truth.
 */
create or replace function public.submit_assessment_attempt(p_attempt_id uuid,p_answers jsonb)
returns json language plpgsql security definer set search_path=public as $$
declare v_uid uuid:=auth.uid(); v_attempt public.assessment_attempts%rowtype; v_run public.assessment_runs%rowtype;
  v_key text;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if jsonb_typeof(p_answers)<>'object' then raise exception 'VALIDATION_FAILED'; end if;
  select * into v_attempt from public.assessment_attempts where id=p_attempt_id and learner_id=v_uid for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_attempt.status<>'in_progress' then raise exception 'CONFLICT'; end if;
  select * into v_run from public.assessment_runs where id=v_attempt.run_id;
  if now()>=v_run.closes_at then raise exception 'WINDOW_CLOSED'; end if;
  if v_attempt.deadline_at is not null and now() > v_attempt.deadline_at then
    raise exception 'ATTEMPT_EXPIRED';
  end if;

  -- Merge rather than replace: a save-as-you-go answer must not be wiped by
  -- a submit body that happens to omit it.
  for v_key in select jsonb_object_keys(p_answers) loop
    if v_key::uuid = any(v_attempt.question_ids) then
      update public.assessment_attempts
         set answers = jsonb_set(coalesce(answers,'{}'::jsonb), array[v_key], p_answers->v_key, true)
       where id = p_attempt_id;
    end if;
  end loop;

  return public.grade_assessment_attempt(p_attempt_id);
end;
$$;

-- ── The camera, switchable and off ────────────────────────────────────
--  ⚠️  DEFAULT OFF, AND IT STAYS OFF UNTIL THERE IS A LEGAL SIGN-OFF. A face
--      is personal data under the DPDP Act 2023, and for a candidate under
--      18 that means verifiable parental consent. This flag exists so the
--      capability is ready and switchable per user (the override layer 025
--      built) — NOT so it can be turned on casually.
--
--  ⚠️  NOTHING IS RECORDED OR UPLOADED. What this enables is a live
--      self-view plus a `camera_lost` signal. Storing frames is a separate
--      decision with a retention policy attached, and it is deliberately
--      not built here.
insert into public.feature_flags(
  key,enabled,description,label,category,risk_level,lifecycle,
  learner_enabled,mentor_enabled,anonymous_enabled,is_guardrail,is_connected
) values (
  'enableProctoringCamera',false,
  'Ask a candidate to keep their camera on during an assessment, with consent, as a live self-view only. No frames are recorded, stored or uploaded. A face is personal data under the DPDP Act and a candidate under 18 needs verifiable parental consent, so this stays off until that is in place - and it can be enabled for named users rather than everyone.',
  'Assessment camera (consent-gated)','trust','high','planned',
  null,null,false,true,true
) on conflict(key) do update set
  description=excluded.description,label=excluded.label,category=excluded.category,
  risk_level=excluded.risk_level,lifecycle=excluded.lifecycle,
  is_guardrail=excluded.is_guardrail,is_connected=excluded.is_connected;

revoke all on function public.expire_assessment_attempts() from public,anon,authenticated;
grant execute on function public.expire_assessment_attempts() to service_role;
revoke all on function public.grade_assessment_attempt(uuid) from public,anon;
