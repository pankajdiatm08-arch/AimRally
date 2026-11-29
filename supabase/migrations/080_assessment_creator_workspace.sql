-- ═══════════════════════════════════════════════════════════════════════
-- 080 — ASSESSMENT CREATOR WORKSPACE PROJECTION
--
-- A narrow, creator-only projection for the assessment builder. Answer
-- keys are returned only to the verified creator through this security-
-- definer function; learners never read assessment_answer_keys directly.
-- ═══════════════════════════════════════════════════════════════════════

create or replace function public.assessment_template_for_creator(p_template_id uuid)
returns json language plpgsql stable security definer set search_path=public as $$
declare v_uid uuid:=auth.uid(); v_template public.assessment_templates%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  select * into v_template from public.assessment_templates where id=p_template_id and creator_id=v_uid;
  if not found then raise exception 'NOT_FOUND'; end if;
  return json_build_object(
    'id',v_template.id,'title',v_template.title,'description',v_template.description,
    'session_id',v_template.session_id,'cohort_id',v_template.cohort_id,'vertical_key',v_template.vertical_key,
    'language',v_template.language,'cadence',v_template.cadence,'next_run_at',v_template.next_run_at,
    'cadence_timezone',v_template.cadence_timezone,'window_minutes',v_template.window_minutes,
    'duration_minutes',v_template.duration_minutes,'question_limit',v_template.question_limit,
    'randomize_questions',v_template.randomize_questions,'randomize_options',v_template.randomize_options,
    'unannounced',v_template.unannounced,'pass_bps',v_template.pass_bps,'max_attempts',v_template.max_attempts,
    'status',v_template.status,'public_results_allowed',v_template.public_results_allowed,
    'attendance_share_allowed',v_template.attendance_share_allowed,
    'questions',(select coalesce(json_agg(json_build_object(
      'id',q.id,'sequence_no',q.sequence_no,'kind',q.kind,'prompt',q.prompt,'options',q.options,
      'correct_answers',k.correct_answers,'points',q.points,'explanation',q.explanation,'active',q.active
    ) order by q.sequence_no),'[]'::json)
    from public.assessment_questions q join public.assessment_answer_keys k on k.question_id=q.id
    where q.template_id=v_template.id),
    'runs',(select coalesce(json_agg(json_build_object(
      'id',r.id,'source',r.source,'opens_at',r.opens_at,'closes_at',r.closes_at,'status',r.status,
      'assigned_count',(select count(*) from public.assessment_assignments a where a.run_id=r.id),
      'submitted_count',(select count(*) from public.assessment_attempts a where a.run_id=r.id and a.status='graded')
    ) order by r.opens_at desc),'[]'::json)
    from public.assessment_runs r where r.template_id=v_template.id)
  );
end;
$$;

revoke all on function public.assessment_template_for_creator(uuid) from public;
grant execute on function public.assessment_template_for_creator(uuid) to authenticated;
