-- 098 - Runtime terminology + strict same-domain automatic recommendations.
-- Public labels are presentation only. Stable database roles, route names, audit actions and API keys stay canonical.
-- Automatic recommendations fail closed unless the strict-domain flag resolves ON for the current learner.

create table public.runtime_terminology (
  key text primary key,
  value text not null check(length(trim(value)) between 2 and 40),
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now(),
  constraint runtime_terminology_key_check check(key in (
    'partner','partners','advisor','advisors','learner','learners','session','sessions',
    'campaign','campaigns','workshop','workshops','webinar','webinars'
  ))
);

insert into public.runtime_terminology(key,value) values
 ('partner','Learning Partner'),('partners','Learning Partners'),
 ('advisor','Industry Advisor'),('advisors','Industry Advisors'),
 ('learner','Learner'),('learners','Learners'),
 ('session','Class'),('sessions','Classes'),
 ('campaign','Learning pool'),('campaigns','Learning pools'),
 ('workshop','Hands-on Workshop'),('workshops','Hands-on Workshops'),
 ('webinar','Webinar'),('webinars','Webinars')
on conflict(key) do nothing;

alter table public.runtime_terminology enable row level security;
create policy runtime_terminology_platform_admin_read on public.runtime_terminology
  for select using(public.has_scope('platform'));

insert into public.feature_flags(
 key,enabled,label,description,category,risk_level,lifecycle,
 learner_enabled,mentor_enabled,anonymous_enabled,is_guardrail,is_connected
) values
 ('enableRuntimeTerminology',false,'Runtime terminology','Use admin-configured public nouns such as Learning Partner, Learner, Class and Learning pool. Internal role/API/database identifiers never change.','operations','medium','beta',false,false,false,true,true),
 ('enableStrictDomainRecommendations',false,'Same-field recommendation guardrail','Automatic recommendations and scheduled digests stay in the learner current field and only the same or next sensible level. Explicit search remains unrestricted.','growth','medium','beta',false,false,false,true,true)
on conflict(key) do update set label=excluded.label,description=excluded.description,category=excluded.category,
 risk_level=excluded.risk_level,lifecycle=excluded.lifecycle,is_guardrail=excluded.is_guardrail,is_connected=excluded.is_connected;

create or replace function public.effective_runtime_terminology(p_role text default null)
returns table(key text,value text)
language sql stable security definer set search_path=public as $$
  with enabled as (
    select coalesce((select f.enabled from public.feature_flags_for_current_user(p_role) f where f.key='enableRuntimeTerminology'),false) ok
  ), defaults(key,value) as (values
    ('partner','Learning Partner'),('partners','Learning Partners'),
    ('advisor','Industry Advisor'),('advisors','Industry Advisors'),
    ('learner','Learner'),('learners','Learners'),
    ('session','Class'),('sessions','Classes'),
    ('campaign','Learning pool'),('campaigns','Learning pools'),
    ('workshop','Hands-on Workshop'),('workshops','Hands-on Workshops'),
    ('webinar','Webinar'),('webinars','Webinars')
  )
  select d.key,case when e.ok then coalesce(t.value,d.value) else d.value end
  from defaults d cross join enabled e left join public.runtime_terminology t on t.key=d.key
  order by d.key;
$$;
revoke all on function public.effective_runtime_terminology(text) from public;
grant execute on function public.effective_runtime_terminology(text) to anon,authenticated,service_role;

create or replace function public.admin_update_runtime_terminology(p_values jsonb,p_reason text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare r record; v_changed int:=0; begin
 perform public.require_scope('platform');
 if p_reason is null or length(trim(p_reason))<3 then raise exception 'REASON_REQUIRED'; end if;
 if p_values is null or jsonb_typeof(p_values)<>'object' then raise exception 'VALIDATION_FAILED'; end if;
 for r in select key,value from jsonb_each_text(p_values) loop
   if r.key not in ('partner','partners','advisor','advisors','learner','learners','session','sessions','campaign','campaigns','workshop','workshops','webinar','webinars')
      or length(trim(r.value)) not between 2 and 40 then raise exception 'VALIDATION_FAILED'; end if;
   update public.runtime_terminology set value=trim(r.value),updated_by=auth.uid(),updated_at=now() where key=r.key;
   v_changed:=v_changed+1;
 end loop;
 insert into public.audit_log(actor_id,actor_role,action,entity_type,reason,metadata)
 values(auth.uid(),'admin','terminology.updated','runtime_terminology',trim(p_reason),jsonb_build_object('keys',p_values,'count',v_changed));
 return jsonb_build_object('updated',v_changed);
end; $$;
revoke all on function public.admin_update_runtime_terminology(jsonb,text) from public,anon,authenticated;
grant execute on function public.admin_update_runtime_terminology(jsonb,text) to authenticated,service_role;

-- Curated domain taxonomy. This is deliberately explicit: automatic discovery must not infer a cross-career jump
-- merely because two titles share generic words such as "interview", "practice" or "advanced".
create table public.learning_domain_terms(
  term text primary key,
  domain_key text not null,
  level smallint not null default 1 check(level between 1 and 5),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index idx_learning_domain_terms_domain on public.learning_domain_terms(domain_key,level) where active;
alter table public.learning_domain_terms enable row level security;
create policy learning_domain_terms_authenticated_read on public.learning_domain_terms for select using(auth.uid() is not null and active);

insert into public.learning_domain_terms(term,domain_key,level) values
 -- competitive exams are one adjacent family for automatic discovery
 ('gate','competitive_exams',1),('ssc','competitive_exams',1),('bank po','competitive_exams',1),('banking exam','competitive_exams',1),
 ('bpsc','competitive_exams',1),('upsc','competitive_exams',1),('cuet','competitive_exams',1),('bhu entrance','competitive_exams',1),
 ('jee','competitive_exams',1),('neet','competitive_exams',1),('competitive exam','competitive_exams',1),
 -- software testing
 ('qa','software_testing',1),('quality assurance','software_testing',1),('manual testing','software_testing',1),
 ('automation testing','software_testing',2),('selenium','software_testing',2),('cypress','software_testing',2),('playwright','software_testing',2),
 ('api testing','software_testing',2),('performance testing','software_testing',2),('sdet','software_testing',3),
 -- software development
 ('java','software_development',1),('java developer','software_development',2),('spring boot','software_development',2),
 ('javascript','software_development',1),('react','software_development',2),('node.js','software_development',2),('nodejs','software_development',2),
 ('full stack','software_development',3),('fullstack','software_development',3),('fde','software_development',3),('frontend developer','software_development',2),
 ('backend developer','software_development',2),('software developer','software_development',2),
 -- data
 ('sql','data_analytics',1),('excel','data_analytics',1),('data analyst','data_analytics',2),('power bi','data_analytics',2),
 ('tableau','data_analytics',2),('data analytics','data_analytics',2),('data science','data_analytics',3),
 -- skilled trades
 ('fitter','skilled_trades',1),('industrial fitter','skilled_trades',1),('electrician','skilled_trades',1),
 ('solar technician','skilled_trades',2),('solar installation','skilled_trades',2),('field service technician','skilled_trades',2),
 ('ev technician','skilled_trades',3),
 -- business / marketing stays isolated from engineering tracks
 ('marketing','business_marketing',1),('digital marketing','business_marketing',2),('sales','business_marketing',1),('brand marketing','business_marketing',2),
 -- research and wellness remain isolated families
 ('research','research',1),('survey research','research',2),('user research','research',2),('research interview','research',2),
 ('fitness','wellness',1),('nutrition','wellness',1),('yoga','wellness',1)
on conflict(term) do update set domain_key=excluded.domain_key,level=excluded.level,active=true;

insert into public.learning_affinity_edges(source_term,target_term,weight,reason) values
 ('java','spring boot',70,'Spring Boot is a same-field next step for Java'),
 ('java developer','full stack',35,'Full-stack development can be a higher-level development path'),
 ('qa','api testing',45,'API testing is a same-field progression from QA'),
 ('automation testing','sdet',45,'SDET is a higher-level testing progression'),
 ('gate','ssc',20,'Competitive-exam preparation remains within the exam family')
on conflict(source_term,target_term) do update set weight=excluded.weight,reason=excluded.reason,active=true;

create or replace function public.learning_domain_from_text(p_text text)
returns table(domain_key text,level smallint)
language sql stable security definer set search_path=public as $$
  with n as (select ' '||public.learning_text_normalized(p_text)||' ' txt)
  select t.domain_key,t.level from public.learning_domain_terms t,n
   where t.active and n.txt like '% '||public.learning_text_normalized(t.term)||' %'
   order by length(t.term) desc,t.level desc limit 1;
$$;

create or replace function public.learning_domain_from_vertical(p_vertical text)
returns table(domain_key text,level smallint)
language sql stable security definer set search_path=public as $$
 select * from public.learning_domain_from_text(replace(coalesce(p_vertical,''),'_',' '));
$$;

-- Return one stable current focus. Specific saved/profile context wins; a recent search is fallback only.
create or replace function public.strict_learning_context_for_user(p_user_id uuid)
returns table(domain_key text,level smallint,source text)
language plpgsql stable security definer set search_path=public as $$
declare v_domain text; v_level smallint; begin
 if p_user_id is null then return; end if;

 select d.domain_key,d.level into v_domain,v_level
 from public.learner_interests li
 cross join lateral public.learning_domain_from_vertical(li.vertical_key) d
 where li.user_id=p_user_id
 order by li.priority desc,li.id desc limit 1;
 if v_domain is not null then return query select v_domain,v_level,'saved_track'::text; return; end if;

 select d.domain_key,d.level into v_domain,v_level
 from public.learner_profiles lp
 cross join lateral public.learning_domain_from_text(coalesce(lp.background,'')||' '||coalesce(lp.goal,'')) d
 where lp.user_id=p_user_id limit 1;
 if v_domain is not null then return query select v_domain,v_level,'profile'::text; return; end if;

 select d.domain_key,d.level into v_domain,v_level
 from public.learner_topics lt join public.topics t on t.slug=lt.topic_slug
 cross join lateral public.learning_domain_from_text(t.label||' '||t.slug) d
 where lt.user_id=p_user_id order by lt.created_at desc limit 1;
 if v_domain is not null then return query select v_domain,v_level,'saved_topic'::text; return; end if;

 select d.domain_key,d.level into v_domain,v_level
 from public.learner_search_signals s
 cross join lateral public.learning_domain_from_text(s.query_text||' '||coalesce(s.vertical_key,'')) d
 where s.user_id=p_user_id and s.expires_at>now()
 order by s.last_searched_at desc limit 1;
 if v_domain is not null then return query select v_domain,v_level,'recent_search'::text; end if;
end; $$;

create or replace function public.recommend_learning_feed_strict(
 p_query text default null,p_vertical text default null,p_language text default null,p_limit int default 12,p_offset int default 0,
 p_use_tone boolean default false,p_use_behavior boolean default false
) returns table(kind text,entity_id text,title text,subtitle text,href text,score numeric,rank_reasons text[],metadata jsonb,total_count bigint)
language sql stable security definer set search_path=public as $$
 with flag as (
  select coalesce((select enabled from public.feature_flags_for_current_user('learner') where key='enableStrictDomainRecommendations'),false) ok
 ), ctx as (
  select * from public.strict_learning_context_for_user(auth.uid()) limit 1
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
         c.rank_reasons||array['kept inside your current learning field'] rank_reasons,c.metadata
  from classified c cross join ctx x cross join flag f
  where f.ok and c.candidate_domain=x.domain_key and c.candidate_level between x.level and least(5,x.level+1)
 )
 select kind,entity_id,title,subtitle,href,score,rank_reasons,metadata,count(*) over() total_count
 from eligible order by score desc,title
 limit greatest(1,least(coalesce(p_limit,12),30)) offset greatest(0,coalesce(p_offset,0));
$$;
revoke all on function public.recommend_learning_feed_strict(text,text,text,int,int,boolean,boolean) from public;
grant execute on function public.recommend_learning_feed_strict(text,text,text,int,int,boolean,boolean) to authenticated;

-- Digest generation now fails closed on all three controls and evaluates flags for the target user, not the cron actor.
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
   -- service role cannot rely on auth.uid(), so classify the target's context explicitly and filter the same candidate set.
   for x in
     with ctx as (select * from public.strict_learning_context_for_user(r.user_id) limit 1),
     candidates as (
       select 'session'::text kind,s.id::text entity_id,s.title,'/sessions/'||s.id::text href,
              20 + case when s.vertical_key in(select li.vertical_key from public.learner_interests li where li.user_id=r.user_id) then 20 else 0 end score,
              array_remove(array['same learning field',case when s.scheduled_at<now()+interval '30 days' then 'available within the next month' end],null) reasons,
              s.vertical_key||' '||s.title text_for_domain
       from public.sessions s where s.status='scheduled' and s.scheduled_at>now()
       union all
       select 'campaign',c.id::text,c.title,'/campaigns/'||c.id::text,15,
              array['same learning field','other learners are gathering'],c.vertical_key||' '||c.title
       from public.campaigns c where c.status in('gathering_learners','open_to_mentors','mentor_accepted') and c.expires_at>now()
     ), classified as (
       select q.*,d.domain_key,d.level from candidates q left join lateral public.learning_domain_from_text(q.text_for_domain) d on true
     )
     select c.kind,c.entity_id,c.title,c.href,c.score,c.reasons from classified c cross join ctx x
      where c.domain_key=x.domain_key and c.level between x.level and least(5,x.level+1)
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
revoke all on function public.generate_due_recommendation_digests(int) from public,anon,authenticated;
grant execute on function public.generate_due_recommendation_digests(int) to service_role;
