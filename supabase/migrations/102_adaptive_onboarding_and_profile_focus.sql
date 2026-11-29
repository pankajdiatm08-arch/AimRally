-- 102 — Adaptive learner onboarding + editable structured learning focus.
--
-- The required core is deliberately small: current learning field, current
-- level and target goal. Institution is optional by default because a working
-- professional, gig worker or vocational learner may not have one. Additional
-- questions are data, not hard-coded React branches, and an admin can make a
-- question required for a specific goal/category without a deploy.

alter table public.learner_profiles
  add column if not exists primary_vertical_key text references public.verticals(key),
  add column if not exists current_level smallint check(current_level is null or current_level between 1 and 5),
  add column if not exists current_goal_code text check(current_goal_code is null or current_goal_code in ('exam','job','promotion','skill','career_switch','certification','project','other')),
  add column if not exists institution_name text check(institution_name is null or length(trim(institution_name)) between 2 and 160),
  add column if not exists area_of_study text check(area_of_study is null or length(trim(area_of_study)) between 2 and 160),
  add column if not exists onboarding_completed_at timestamptz;

create table public.onboarding_settings (
  id int primary key default 1 check(id=1),
  require_institution boolean not null default false,
  require_area_of_study boolean not null default false,
  require_goal boolean not null default true,
  max_dynamic_questions smallint not null default 3 check(max_dynamic_questions between 0 and 8),
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now()
);
insert into public.onboarding_settings(id) values(1) on conflict(id) do nothing;

create table public.onboarding_questions (
  id uuid primary key default gen_random_uuid(),
  key text not null unique check(key ~ '^[a-z][a-z0-9_]{2,39}$'),
  label text not null check(length(trim(label)) between 3 and 180),
  help_text text check(help_text is null or length(help_text)<=500),
  answer_type text not null check(answer_type in ('text','single_select','multi_select','boolean')),
  required boolean not null default false,
  applies_vertical_key text references public.verticals(key),
  applies_category text check(applies_category is null or applies_category in ('exam','tech','wellness','research','vocational')),
  applies_goal_code text check(applies_goal_code is null or applies_goal_code in ('exam','job','promotion','skill','career_switch','certification','project','other')),
  options_json jsonb not null default '[]'::jsonb check(jsonb_typeof(options_json)='array'),
  active boolean not null default true,
  sort_order int not null default 100,
  created_by uuid references public.profiles(id),
  updated_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index idx_onboarding_questions_match on public.onboarding_questions(active,applies_goal_code,applies_vertical_key,sort_order);

create table public.learner_onboarding_answers (
  user_id uuid not null references public.profiles(id) on delete cascade,
  question_id uuid not null references public.onboarding_questions(id) on delete cascade,
  answer_json jsonb not null,
  updated_at timestamptz not null default now(),
  primary key(user_id,question_id)
);

alter table public.onboarding_settings enable row level security;
alter table public.onboarding_questions enable row level security;
alter table public.learner_onboarding_answers enable row level security;

create policy onboarding_settings_platform_read on public.onboarding_settings for select using(public.has_scope('platform'));
create policy onboarding_questions_active_read on public.onboarding_questions for select using(active or public.has_scope('platform'));
create policy learner_onboarding_answers_owner_read on public.learner_onboarding_answers for select using(user_id=auth.uid());
create policy onboarding_settings_no_direct_write on public.onboarding_settings for all using(false) with check(false);
create policy onboarding_questions_no_direct_write on public.onboarding_questions for all using(false) with check(false);
create policy learner_onboarding_answers_no_direct_write on public.learner_onboarding_answers for all using(false) with check(false);

create trigger trg_touch_onboarding_questions before update on public.onboarding_questions
for each row execute function public.touch_updated_at();

insert into public.onboarding_questions(key,label,help_text,answer_type,required,applies_goal_code,options_json,sort_order) values
 ('target_exam_name','Which exam or selection process are you targeting?','For example GATE, SSC CGL, CTET, BPSC or a university entrance.','text',true,'exam','[]'::jsonb,10),
 ('exam_time_horizon','When do you expect to attempt it?','An estimate is enough and can be changed later.','single_select',false,'exam','["within_1_month","1_to_3_months","3_to_6_months","6_plus_months","not_decided"]'::jsonb,20),
 ('target_role_name','Which role are you trying to reach?','For example QA Automation Engineer, Java Developer or Solar Technician.','text',true,'job','[]'::jsonb,10),
 ('job_time_horizon','How soon do you want to be interview-ready?','Used only for same-field timing recommendations.','single_select',false,'job','["within_1_month","1_to_3_months","3_to_6_months","6_plus_months","not_decided"]'::jsonb,20),
 ('practice_preference','How do you prefer to practice?','Choose what makes the experience useful, not what is fashionable.','single_select',false,'skill','["hands_on","guided_live","assessment_first","recorded_plus_live","no_preference"]'::jsonb,20),
 ('career_switch_target','What field are you moving into?','The recommendation guardrail still refuses unrelated filler until this target is explicitly saved.','text',true,'career_switch','[]'::jsonb,10)
on conflict(key) do nothing;

insert into public.feature_flags(
  key,enabled,label,description,category,risk_level,lifecycle,
  learner_enabled,mentor_enabled,anonymous_enabled,is_guardrail,is_connected
) values
 ('enableAdaptiveOnboarding',true,'Adaptive learner onboarding','Collect a small structured learner focus and at most a configurable number of goal-aware follow-up questions. Answers can be edited later.','learning','medium','active',null,false,false,true,true),
 ('enableProfileFocusEditing',true,'Editable learning focus','Allow learners to update their primary field, goal, level, institution/area and adaptive answers; recommendation context refreshes immediately.','learning','low','active',null,false,false,false,true)
on conflict(key) do update set label=excluded.label,description=excluded.description,category=excluded.category,risk_level=excluded.risk_level,lifecycle=excluded.lifecycle,is_guardrail=excluded.is_guardrail,is_connected=excluded.is_connected;

create or replace function public.onboarding_form_config(p_vertical_key text default null,p_goal_code text default null)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare v_enabled boolean; v_category text; v_settings public.onboarding_settings%rowtype; v_questions jsonb;
begin
  select coalesce((select f.enabled from public.feature_flags_for_current_user('learner') f where f.key='enableAdaptiveOnboarding'),false) into v_enabled;
  if not v_enabled then return jsonb_build_object('enabled',false,'questions','[]'::jsonb); end if;
  select * into v_settings from public.onboarding_settings where id=1;
  if p_vertical_key is not null then select category into v_category from public.verticals where key=p_vertical_key and enabled; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',q.id,'key',q.key,'label',q.label,'helpText',q.help_text,'answerType',q.answer_type,
    'required',q.required,'options',q.options_json,'sortOrder',q.sort_order
  ) order by q.sort_order,q.key),'[]'::jsonb) into v_questions
  from (
    select * from public.onboarding_questions q
    where q.active
      and (q.applies_vertical_key is null or q.applies_vertical_key=p_vertical_key)
      and (q.applies_category is null or q.applies_category=v_category)
      and (q.applies_goal_code is null or q.applies_goal_code=p_goal_code)
    order by q.sort_order,q.key
    limit coalesce(v_settings.max_dynamic_questions,3)
  ) q;
  return jsonb_build_object(
    'enabled',true,
    'settings',jsonb_build_object('requireInstitution',v_settings.require_institution,'requireAreaOfStudy',v_settings.require_area_of_study,'requireGoal',v_settings.require_goal,'maxDynamicQuestions',v_settings.max_dynamic_questions),
    'questions',v_questions
  );
end; $$;

create or replace function public.my_learner_focus()
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare v_uid uuid:=auth.uid(); v_profile public.learner_profiles%rowtype; v_answers jsonb;
begin
 if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
 select * into v_profile from public.learner_profiles where user_id=v_uid;
 select coalesce(jsonb_object_agg(q.key,a.answer_json),'{}'::jsonb) into v_answers
 from public.learner_onboarding_answers a join public.onboarding_questions q on q.id=a.question_id where a.user_id=v_uid;
 return jsonb_build_object('primaryVerticalKey',v_profile.primary_vertical_key,'currentLevel',v_profile.current_level,'currentGoalCode',v_profile.current_goal_code,'institutionName',v_profile.institution_name,'areaOfStudy',v_profile.area_of_study,'completedAt',v_profile.onboarding_completed_at,'answers',coalesce(v_answers,'{}'::jsonb));
end; $$;

create or replace function public.save_learner_focus(
 p_primary_vertical_key text,p_current_level smallint,p_current_goal_code text,
 p_institution_name text default null,p_area_of_study text default null,p_answers jsonb default '{}'::jsonb
) returns jsonb language plpgsql security definer set search_path=public as $$
declare v_uid uuid:=auth.uid(); v_settings public.onboarding_settings%rowtype; q record; v_value jsonb; v_domain record;
begin
 if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
 if not exists(select 1 from public.role_memberships where user_id=v_uid and role='learner' and status='active') then raise exception 'ROLE_NOT_HELD'; end if;
 if not coalesce((select f.enabled from public.feature_flags_for_current_user('learner') f where f.key='enableAdaptiveOnboarding'),false)
    and not coalesce((select f.enabled from public.feature_flags_for_current_user('learner') f where f.key='enableProfileFocusEditing'),false) then raise exception 'FEATURE_DISABLED'; end if;
 if p_current_level not between 1 and 5 then raise exception 'VALIDATION_FAILED'; end if;
 if p_current_goal_code not in ('exam','job','promotion','skill','career_switch','certification','project','other') then raise exception 'VALIDATION_FAILED'; end if;
 if not exists(select 1 from public.verticals where key=p_primary_vertical_key and enabled) then raise exception 'VERTICAL_DORMANT'; end if;
 if p_answers is null or jsonb_typeof(p_answers)<>'object' then raise exception 'VALIDATION_FAILED'; end if;
 select * into v_settings from public.onboarding_settings where id=1;
 if v_settings.require_institution and coalesce(length(trim(p_institution_name)),0)<2 then raise exception 'INSTITUTION_REQUIRED'; end if;
 if v_settings.require_area_of_study and coalesce(length(trim(p_area_of_study)),0)<2 then raise exception 'AREA_OF_STUDY_REQUIRED'; end if;
 if v_settings.require_goal and p_current_goal_code is null then raise exception 'GOAL_REQUIRED'; end if;

 for q in
   select oq.* from public.onboarding_questions oq
   join public.verticals v on v.key=p_primary_vertical_key
   where oq.active and oq.required
     and (oq.applies_vertical_key is null or oq.applies_vertical_key=p_primary_vertical_key)
     and (oq.applies_category is null or oq.applies_category=v.category)
     and (oq.applies_goal_code is null or oq.applies_goal_code=p_current_goal_code)
   order by oq.sort_order limit coalesce(v_settings.max_dynamic_questions,3)
 loop
   v_value:=p_answers->q.key;
   if v_value is null or v_value='null'::jsonb or (jsonb_typeof(v_value)='string' and length(trim(v_value#>>'{}'))=0)
      or (jsonb_typeof(v_value)='array' and jsonb_array_length(v_value)=0) then raise exception 'ONBOARDING_ANSWER_REQUIRED:%',q.key; end if;
 end loop;

 update public.learner_profiles set
   primary_vertical_key=p_primary_vertical_key,current_level=p_current_level,current_goal_code=p_current_goal_code,
   institution_name=nullif(trim(p_institution_name),''),area_of_study=nullif(trim(p_area_of_study),''),
   onboarding_completed_at=coalesce(onboarding_completed_at,now()),updated_at=now()
 where user_id=v_uid;
 if not found then
   insert into public.learner_profiles(user_id,primary_vertical_key,current_level,current_goal_code,institution_name,area_of_study,onboarding_completed_at)
   values(v_uid,p_primary_vertical_key,p_current_level,p_current_goal_code,nullif(trim(p_institution_name),''),nullif(trim(p_area_of_study),''),now());
 end if;

 for q in select id,key from public.onboarding_questions where active loop
   if p_answers ? q.key then
     insert into public.learner_onboarding_answers(user_id,question_id,answer_json,updated_at)
     values(v_uid,q.id,p_answers->q.key,now())
     on conflict(user_id,question_id) do update set answer_json=excluded.answer_json,updated_at=excluded.updated_at;
   end if;
 end loop;
 update public.recommendation_digest_state set next_due_at=now(),updated_at=now() where user_id=v_uid;
 insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
 values(v_uid,'learner','learner.focus.updated','learner_profile',v_uid::text,jsonb_build_object('primaryVerticalKey',p_primary_vertical_key,'goal',p_current_goal_code,'level',p_current_level));
 return public.my_learner_focus();
end; $$;

create or replace function public.admin_set_onboarding_settings(p_require_institution boolean,p_require_area boolean,p_require_goal boolean,p_max_questions smallint,p_reason text)
returns jsonb language plpgsql security definer set search_path=public as $$
begin
 perform public.require_scope('platform');
 if p_reason is null or length(trim(p_reason))<3 or p_max_questions not between 0 and 8 then raise exception 'VALIDATION_FAILED'; end if;
 update public.onboarding_settings set require_institution=p_require_institution,require_area_of_study=p_require_area,require_goal=p_require_goal,max_dynamic_questions=p_max_questions,updated_by=auth.uid(),updated_at=now() where id=1;
 insert into public.audit_log(actor_id,actor_role,action,entity_type,reason,metadata) values(auth.uid(),'admin','onboarding.settings.updated','onboarding_settings',trim(p_reason),jsonb_build_object('requireInstitution',p_require_institution,'requireArea',p_require_area,'requireGoal',p_require_goal,'maxQuestions',p_max_questions));
 return (select to_jsonb(s) from public.onboarding_settings s where id=1);
end; $$;

create or replace function public.admin_upsert_onboarding_question(
 p_id uuid,p_key text,p_label text,p_help_text text,p_answer_type text,p_required boolean,
 p_applies_vertical text,p_applies_category text,p_applies_goal text,p_options jsonb,p_sort_order int,p_active boolean,p_reason text
) returns uuid language plpgsql security definer set search_path=public as $$
declare v_id uuid:=coalesce(p_id,gen_random_uuid());
begin
 perform public.require_scope('platform');
 if p_reason is null or length(trim(p_reason))<3 then raise exception 'REASON_REQUIRED'; end if;
 if p_key !~ '^[a-z][a-z0-9_]{2,39}$' or length(trim(p_label)) not between 3 and 180 or p_answer_type not in ('text','single_select','multi_select','boolean') or p_options is null or jsonb_typeof(p_options)<>'array' then raise exception 'VALIDATION_FAILED'; end if;
 insert into public.onboarding_questions(id,key,label,help_text,answer_type,required,applies_vertical_key,applies_category,applies_goal_code,options_json,active,sort_order,created_by,updated_by)
 values(v_id,p_key,trim(p_label),nullif(trim(p_help_text),''),p_answer_type,p_required,p_applies_vertical,p_applies_category,p_applies_goal,p_options,p_active,p_sort_order,auth.uid(),auth.uid())
 on conflict(id) do update set key=excluded.key,label=excluded.label,help_text=excluded.help_text,answer_type=excluded.answer_type,required=excluded.required,applies_vertical_key=excluded.applies_vertical_key,applies_category=excluded.applies_category,applies_goal_code=excluded.applies_goal_code,options_json=excluded.options_json,active=excluded.active,sort_order=excluded.sort_order,updated_by=auth.uid(),updated_at=now();
 insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,reason) values(auth.uid(),'admin','onboarding.question.upserted','onboarding_question',v_id::text,trim(p_reason));
 return v_id;
end; $$;

revoke all on function public.onboarding_form_config(text,text) from public;
revoke all on function public.my_learner_focus() from public;
revoke all on function public.save_learner_focus(text,smallint,text,text,text,jsonb) from public;
revoke all on function public.admin_set_onboarding_settings(boolean,boolean,boolean,smallint,text) from public;
revoke all on function public.admin_upsert_onboarding_question(uuid,text,text,text,text,boolean,text,text,text,jsonb,int,boolean,text) from public;
grant execute on function public.onboarding_form_config(text,text) to authenticated;
grant execute on function public.my_learner_focus() to authenticated;
grant execute on function public.save_learner_focus(text,smallint,text,text,text,jsonb) to authenticated;
grant execute on function public.admin_set_onboarding_settings(boolean,boolean,boolean,smallint,text) to authenticated,service_role;
grant execute on function public.admin_upsert_onboarding_question(uuid,text,text,text,text,boolean,text,text,text,jsonb,int,boolean,text) to authenticated,service_role;
