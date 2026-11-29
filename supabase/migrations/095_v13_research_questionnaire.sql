-- 095 - Research questionnaire authoring and immutable review boundary.
alter table public.research_screening_questions
  add column if not exists question_stage text not null default 'screening'
    check(question_stage in ('screening','survey'));

create or replace function public.add_research_question(
 p_study_id uuid,p_prompt text,p_stage text default 'screening',p_response_type text default 'text',p_options jsonb default '[]'::jsonb,p_required boolean default true,p_sort_order int default 0
) returns uuid language plpgsql security definer set search_path=public as $$
declare v_id uuid;begin
 if auth.uid() is null then raise exception 'UNAUTHENTICATED'; end if;
 if p_stage not in ('screening','survey') or p_response_type not in ('text','single_choice','multi_choice','yes_no','number') then raise exception 'VALIDATION_FAILED'; end if;
 if not exists(select 1 from public.research_studies where id=p_study_id and researcher_id=auth.uid() and status='draft') then raise exception 'FORBIDDEN'; end if;
 if length(trim(coalesce(p_prompt,''))) not between 3 and 500 then raise exception 'VALIDATION_FAILED'; end if;
 if p_response_type in ('single_choice','multi_choice') and (jsonb_typeof(p_options)<>'array' or jsonb_array_length(p_options)<2 or jsonb_array_length(p_options)>20) then raise exception 'VALIDATION_FAILED'; end if;
 insert into public.research_screening_questions(study_id,prompt,response_type,options_json,required,sort_order,question_stage)
 values(p_study_id,trim(p_prompt),p_response_type,coalesce(p_options,'[]'::jsonb),coalesce(p_required,true),p_sort_order,p_stage) returning id into v_id;return v_id;end;$$;

create or replace function public.submit_research_study(p_study_id uuid) returns void
language plpgsql security definer set search_path=public as $$ begin
 if not exists(select 1 from public.research_studies where id=p_study_id and researcher_id=auth.uid() and status='draft') then raise exception 'FORBIDDEN'; end if;
 if not exists(select 1 from public.research_screening_questions where study_id=p_study_id) then raise exception 'VALIDATION_FAILED'; end if;
 update public.research_studies set status='pending_review',updated_at=now() where id=p_study_id;
 insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata) values(auth.uid(),coalesce((select active_role from public.profiles where id=auth.uid()),'learner'),'research.study_submitted','research_study',p_study_id::text,'{}'::jsonb);
end;$$;

create or replace function public.research_questions_for_study(p_study_id uuid)
returns table(id uuid,prompt text,question_stage text,response_type text,options_json jsonb,required boolean,sort_order int)
language sql stable security definer set search_path=public as $$
 select q.id,q.prompt,q.question_stage,q.response_type,q.options_json,q.required,q.sort_order
 from public.research_screening_questions q join public.research_studies s on s.id=q.study_id
 where q.study_id=p_study_id and (s.status in ('approved','recruiting') or s.researcher_id=auth.uid() or public.has_scope('verification'))
 order by q.question_stage,q.sort_order,q.id;
$$;

create or replace function public.join_research_study(p_study_id uuid,p_answers jsonb,p_consent boolean,p_recording_consent boolean default false)
returns text language plpgsql security definer set search_path=public as $$
declare v_code text;v_policy text;v_missing int;begin
 if auth.uid() is null then raise exception 'UNAUTHENTICATED'; end if;if not p_consent then raise exception 'CONSENT_REQUIRED'; end if;
 if not exists(select 1 from public.feature_flags_for_current_user('learner') where key='enableResearchStudies' and enabled) then raise exception 'FEATURE_DISABLED'; end if;
 select recording_policy into v_policy from public.research_studies where id=p_study_id and status='recruiting';if not found then raise exception 'NOT_FOUND';end if;
 if exists(select 1 from public.research_studies where id=p_study_id and researcher_id=auth.uid()) then raise exception 'CONFLICT';end if;
 if v_policy='required' and not p_recording_consent then raise exception 'RECORDING_CONSENT_REQUIRED';end if;
 select count(*) into v_missing from public.research_screening_questions q where q.study_id=p_study_id and q.required and not coalesce(p_answers,'{}'::jsonb) ? q.id::text;
 if v_missing>0 then raise exception 'VALIDATION_FAILED';end if;
 v_code:='P-'||upper(substr(encode(digest(p_study_id::text||':'||auth.uid()::text,'sha256'),'hex'),1,10));
 insert into public.research_participation(study_id,user_id,participant_code,consented_at,recording_consented_at,screening_answers,status)
 values(p_study_id,auth.uid(),v_code,now(),case when p_recording_consent then now() end,coalesce(p_answers,'{}'::jsonb),'screening')
 on conflict(study_id,user_id) do update set screening_answers=excluded.screening_answers,consented_at=excluded.consented_at,recording_consented_at=excluded.recording_consented_at,status=case when research_participation.status='withdrawn' then 'screening' else research_participation.status end,updated_at=now();return v_code;end;$$;
