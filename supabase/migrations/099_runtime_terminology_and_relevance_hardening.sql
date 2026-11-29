-- 099 — Hardening for runtime terminology and automatic recommendation relevance.
--
-- 098 introduced the first runtime vocabulary pack and a strict-domain gate.
-- This follow-up keeps forward-only migration discipline while tightening the
-- taxonomy so broad categories cannot create absurd career jumps.

-- Add explicit Class/Pool nouns. `session` remains a generic event noun and
-- `campaign` remains a request/campaign noun; the UI can choose the precise
-- one without changing database/API identifiers.
alter table public.runtime_terminology drop constraint if exists runtime_terminology_key_check;
alter table public.runtime_terminology add constraint runtime_terminology_key_check check(key in (
  'partner','partners','advisor','advisors','learner','learners','session','sessions','class','classes',
  'campaign','campaigns','pool','pools','workshop','workshops','webinar','webinars'
));
insert into public.runtime_terminology(key,value) values
 ('class','Class'),('classes','Classes'),('pool','Learning pool'),('pools','Learning pools')
on conflict(key) do nothing;

create or replace function public.effective_runtime_terminology(p_role text default null)
returns table(key text,value text)
language sql stable security definer set search_path=public as $$
  with enabled as (
    select coalesce((select f.enabled from public.feature_flags_for_current_user(p_role) f where f.key='enableRuntimeTerminology'),false) ok
  ), defaults(key,value) as (values
    ('partner','Learning Partner'),('partners','Learning Partners'),
    ('advisor','Industry Advisor'),('advisors','Industry Advisors'),
    ('learner','Learner'),('learners','Learners'),
    ('session','Session'),('sessions','Sessions'),('class','Class'),('classes','Classes'),
    ('campaign','Learning request'),('campaigns','Learning requests'),('pool','Learning pool'),('pools','Learning pools'),
    ('workshop','Hands-on Workshop'),('workshops','Hands-on Workshops'),
    ('webinar','Webinar'),('webinars','Webinars')
  )
  select d.key,case when e.ok then coalesce(t.value,d.value) else d.value end
  from defaults d cross join enabled e left join public.runtime_terminology t on t.key=d.key
  order by d.key;
$$;

create or replace function public.admin_update_runtime_terminology(p_values jsonb,p_reason text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare r record; v_changed int:=0; begin
 perform public.require_scope('platform');
 if p_reason is null or length(trim(p_reason))<5 then raise exception 'REASON_REQUIRED'; end if;
 if p_values is null or jsonb_typeof(p_values)<>'object' or p_values='{}'::jsonb then raise exception 'VALIDATION_FAILED'; end if;
 for r in select key,value from jsonb_each_text(p_values) loop
   if r.key not in ('partner','partners','advisor','advisors','learner','learners','session','sessions','class','classes','campaign','campaigns','pool','pools','workshop','workshops','webinar','webinars')
      or length(trim(r.value)) not between 2 and 40 or trim(r.value) ~ '[<>\x00-\x1F]' then raise exception 'VALIDATION_FAILED'; end if;
   update public.runtime_terminology set value=trim(r.value),updated_by=auth.uid(),updated_at=now() where key=r.key;
   if not found then raise exception 'VALIDATION_FAILED'; end if;
   v_changed:=v_changed+1;
 end loop;
 insert into public.audit_log(actor_id,actor_role,action,entity_type,reason,metadata)
 values(auth.uid(),'admin','terminology.updated','runtime_terminology',trim(p_reason),jsonb_build_object('keys',p_values,'count',v_changed));
 return jsonb_build_object('updated',v_changed);
end; $$;

-- Split over-broad exam and business domains. Same-field progression remains
-- explicit rather than inferred from generic categories such as `exam` or
-- `tech`.
update public.learning_domain_terms set domain_key='competitive_gate' where term in ('gate');
update public.learning_domain_terms set domain_key='competitive_ssc' where term in ('ssc');
update public.learning_domain_terms set domain_key='competitive_banking' where term in ('bank po','banking exam');
update public.learning_domain_terms set domain_key='competitive_civil_service' where term in ('bpsc','upsc');
update public.learning_domain_terms set domain_key='competitive_entrance' where term in ('cuet','bhu entrance','jee','neet');
update public.learning_domain_terms set domain_key='software_testing' where term in ('qa','quality assurance','manual testing','automation testing','selenium','cypress','playwright','api testing','performance testing','sdet');
update public.learning_domain_terms set domain_key='software_development' where term in ('java','java developer','spring boot','javascript','react','node.js','nodejs','full stack','fullstack','fde','frontend developer','backend developer','software developer');
update public.learning_domain_terms set domain_key='skilled_trades' where term in ('fitter','industrial fitter','electrician','solar technician','solar installation','field service technician','ev technician');

create table public.learning_domain_transitions(
  source_domain text not null,
  target_domain text not null,
  min_source_level smallint not null default 1 check(min_source_level between 1 and 5),
  max_target_level smallint not null default 5 check(max_target_level between 1 and 5),
  reason text not null,
  active boolean not null default true,
  primary key(source_domain,target_domain),
  constraint domain_transition_not_self check(source_domain<>target_domain)
);
alter table public.learning_domain_transitions enable row level security;
create policy learning_domain_transitions_authenticated_read on public.learning_domain_transitions
 for select using(auth.uid() is not null and active);
insert into public.learning_domain_transitions(source_domain,target_domain,min_source_level,max_target_level,reason) values
 ('competitive_gate','competitive_ssc',1,3,'curated competitive-exam progression')
on conflict do nothing;
-- Keep upgraded databases clean if an earlier manual experiment created a self edge.
delete from public.learning_domain_transitions where source_domain=target_domain;

-- Strict automatic discovery is ON for learners by default. Turning this flag
-- OFF never broadens the feed: the application returns no automatic cards and
-- explicit Search remains available.
update public.feature_flags set
 enabled=true, learner_enabled=true, mentor_enabled=null, anonymous_enabled=false,
 label='Strict same-field recommendations', risk_level='high', lifecycle='active', is_guardrail=true, is_connected=true,
 description='Automatic recommendations stay in the learner current field and at the same or next sensible level. Explicit search remains user-directed. Turning this OFF disables automatic recommendations rather than widening them.'
where key='enableStrictDomainRecommendations';

create or replace function public.learning_domain_transition_allowed(
 p_source_domain text,p_source_level smallint,p_target_domain text,p_target_level smallint
) returns boolean language sql stable security definer set search_path=public as $$
 select case
   when p_source_domain is null or p_target_domain is null then false
   when p_source_domain=p_target_domain then coalesce(p_target_level,1)>=coalesce(p_source_level,1)
     and coalesce(p_target_level,1)<=least(5,coalesce(p_source_level,1)+1)
   else exists(select 1 from public.learning_domain_transitions t
     where t.source_domain=p_source_domain and t.target_domain=p_target_domain and t.active
       and coalesce(p_source_level,1)>=t.min_source_level and coalesce(p_target_level,1)<=t.max_target_level)
 end;
$$;

create or replace function public.recommend_learning_feed_strict(
 p_query text default null,p_vertical text default null,p_language text default null,p_limit int default 12,p_offset int default 0,
 p_use_tone boolean default false,p_use_behavior boolean default false
) returns table(kind text,entity_id text,title text,subtitle text,href text,score numeric,rank_reasons text[],metadata jsonb,total_count bigint)
language sql stable security definer set search_path=public as $$
 with flag as (
  select coalesce((select enabled from public.feature_flags_for_current_user('learner') where key='enableStrictDomainRecommendations'),false) ok
 ), explicit_context as (
   select * from public.learning_domain_from_text(coalesce(p_query,'')||' '||replace(coalesce(p_vertical,''),'_',' ')) limit 1
 ), saved_context as (
   select * from public.strict_learning_context_for_user(auth.uid()) limit 1
 ), ctx as (
   select domain_key,level,'explicit_search'::text source from explicit_context
   union all
   select domain_key,level,source from saved_context where not exists(select 1 from explicit_context)
   limit 1
 ), base as (
  select * from public.recommend_learning_feed_hyper(p_query,p_vertical,p_language,greatest(24,p_limit*4),0,p_use_tone,p_use_behavior)
 ), classified as (
  select b.*,d.domain_key candidate_domain,d.level candidate_level
  from base b
  left join lateral public.learning_domain_from_text(
    coalesce(b.metadata->>'verticalKey','')||' '||coalesce(b.metadata->>'domain','')||' '||coalesce(b.metadata->>'query','')||' '||b.title||' '||b.subtitle
  ) d on true
 ), eligible as (
  select c.kind,c.entity_id,c.title,c.subtitle,c.href,c.score,
         c.rank_reasons || array[
           case when c.candidate_domain=x.domain_key then 'Same learning field · same or next level'
                else coalesce((select t.reason from public.learning_domain_transitions t where t.source_domain=x.domain_key and t.target_domain=c.candidate_domain and t.active limit 1),'Curated next step') end
         ] rank_reasons,
         c.metadata||jsonb_strip_nulls(jsonb_build_object('learningDomain',c.candidate_domain,'learningLevel',c.candidate_level,'contextSource',x.source)) metadata
  from classified c cross join ctx x cross join flag f
  where f.ok and public.learning_domain_transition_allowed(x.domain_key,x.level,c.candidate_domain,c.candidate_level)
 )
 select kind,entity_id,title,subtitle,href,score,rank_reasons,metadata,count(*) over() total_count
 from eligible order by score desc,title
 limit greatest(1,least(coalesce(p_limit,12),30)) offset greatest(0,coalesce(p_offset,0));
$$;

-- The digest uses the same target-user context and transition predicate. No
-- recommendation is generated when the strict guard or hyper-personal feed is
-- disabled for that learner.
create or replace function public.generate_due_recommendation_digests(p_limit int default 200) returns int
language plpgsql security definer set search_path=public as $$
declare r record; v_count int:=0; v_now timestamptz:=now(); v_next timestamptz; x record; v_h boolean; v_s boolean; v_d boolean; begin
 if coalesce(auth.jwt()->>'role','')<>'service_role' then raise exception 'FORBIDDEN'; end if;
 for r in select p.user_id,p.digest_cadence,p.max_cards from public.recommendation_preferences p
   left join public.recommendation_digest_state d on d.user_id=p.user_id
   where p.enabled and p.digest_cadence<>'off' and (d.next_due_at is null or d.next_due_at<=v_now)
   limit greatest(1,least(p_limit,1000)) loop
   select enabled into v_d from public.feature_flag_for_user('enableRecommendationDigests',r.user_id,'learner');
   select enabled into v_h from public.feature_flag_for_user('enableHyperPersonalRecommendations',r.user_id,'learner');
   select enabled into v_s from public.feature_flag_for_user('enableStrictDomainRecommendations',r.user_id,'learner');
   if not(coalesce(v_d,false) and coalesce(v_h,false) and coalesce(v_s,false)) then continue; end if;
   delete from public.recommendation_digest_items where user_id=r.user_id and expires_at<v_now;
   for x in
     with ctx as (select * from public.strict_learning_context_for_user(r.user_id) limit 1),
     candidates as (
       select 'session'::text kind,s.id::text entity_id,s.title,'/sessions/'||s.id::text href,
              20 + case when s.scheduled_at<now()+interval '30 days' then 8 else 0 end score,
              array_remove(array[case when s.scheduled_at<now()+interval '30 days' then 'Available within the next month' end],null) reasons,
              s.vertical_key||' '||s.title||' '||coalesce(s.description,'') text_for_domain
       from public.sessions s where s.status in('scheduled','confirmed') and s.scheduled_at>now()
       union all
       select 'campaign',c.id::text,c.title,'/campaigns/'||c.id::text,15,array['Other learners are gathering'],c.vertical_key||' '||c.title||' '||coalesce(c.description,'')
       from public.campaigns c where c.status in('gathering_learners','open_to_mentors','mentor_accepted') and c.expires_at>now()
     ), classified as (
       select q.*,d.domain_key,d.level from candidates q left join lateral public.learning_domain_from_text(q.text_for_domain) d on true
     )
     select c.kind,c.entity_id,c.title,c.href,c.score,
       c.reasons||array[case when c.domain_key=ctx.domain_key then 'Same learning field · same or next level'
         else coalesce((select t.reason from public.learning_domain_transitions t where t.source_domain=ctx.domain_key and t.target_domain=c.domain_key and t.active limit 1),'Curated next step') end] reasons
     from classified c cross join ctx
      where public.learning_domain_transition_allowed(ctx.domain_key,ctx.level,c.domain_key,c.level)
      order by c.score desc,c.title limit r.max_cards
   loop
     insert into public.recommendation_digest_items(user_id,generated_at,expires_at,entity_kind,entity_id,title,href,reasons,score)
     values(r.user_id,v_now,v_now+interval '35 days',x.kind,x.entity_id,x.title,x.href,x.reasons,x.score) on conflict do nothing;
   end loop;
   v_next:=case r.digest_cadence when 'weekly' then v_now+interval '7 days' when 'biweekly' then v_now+interval '14 days' else v_now+interval '1 month' end;
   insert into public.recommendation_digest_state(user_id,last_generated_at,next_due_at) values(r.user_id,v_now,v_next)
   on conflict(user_id) do update set last_generated_at=v_now,next_due_at=v_next,updated_at=now(); v_count:=v_count+1;
 end loop; return v_count;
end; $$;

revoke all on function public.learning_domain_transition_allowed(text,smallint,text,smallint) from public;
grant execute on function public.learning_domain_transition_allowed(text,smallint,text,smallint) to authenticated,service_role;
revoke all on function public.generate_due_recommendation_digests(int) from public,anon,authenticated;
grant execute on function public.generate_due_recommendation_digests(int) to service_role;
