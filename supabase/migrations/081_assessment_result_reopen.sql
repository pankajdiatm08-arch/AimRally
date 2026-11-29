-- 081 - LET A LEARNER REOPEN A GRADED ATTEMPT WITHOUT RESUBMITTING
--
-- The assessment payload intentionally contains no answer key. Once an
-- attempt was graded, however, the page still needed the learner-owned score
-- and current publication state so that it could render the result and let
-- the learner publish, update, or withdraw the public proof after a reload.

create or replace function public.assessment_attempt_result_for_current_user(p_attempt_id uuid)
returns json
language plpgsql
stable
security definer
set search_path=public
as $$
declare
  v_uid uuid:=auth.uid();
  v_attempt public.assessment_attempts%rowtype;
  v_template public.assessment_templates%rowtype;
  v_attended boolean:=null;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select * into v_attempt
  from public.assessment_attempts
  where id=p_attempt_id and learner_id=v_uid and status='graded';
  if not found then raise exception 'NOT_FOUND'; end if;

  select t.* into v_template
  from public.assessment_runs r
  join public.assessment_templates t on t.id=r.template_id
  where r.id=v_attempt.run_id;
  if not found then raise exception 'NOT_FOUND'; end if;

  if v_template.session_id is not null then
    select exists(
      select 1 from public.session_participants sp
      where sp.session_id=v_template.session_id
        and sp.user_id=v_uid
        and sp.attended
    ) into v_attended;
  end if;

  return json_build_object(
    'attempt_id',v_attempt.id,
    'score_points',v_attempt.score_points,
    'max_points',v_attempt.max_points,
    'score_bps',v_attempt.score_bps,
    'passed',v_attempt.passed,
    'submitted_at',v_attempt.submitted_at,
    'public_enabled',v_attempt.public_enabled,
    'public_code',v_attempt.public_code,
    'share_attendance',v_attempt.share_attendance,
    'disclosure_text',v_attempt.disclosure_text,
    'public_results_allowed',v_template.public_results_allowed,
    'attendance_share_allowed',v_template.attendance_share_allowed and v_template.session_id is not null,
    'attendance_confirmed',v_attended
  );
end;
$$;


-- Keep the attempt payload private but include the creator-configured sharing
-- capabilities. This lets the UI avoid offering a control the database will
-- later refuse, while answer keys remain in assessment_answer_keys only.
create or replace function public.assessment_attempt_payload(p_attempt_id uuid)
returns json
language plpgsql
stable
security definer
set search_path=public
as $$
declare
  v_uid uuid:=auth.uid();
  v_attempt public.assessment_attempts%rowtype;
  v_run public.assessment_runs%rowtype;
  v_template public.assessment_templates%rowtype;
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
    'public_results_allowed',v_template.public_results_allowed,
    'attendance_share_allowed',v_template.attendance_share_allowed and v_template.session_id is not null,
    'questions',(select coalesce(json_agg(json_build_object(
      'id',q.id,'kind',q.kind,'prompt',q.prompt,'options',case when v_template.randomize_options then
        (select jsonb_agg(value order by md5(value#>>'{}'||v_attempt.id::text)) from jsonb_array_elements(q.options)) else q.options end,
      'points',q.points
    ) order by array_position(v_run.question_order,q.id)),'[]'::json)
    from public.assessment_questions q where q.id=any(v_run.question_order) and q.active)
  );
end;
$$;

revoke all on function public.assessment_attempt_result_for_current_user(uuid) from public;
grant execute on function public.assessment_attempt_result_for_current_user(uuid) to authenticated;
