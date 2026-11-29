-- ═══════════════════════════════════════════════════════════════════════
--  122 — RELEASE RESULTS WHEN YOU CHOOSE, AND A REPORT WORTH READING
--
--  078 grades on submit and hands the score straight back, and that is right
--  for a practice quiz. It is wrong for an exam anybody competes in: with a
--  window open for a day, the first candidate finishes, tells everyone the
--  pass mark was easy — or which questions came up — and the rest of the
--  window is compromised. There was no way to hold a result.
--
--  It also told a candidate only their total. "34/50, passed" is a mark, not
--  feedback: it says nothing about which topics they lost, and a mock test
--  whose whole product is diagnosis has to say that.
--
--  ⚠️  A SCORE MAY BE IMMEDIATE; AN ANSWER KEY MAY NOT. `result_release`
--      controls when the MARK appears. Revealing which options were correct
--      is a separate, stricter gate — it happens only once the run has CLOSED
--      (or the creator releases explicitly), because a candidate who can see
--      the key while the window is still open is holding the paper for
--      everybody who has not sat it yet. Two different risks, two different
--      switches.
--
--  ⚠️  'immediate' IS THE DEFAULT, so nothing changes for an existing
--      template: this is additive.
--
--  ⚠️  ITEM ANALYSIS IS PER QUESTION, NEVER PER PERSON PER QUESTION IN THE
--      AGGREGATE VIEW. The creator's report shows "72% got Q4 right", which
--      teaches them their own question was ambiguous. The per-candidate rows
--      show scores and integrity counts, and a creator can open one
--      candidate's own report — but the aggregate never becomes a grid of who
--      failed what, which is a surveillance artefact rather than a teaching
--      one.
--
--  ⚠️  FIXED BEFORE THIS EVER RAN — `assessment_attempt_report`'s per-question
--      `correct` flag was gated on `v_marks`, not `v_answers`. Since
--      'immediate' is the default, that meant a candidate saw "correct" /
--      "incorrect" on every one of their own answers the moment they
--      submitted — during the exact open window this migration exists to
--      protect. For a true/false or two-option question, "incorrect" on your
--      own pick names the other option as the key: the paper 34/50 hides the
--      instant the mark shows was still readable one question at a time. Now
--      `correct` is behind the same `v_answers` gate as `correct_answers`
--      itself. A candidate still sees their score immediately; they do not
--      see which of their own answers were right until the answer key does.
-- ═══════════════════════════════════════════════════════════════════════

alter table public.assessment_templates
  add column result_release text not null default 'immediate'
    check (result_release in ('immediate','on_release'));

comment on column public.assessment_templates.result_release is
  'immediate: the candidate sees their mark on submit. on_release: the mark is withheld until the creator releases it for that run - what an exam with a long window needs, so the first finisher cannot brief the rest.';

alter table public.assessment_runs
  add column results_released_at timestamptz,
  add column results_released_by uuid references public.profiles(id) on delete set null;

comment on column public.assessment_runs.results_released_at is
  'When the creator released marks for this run. Also the gate for revealing answer keys, alongside the run having closed.';

/**
 * Release marks for one run. Irreversible on purpose: a mark somebody has
 * already read cannot be unpublished, so pretending otherwise with an
 * un-release would be theatre.
 */
create or replace function public.release_assessment_results(p_run_id uuid)
returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_run public.assessment_runs%rowtype;
  v_template public.assessment_templates%rowtype;
  v_graded integer;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  select * into v_run from public.assessment_runs where id = p_run_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  select * into v_template from public.assessment_templates where id = v_run.template_id;
  if not public.is_assessment_creator(v_template, v_uid) then raise exception 'FORBIDDEN'; end if;
  if v_run.results_released_at is not null then raise exception 'ALREADY_RELEASED'; end if;

  update public.assessment_runs
     set results_released_at = now(), results_released_by = v_uid, updated_at = now()
   where id = p_run_id;

  select count(*) into v_graded from public.assessment_attempts
   where run_id = p_run_id and status = 'graded';

  insert into public.audit_log(actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (v_uid, 'mentor', 'assessment.results_released', 'assessment_run', p_run_id::text,
          jsonb_build_object('graded_attempts', v_graded));

  return json_build_object('released_at', now(), 'graded_attempts', v_graded);
end;
$$;

/**
 * May this candidate see their MARK yet?
 *
 * Split out so the result projection and the report projection cannot drift
 * into disagreeing about it — one answer, two readers.
 */
create or replace function public.assessment_marks_visible(p_run_id uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when t.result_release = 'immediate' then true
    else r.results_released_at is not null
  end
  from public.assessment_runs r
  join public.assessment_templates t on t.id = r.template_id
  where r.id = p_run_id;
$$;

/**
 * May the ANSWER KEY be shown?
 *
 * Stricter than the mark, deliberately: a key visible while the window is
 * still open is the paper leaked to everyone who has not sat it. So either the
 * run has closed, or the creator has taken the explicit step of releasing.
 */
create or replace function public.assessment_answers_visible(p_run_id uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select r.results_released_at is not null
      or r.closes_at <= now()
      or r.status = 'closed'
  from public.assessment_runs r
  where r.id = p_run_id;
$$;

/**
 * The candidate's own detailed report: question by question, what they
 * answered, what it was worth, and — once the key may be shown — what the
 * right answer was and why.
 *
 * A mock test's product IS this page. "34/50" is a mark; this is the reason
 * somebody comes back.
 */
create or replace function public.assessment_attempt_report(p_attempt_id uuid)
returns json
language plpgsql stable security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_attempt public.assessment_attempts%rowtype;
  v_run public.assessment_runs%rowtype;
  v_template public.assessment_templates%rowtype;
  v_is_creator boolean;
  v_marks boolean;
  v_answers boolean;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  select * into v_attempt from public.assessment_attempts where id = p_attempt_id;
  if not found then raise exception 'NOT_FOUND'; end if;
  select * into v_run from public.assessment_runs where id = v_attempt.run_id;
  select * into v_template from public.assessment_templates where id = v_run.template_id;

  v_is_creator := public.is_assessment_creator(v_template, v_uid);
  -- The candidate, or the creator reading one candidate's paper. Nobody else.
  if v_attempt.learner_id <> v_uid and not v_is_creator then raise exception 'FORBIDDEN'; end if;
  if v_attempt.status <> 'graded' then raise exception 'CONFLICT'; end if;

  -- A creator is never held to their own release schedule for their own exam.
  v_marks := v_is_creator or public.assessment_marks_visible(v_run.id);
  v_answers := v_is_creator or public.assessment_answers_visible(v_run.id);

  if not v_marks then
    return json_build_object(
      'attempt_id', v_attempt.id, 'status', 'withheld',
      'title', v_template.title,
      'submitted_at', v_attempt.submitted_at,
      'released', false, 'answers_visible', false
    );
  end if;

  return json_build_object(
    'attempt_id', v_attempt.id, 'status', 'graded',
    'title', v_template.title,
    'submitted_at', v_attempt.submitted_at,
    'score_points', v_attempt.score_points, 'max_points', v_attempt.max_points,
    'score_bps', v_attempt.score_bps, 'passed', v_attempt.passed,
    'pass_bps', v_template.pass_bps,
    'released', v_marks, 'answers_visible', v_answers,
    'questions', (
      select coalesce(json_agg(json_build_object(
        'id', q.id,
        'prompt', q.prompt,
        'points', q.points,
        'given', coalesce(v_attempt.answers -> q.id::text, '[]'::jsonb),
        'answered', (v_attempt.answers -> q.id::text) is not null
                    and jsonb_array_length(coalesce(v_attempt.answers -> q.id::text, '[]'::jsonb)) > 0,
        -- ⚠️  BEHIND THE STRICTER GATE, NOT THE MARK GATE. Whether one
        -- question was right or wrong is exactly "which options were
        -- correct" for a true/false or two-option question — a candidate
        -- who sees "incorrect" on their own answer has just been told the
        -- other option is the key. `result_release` may be 'immediate'
        -- (the default) while the run window is still open, so gating this
        -- on `v_marks` would hand out the answer key, one candidate at a
        -- time, during the exact window this migration exists to protect.
        'correct', case when v_answers then (
          select coalesce(array_agg(value order by value), '{}'::text[])
            from jsonb_array_elements_text(coalesce(v_attempt.answers -> q.id::text, '[]'::jsonb))
        ) = (
          select coalesce(array_agg(value order by value), '{}'::text[])
            from jsonb_array_elements_text(k.correct_answers)
        ) else null end,
        -- The KEY and the explanation are behind the same stricter gate.
        'correct_answers', case when v_answers then k.correct_answers else null end,
        'explanation', case when v_answers then q.explanation else null end,
        'options', case when v_answers then q.options else null end
      ) order by array_position(v_attempt.question_ids, q.id)), '[]'::json)
      from public.assessment_questions q
      join public.assessment_answer_keys k on k.question_id = q.id
      where q.id = any(v_attempt.question_ids)
    )
  );
end;
$$;

/**
 * The creator's report for one run: how it went, and which of their own
 * questions did not work.
 *
 * Item analysis is the part a creator actually learns from — a question 8% of
 * candidates got right is usually a badly worded question, not a hard one.
 */
create or replace function public.assessment_run_report(p_run_id uuid)
returns json
language plpgsql stable security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_run public.assessment_runs%rowtype;
  v_template public.assessment_templates%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  select * into v_run from public.assessment_runs where id = p_run_id;
  if not found then raise exception 'NOT_FOUND'; end if;
  select * into v_template from public.assessment_templates where id = v_run.template_id;
  if not public.is_assessment_creator(v_template, v_uid) then raise exception 'FORBIDDEN'; end if;

  return json_build_object(
    'run_id', v_run.id, 'title', v_template.title,
    'opens_at', v_run.opens_at, 'closes_at', v_run.closes_at, 'status', v_run.status,
    'result_release', v_template.result_release,
    'results_released_at', v_run.results_released_at,
    'pass_bps', v_template.pass_bps,
    'assigned', (select count(*) from public.assessment_assignments a where a.run_id = v_run.id),
    'started', (select count(*) from public.assessment_attempts a where a.run_id = v_run.id),
    'graded', (select count(*) from public.assessment_attempts a where a.run_id = v_run.id and a.status = 'graded'),
    'in_progress', (select count(*) from public.assessment_attempts a where a.run_id = v_run.id and a.status = 'in_progress'),
    'passed', (select count(*) from public.assessment_attempts a where a.run_id = v_run.id and a.passed),
    'average_bps', (select coalesce(round(avg(a.score_bps))::integer, 0) from public.assessment_attempts a
                     where a.run_id = v_run.id and a.status = 'graded'),
    'candidates', (
      select coalesce(json_agg(json_build_object(
        'attempt_id', a.id,
        'learner_id', a.learner_id,
        -- Only the display name: a report is not a route to somebody's email.
        'name', p.full_name,
        'status', a.status,
        'score_points', a.score_points, 'max_points', a.max_points,
        'score_bps', a.score_bps, 'passed', a.passed,
        'submitted_at', a.submitted_at,
        -- Advisory only (120), and labelled as such wherever it is rendered.
        'signals', (
          select coalesce(json_object_agg(s.kind, s.occurrences), '{}'::json)
            from public.assessment_attempt_signals s where s.attempt_id = a.id
        )
      ) order by a.score_bps desc nulls last, p.full_name), '[]'::json)
      from public.assessment_attempts a
      join public.profiles p on p.id = a.learner_id
      where a.run_id = v_run.id
    ),
    'items', (
      select coalesce(json_agg(item order by item->>'sequence_no'), '[]'::json)
      from (
        select json_build_object(
          'id', q.id, 'sequence_no', q.sequence_no, 'prompt', q.prompt,
          -- Served, not assigned: with a per-candidate draw (120) a question is
          -- only on some papers, so "% correct" must divide by who actually saw it.
          'served', count(a.id),
          'correct', count(a.id) filter (where (
            select coalesce(array_agg(value order by value), '{}'::text[])
              from jsonb_array_elements_text(coalesce(a.answers -> q.id::text, '[]'::jsonb))
          ) = (
            select coalesce(array_agg(value order by value), '{}'::text[])
              from jsonb_array_elements_text(k.correct_answers)
          )),
          'correct_bps', case when count(a.id) = 0 then null else round(
            count(a.id) filter (where (
              select coalesce(array_agg(value order by value), '{}'::text[])
                from jsonb_array_elements_text(coalesce(a.answers -> q.id::text, '[]'::jsonb))
            ) = (
              select coalesce(array_agg(value order by value), '{}'::text[])
                from jsonb_array_elements_text(k.correct_answers)
            ))::numeric * 10000 / count(a.id)
          )::integer end
        ) as item
        from public.assessment_questions q
        join public.assessment_answer_keys k on k.question_id = q.id
        left join public.assessment_attempts a
          on a.run_id = v_run.id and a.status = 'graded' and q.id = any(a.question_ids)
        where q.id = any(v_run.question_order)
        group by q.id, q.sequence_no, q.prompt, k.correct_answers
      ) items
    )
  );
end;
$$;

-- ── The mark is withheld in the RESULT projection too ─────────────────
--  081's projection is what the attempt page reads. Without this, a template
--  set to 'on_release' would hide the mark in the report and hand it over
--  here — the leak would be in the older, less obvious path.
create or replace function public.assessment_attempt_result_for_current_user(p_attempt_id uuid)
returns json language plpgsql stable security definer set search_path=public as $$
declare v_uid uuid:=auth.uid(); v_attempt public.assessment_attempts%rowtype;
  v_run public.assessment_runs%rowtype; v_template public.assessment_templates%rowtype;
  v_attendance boolean;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  select * into v_attempt from public.assessment_attempts
   where id=p_attempt_id and learner_id=v_uid and status='graded';
  if not found then raise exception 'NOT_FOUND'; end if;
  select * into v_run from public.assessment_runs where id=v_attempt.run_id;
  select * into v_template from public.assessment_templates where id=v_run.template_id;

  if not public.assessment_marks_visible(v_run.id) then
    return json_build_object(
      'attempt_id',v_attempt.id,'status','withheld',
      'submitted_at',v_attempt.submitted_at,
      'released',false,
      'public_results_allowed',false,
      'attendance_share_allowed',false
    );
  end if;

  if v_template.session_id is not null then
    select exists(
      select 1 from public.session_participants sp
       where sp.session_id=v_template.session_id and sp.user_id=v_uid and sp.attended
    ) into v_attendance;
  else
    v_attendance := null;
  end if;

  return json_build_object(
    'attempt_id',v_attempt.id,'status','graded',
    'score_points',v_attempt.score_points,'max_points',v_attempt.max_points,
    'score_bps',v_attempt.score_bps,'passed',v_attempt.passed,
    'pass_bps',v_template.pass_bps,
    'submitted_at',v_attempt.submitted_at,'released',true,
    'answers_visible',public.assessment_answers_visible(v_run.id),
    'public_enabled',v_attempt.public_enabled,'public_code',v_attempt.public_code,
    'share_attendance',v_attempt.share_attendance,'disclosure_text',v_attempt.disclosure_text,
    'public_results_allowed',v_template.public_results_allowed,
    'attendance_share_allowed',v_template.attendance_share_allowed and v_template.session_id is not null,
    'attendance_confirmed',v_attendance
  );
end;
$$;

revoke all on function public.release_assessment_results(uuid) from public,anon;
grant execute on function public.release_assessment_results(uuid) to authenticated;
revoke all on function public.assessment_attempt_report(uuid) from public,anon;
grant execute on function public.assessment_attempt_report(uuid) to authenticated;
revoke all on function public.assessment_run_report(uuid) from public,anon;
grant execute on function public.assessment_run_report(uuid) to authenticated;
