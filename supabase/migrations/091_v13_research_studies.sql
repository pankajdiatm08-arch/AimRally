-- 091 - Research study vertical: consent-first participant recruitment and interviews.
create table public.research_studies (
 id uuid primary key default gen_random_uuid(),
 researcher_id uuid not null references public.profiles(id),
 title text not null check(length(trim(title)) between 5 and 180),
 institution_name text not null check(length(trim(institution_name)) between 2 and 160),
 purpose text not null check(length(trim(purpose)) between 20 and 3000),
 study_mode text not null check(study_mode in ('survey','interview','focus_group','mixed')),
 eligibility_text text not null check(length(trim(eligibility_text)) between 5 and 1500),
 participant_information text not null check(length(trim(participant_information)) between 20 and 5000),
 ethics_reference text,
 language text not null default 'en',
 target_participants int not null check(target_participants between 1 and 5000),
 duration_minutes int not null check(duration_minutes between 5 and 360),
 compensation_paise int not null default 0 check(compensation_paise>=0),
 recording_policy text not null default 'none' check(recording_policy in ('none','optional','required')),
 retention_days int not null default 90 check(retention_days between 1 and 730),
 status text not null default 'draft' check(status in ('draft','pending_review','approved','recruiting','paused','closed','rejected')),
 created_at timestamptz not null default now(),updated_at timestamptz not null default now()
);
create table public.research_screening_questions(
 id uuid primary key default gen_random_uuid(),study_id uuid not null references public.research_studies(id) on delete cascade,
 prompt text not null check(length(trim(prompt)) between 3 and 500),response_type text not null check(response_type in ('text','single_choice','multi_choice','yes_no','number')),
 options_json jsonb not null default '[]'::jsonb,required boolean not null default true,sort_order int not null default 0
);
create table public.research_participation(
 study_id uuid not null references public.research_studies(id) on delete cascade,user_id uuid not null references public.profiles(id) on delete cascade,
 participant_code text not null,consented_at timestamptz not null,recording_consented_at timestamptz,
 screening_answers jsonb not null default '{}'::jsonb,status text not null default 'screening' check(status in ('screening','eligible','ineligible','invited','scheduled','completed','withdrawn')),
 created_at timestamptz not null default now(),updated_at timestamptz not null default now(),primary key(study_id,user_id),unique(study_id,participant_code)
);
create index idx_research_status on public.research_studies(status,created_at desc);
create trigger trg_touch_research_studies before update on public.research_studies for each row execute function public.touch_updated_at();
create trigger trg_touch_research_participation before update on public.research_participation for each row execute function public.touch_updated_at();
alter table public.research_studies enable row level security; alter table public.research_screening_questions enable row level security; alter table public.research_participation enable row level security;
create policy research_public_approved on public.research_studies for select using(status in ('approved','recruiting') or researcher_id=auth.uid() or public.has_scope('verification'));
create policy research_questions_visible on public.research_screening_questions for select using(exists(select 1 from public.research_studies s where s.id=study_id and (s.status in ('approved','recruiting') or s.researcher_id=auth.uid())));
create policy research_participant_self on public.research_participation for select using(user_id=auth.uid() or exists(select 1 from public.research_studies s where s.id=study_id and s.researcher_id=auth.uid()) or public.has_scope('verification'));
create policy research_no_direct_write on public.research_studies for insert with check(false); create policy research_participation_no_direct_write on public.research_participation for insert with check(false);

create or replace function public.create_research_study(p_title text,p_institution text,p_purpose text,p_mode text,p_eligibility text,p_information text,p_target int,p_duration int,p_compensation_paise int default 0,p_recording_policy text default 'none',p_retention_days int default 90,p_ethics_reference text default null)
returns uuid language plpgsql security definer set search_path=public as $$ declare v_id uuid; begin
 if auth.uid() is null then raise exception 'UNAUTHENTICATED'; end if;
 if not exists(select 1 from public.feature_flags_for_current_user() where key='enableResearchStudies' and enabled) then raise exception 'FEATURE_DISABLED'; end if;
 if p_mode not in ('survey','interview','focus_group','mixed') or p_recording_policy not in ('none','optional','required') then raise exception 'VALIDATION_FAILED'; end if;
 if public.offline_text_flagged(p_purpose) then raise exception 'OFFPLATFORM_CONTACT_NOT_ALLOWED'; end if;
 insert into public.research_studies(researcher_id,title,institution_name,purpose,study_mode,eligibility_text,participant_information,target_participants,duration_minutes,compensation_paise,recording_policy,retention_days,ethics_reference,status)
 values(auth.uid(),trim(p_title),trim(p_institution),trim(p_purpose),p_mode,trim(p_eligibility),trim(p_information),p_target,p_duration,p_compensation_paise,p_recording_policy,p_retention_days,nullif(trim(coalesce(p_ethics_reference,'')),''),'draft') returning id into v_id;
 insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata) values(auth.uid(),coalesce((select active_role from public.profiles where id=auth.uid()),'learner'),'research.study_created','research_study',v_id::text,jsonb_build_object('institution',p_institution,'mode',p_mode));
 return v_id; end; $$;

create or replace function public.join_research_study(p_study_id uuid,p_answers jsonb,p_consent boolean,p_recording_consent boolean default false)
returns text language plpgsql security definer set search_path=public as $$ declare v_code text; v_policy text; begin
 if auth.uid() is null then raise exception 'UNAUTHENTICATED'; end if; if not p_consent then raise exception 'CONSENT_REQUIRED'; end if;
 if not exists(select 1 from public.feature_flags_for_current_user('learner') where key='enableResearchStudies' and enabled) then raise exception 'FEATURE_DISABLED'; end if;
 select recording_policy into v_policy from public.research_studies where id=p_study_id and status='recruiting'; if not found then raise exception 'NOT_FOUND'; end if;
 if exists(select 1 from public.research_studies where id=p_study_id and researcher_id=auth.uid()) then raise exception 'CONFLICT'; end if;
 if v_policy='required' and not p_recording_consent then raise exception 'RECORDING_CONSENT_REQUIRED'; end if;
 v_code:='P-'||upper(substr(encode(digest(p_study_id::text||':'||auth.uid()::text,'sha256'),'hex'),1,10));
 insert into public.research_participation(study_id,user_id,participant_code,consented_at,recording_consented_at,screening_answers,status)
 values(p_study_id,auth.uid(),v_code,now(),case when p_recording_consent then now() end,coalesce(p_answers,'{}'::jsonb),'screening')
 on conflict(study_id,user_id) do update set screening_answers=excluded.screening_answers,consented_at=excluded.consented_at,recording_consented_at=excluded.recording_consented_at,status=case when research_participation.status='withdrawn' then 'screening' else research_participation.status end,updated_at=now(); return v_code; end; $$;

insert into public.feature_flags(key,enabled,description,label,category,risk_level,lifecycle,learner_enabled,mentor_enabled,anonymous_enabled,is_guardrail,is_connected)
values
 ('enableResearchStudies',false,'Consent-first research studies with screening, pseudonymous participation and controlled recruitment.','Research studies','experimental','high','beta',false,false,false,true,true),
 ('enableResearchInterviewRecording',false,'Allow research interview/focus-group recording only after explicit participant recording consent.','Research interview recording','experimental','high','beta',false,false,false,true,true),
 ('enableResearchDataExport',false,'Allow audited researcher export of approved study responses.','Research data export','experimental','high','beta',false,false,false,true,true)
on conflict(key) do update set description=excluded.description,label=excluded.label,category=excluded.category,risk_level=excluded.risk_level,lifecycle=excluded.lifecycle,is_connected=excluded.is_connected;
