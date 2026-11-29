-- ═══════════════════════════════════════════════════════════════════════
--  123 — LET A CREATOR ACTUALLY CHOOSE WHEN MARKS APPEAR
--
--  122 added `assessment_templates.result_release` and the whole
--  hold-until-released path that depends on it — and nothing can set it.
--  `create_assessment_template` (078) predates the column and does not take
--  it, there is no update function, and RLS keeps the table out of reach of a
--  direct write. So the column sits at its default forever and the feature is
--  unreachable: exactly the shape of gap 119 found in 029's chapter pricing
--  and 121 found in assessment scoping. A capability nobody can switch on is
--  not a capability.
--
--  ⚠️  SWITCHING TO 'immediate' IS REFUSED ONCE A RUN HAS GRADED ATTEMPTS
--      THAT ARE STILL HELD. It would reveal every held mark at once, with no
--      audit row, no timestamp and no `results_released_at` — an unaudited
--      release through the back door. `release_assessment_results` exists for
--      that and records who did it and when, so this refuses and says so.
--      Before anybody has submitted, switching either way is free.
-- ═══════════════════════════════════════════════════════════════════════

create or replace function public.set_assessment_result_release(
  p_template_id uuid, p_mode text
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_template public.assessment_templates%rowtype;
  v_held integer;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if p_mode not in ('immediate','on_release') then raise exception 'VALIDATION_FAILED'; end if;

  select * into v_template from public.assessment_templates where id = p_template_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if not public.is_assessment_creator(v_template, v_uid) then raise exception 'FORBIDDEN'; end if;

  if p_mode = 'immediate' and v_template.result_release = 'on_release' then
    select count(*) into v_held
      from public.assessment_attempts a
      join public.assessment_runs r on r.id = a.run_id
     where r.template_id = p_template_id
       and a.status = 'graded'
       and r.results_released_at is null;

    if v_held > 0 then
      raise exception 'CONFLICT: % marks are being held - release them per run so it is recorded, rather than switching the setting', v_held;
    end if;
  end if;

  update public.assessment_templates
     set result_release = p_mode, updated_at = now()
   where id = p_template_id;

  insert into public.audit_log(actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (v_uid, 'mentor', 'assessment.result_release_changed', 'assessment_template', p_template_id::text,
          jsonb_build_object('from', v_template.result_release, 'to', p_mode));

  return json_build_object('result_release', p_mode);
end;
$$;

/**
 * The creator projection (080) predates the column too, so the builder had no
 * way to know which mode it is in. Replaced wholesale rather than patched:
 * one projection, one definition.
 */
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
    -- 123: which it is, so the builder can show and change it.
    'result_release',v_template.result_release,
    'questions',(select coalesce(json_agg(json_build_object(
      'id',q.id,'sequence_no',q.sequence_no,'kind',q.kind,'prompt',q.prompt,'options',q.options,
      'correct_answers',k.correct_answers,'points',q.points,'explanation',q.explanation,'active',q.active
    ) order by q.sequence_no),'[]'::json)
    from public.assessment_questions q join public.assessment_answer_keys k on k.question_id=q.id
    where q.template_id=v_template.id),
    'runs',(select coalesce(json_agg(json_build_object(
      'id',r.id,'source',r.source,'opens_at',r.opens_at,'closes_at',r.closes_at,'status',r.status,
      'assigned_count',(select count(*) from public.assessment_assignments a where a.run_id=r.id),
      'submitted_count',(select count(*) from public.assessment_attempts a where a.run_id=r.id and a.status='graded'),
      -- 123: so the run list can show which windows still hold their marks.
      'results_released_at',r.results_released_at
    ) order by r.opens_at desc),'[]'::json)
    from public.assessment_runs r where r.template_id=v_template.id)
  );
end;
$$;

revoke all on function public.set_assessment_result_release(uuid,text) from public,anon;
grant execute on function public.set_assessment_result_release(uuid,text) to authenticated;
