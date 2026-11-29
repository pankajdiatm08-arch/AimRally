-- 093 - Quiet, explainable hyper-personal discovery.
-- Uses explicit learning context + opted-in behavioural signals. It does NOT infer mental state,
-- protected traits, or hidden psychological profiles. "Tone" is limited to explicit words such
-- as beginner/advanced/urgent and is shown back to the learner as an editable hint.

create table public.recommendation_preferences(
 user_id uuid primary key references public.profiles(id) on delete cascade,
 enabled boolean not null default true,
 behavior_signals_enabled boolean not null default false,
 digest_cadence text not null default 'biweekly' check(digest_cadence in ('off','weekly','biweekly','monthly')),
 max_cards int not null default 6 check(max_cards between 2 and 12),
 quiet_mode boolean not null default true,
 updated_at timestamptz not null default now()
);
create table public.recommendation_feedback(
 id uuid primary key default gen_random_uuid(),user_id uuid not null references public.profiles(id) on delete cascade,
 entity_kind text not null check(entity_kind in ('session','campaign','mentor','peer','topic')),
 entity_id text not null,action text not null check(action in ('impression','open','save','dismiss','join','complete')),
 query_fingerprint text,created_at timestamptz not null default now()
);
create index idx_recommendation_feedback_user on public.recommendation_feedback(user_id,created_at desc);
create index idx_recommendation_feedback_entity on public.recommendation_feedback(user_id,entity_kind,entity_id,created_at desc);

create table public.learning_affinity_edges(
 source_term text not null,target_term text not null,weight int not null default 20 check(weight between 1 and 100),
 reason text not null,active boolean not null default true,created_at timestamptz not null default now(),primary key(source_term,target_term),
 constraint affinity_not_self check(lower(source_term)<>lower(target_term))
);
create table public.recommendation_digest_state(
 user_id uuid primary key references public.profiles(id) on delete cascade,last_generated_at timestamptz,next_due_at timestamptz,updated_at timestamptz not null default now()
);
create table public.recommendation_digest_items(
 id uuid primary key default gen_random_uuid(),user_id uuid not null references public.profiles(id) on delete cascade,
 generated_at timestamptz not null default now(),expires_at timestamptz not null,entity_kind text not null,entity_id text not null,title text not null,href text not null,reasons text[] not null default '{}',score numeric not null,
 unique(user_id,generated_at,entity_kind,entity_id)
);

alter table public.recommendation_preferences enable row level security; alter table public.recommendation_feedback enable row level security; alter table public.learning_affinity_edges enable row level security; alter table public.recommendation_digest_state enable row level security; alter table public.recommendation_digest_items enable row level security;
create policy recommendation_prefs_owner on public.recommendation_preferences for select using(user_id=auth.uid());
create policy recommendation_feedback_owner on public.recommendation_feedback for select using(user_id=auth.uid());
create policy affinity_authenticated_read on public.learning_affinity_edges for select using(auth.uid() is not null and active);
create policy digest_state_owner on public.recommendation_digest_state for select using(user_id=auth.uid());
create policy digest_items_owner on public.recommendation_digest_items for select using(user_id=auth.uid());
create policy recommendation_no_direct_write on public.recommendation_preferences for insert with check(false); create policy recommendation_feedback_no_direct_write on public.recommendation_feedback for insert with check(false);

insert into public.learning_affinity_edges(source_term,target_term,weight,reason) values
 ('qa','automation testing',55,'QA learners often progress into automation testing'),
 ('manual testing','automation testing',65,'Automation is a common next step after manual testing'),
 ('selenium','api testing',30,'UI automation and API testing are complementary'),
 ('cypress','playwright',35,'Modern browser automation tools are closely related'),
 ('fitter','solar technician',35,'Field-trade learners may benefit from adjacent renewable-energy technician skills'),
 ('electrician','solar technician',60,'Electrical fundamentals transfer to solar installation readiness'),
 ('solar technician','ev technician',30,'Both are growing field-service technical pathways'),
 ('sql','data analyst',55,'SQL is a core data-analysis skill'),
 ('excel','data analyst',35,'Spreadsheet skills commonly lead into analytics workflows')
on conflict do nothing;

create or replace function public.explicit_learning_tone(p_text text) returns jsonb language sql immutable as $$
 select jsonb_strip_nulls(jsonb_build_object(
  'urgency',case when lower(coalesce(p_text,'')) ~ '(urgent|this week|next week|soon|interview|joining|exam)' then 'time_sensitive' end,
  'level',case when lower(coalesce(p_text,'')) ~ '(beginner|new to|basics|foundation)' then 'beginner' when lower(coalesce(p_text,'')) ~ '(advanced|expert|deep dive|senior)' then 'advanced' end,
  'format',case when lower(coalesce(p_text,'')) ~ '(practice|hands-on|hands on|mock)' then 'practice' when lower(coalesce(p_text,'')) ~ '(overview|introduction|intro)' then 'overview' end
 ));
$$;

create or replace function public.set_recommendation_preferences(p_enabled boolean,p_behavior boolean,p_cadence text,p_max_cards int,p_quiet boolean) returns void language plpgsql security definer set search_path=public as $$ begin
 if auth.uid() is null then raise exception 'UNAUTHENTICATED'; end if; if p_cadence not in ('off','weekly','biweekly','monthly') or p_max_cards not between 2 and 12 then raise exception 'VALIDATION_FAILED'; end if;
 insert into public.recommendation_preferences(user_id,enabled,behavior_signals_enabled,digest_cadence,max_cards,quiet_mode)
 values(auth.uid(),p_enabled,p_behavior,p_cadence,p_max_cards,p_quiet)
 on conflict(user_id) do update set enabled=excluded.enabled,behavior_signals_enabled=excluded.behavior_signals_enabled,digest_cadence=excluded.digest_cadence,max_cards=excluded.max_cards,quiet_mode=excluded.quiet_mode,updated_at=now(); end; $$;

create or replace function public.record_recommendation_feedback(p_kind text,p_entity_id text,p_action text,p_query_fingerprint text default null) returns void language plpgsql security definer set search_path=public as $$ declare v_pref boolean; v_limit json; begin
 if auth.uid() is null then return; end if;
 if not exists(select 1 from public.feature_flags_for_current_user('learner') where key='enableRecommendationBehaviorSignals' and enabled) then return; end if;
 select behavior_signals_enabled into v_pref from public.recommendation_preferences where user_id=auth.uid(); if coalesce(v_pref,false)=false then return; end if;
 if p_kind not in ('session','campaign','mentor','peer','topic') or p_action not in ('impression','open','save','dismiss','join','complete') then raise exception 'VALIDATION_FAILED'; end if;
 select public.consume_rate_limit('recommendation_feedback',auth.uid()::text,1000,86400) into v_limit; if coalesce((v_limit->>'allowed')::boolean,false)=false then return; end if;
 insert into public.recommendation_feedback(user_id,entity_kind,entity_id,action,query_fingerprint) values(auth.uid(),p_kind,p_entity_id,p_action,p_query_fingerprint); end; $$;

create or replace function public.recommend_learning_feed_hyper(
 p_query text default null,p_vertical text default null,p_language text default null,p_limit integer default 6,p_offset integer default 0,p_use_tone boolean default false,p_use_behavior boolean default false
) returns table(kind text,entity_id text,title text,subtitle text,href text,score numeric,rank_reasons text[],metadata jsonb,total_count bigint)
language sql stable security definer set search_path=public as $$
with base as (
 select * from public.recommend_learning_feed(p_query,p_vertical,p_language,30,0)
), ctx as (
 select public.learning_text_normalized(p_query) q,public.learning_text_tokens(p_query) tokens,case when p_use_tone then public.explicit_learning_tone(p_query) else '{}'::jsonb end tone,auth.uid() uid
), affinity as (
 select e.target_term,e.weight,e.reason from public.learning_affinity_edges e,ctx c where e.active and (lower(e.source_term)=any(c.tokens) or c.q like '%'||lower(e.source_term)||'%')
), adjusted as (
 select b.*,
   b.score
   + coalesce((select max(a.weight) from affinity a where lower(b.title) like '%'||lower(a.target_term)||'%' or lower(b.subtitle) like '%'||lower(a.target_term)||'%'),0)
   + case when (select tone->>'urgency' from ctx)='time_sensitive' and coalesce((b.metadata->>'startsAt')::timestamptz,now()+interval '365 days')<now()+interval '14 days' then 12 else 0 end
   - case when p_use_behavior and exists(select 1 from public.recommendation_feedback f,ctx c where f.user_id=c.uid and f.entity_kind=b.kind and f.entity_id=b.entity_id and f.action='dismiss' and f.created_at>now()-interval '90 days') then 80 else 0 end
   + case when p_use_behavior and exists(select 1 from public.recommendation_feedback f,ctx c where f.user_id=c.uid and f.entity_kind=b.kind and f.entity_id=b.entity_id and f.action in ('join','complete') and f.created_at>now()-interval '180 days') then 8 else 0 end as adjusted_score,
   array_cat(b.rank_reasons,coalesce((select array_agg(distinct 'related next step: '||a.reason) from affinity a where lower(b.title) like '%'||lower(a.target_term)||'%' or lower(b.subtitle) like '%'||lower(a.target_term)||'%'),'{}'::text[])) as adjusted_reasons
 from base b
), ranked as (
 select kind,entity_id,title,subtitle,href,adjusted_score score,adjusted_reasons rank_reasons,metadata,count(*) over() total_count
 from adjusted where adjusted_score>0 order by adjusted_score desc,kind,title limit greatest(1,least(coalesce(p_limit,6),12)) offset greatest(0,coalesce(p_offset,0))
)
select * from ranked; $$;

create or replace function public.generate_due_recommendation_digests(p_limit int default 200) returns int language plpgsql security definer set search_path=public as $$
declare r record; v_count int:=0; v_now timestamptz:=now(); v_next timestamptz; x record; begin
 for r in select p.user_id,p.digest_cadence,p.max_cards from public.recommendation_preferences p left join public.recommendation_digest_state d on d.user_id=p.user_id where p.enabled and p.digest_cadence<>'off' and (d.next_due_at is null or d.next_due_at<=v_now) limit greatest(1,least(p_limit,1000)) loop
  delete from public.recommendation_digest_items where user_id=r.user_id and expires_at<v_now;
  for x in select * from public.recommend_learning_feed_hyper(null,null,null,r.max_cards,0) loop
   insert into public.recommendation_digest_items(user_id,generated_at,expires_at,entity_kind,entity_id,title,href,reasons,score) values(r.user_id,v_now,v_now+interval '35 days',x.kind,x.entity_id,x.title,x.href,x.rank_reasons,x.score) on conflict do nothing;
  end loop;
  v_next:=case r.digest_cadence when 'weekly' then v_now+interval '7 days' when 'biweekly' then v_now+interval '14 days' else v_now+interval '1 month' end;
  insert into public.recommendation_digest_state(user_id,last_generated_at,next_due_at) values(r.user_id,v_now,v_next) on conflict(user_id) do update set last_generated_at=v_now,next_due_at=v_next,updated_at=now(); v_count:=v_count+1;
 end loop; return v_count; end; $$;

insert into public.feature_flags(key,enabled,description,label,category,risk_level,lifecycle,learner_enabled,mentor_enabled,anonymous_enabled,is_guardrail,is_connected)
values
 ('enableHyperPersonalRecommendations',false,'Quiet explainable ranking using explicit learning context, interests, related-skill edges and optional feedback.','Quiet hyper-personal recommendations','growth','medium','beta',false,false,false,true,true),
 ('enableRecommendationBehaviorSignals',false,'Allow a learner who explicitly opts in to use opens, saves, dismissals, joins and completions to tune recommendations.','Recommendation behavior signals','growth','medium','beta',false,false,false,true,true),
 ('enableRecommendationDigests',false,'Generate finite weekly, biweekly or monthly recommendation sets instead of an infinite feed.','Recommendation digests','growth','low','beta',false,false,false,false,true),
 ('enableRecommendationIntentTone',false,'Use only explicit words such as beginner, advanced or urgent as visible recommendation hints; never infer protected traits or mental state.','Explicit intent hints','growth','medium','beta',false,false,false,true,true)
on conflict(key) do update set description=excluded.description,label=excluded.label,risk_level=excluded.risk_level,lifecycle=excluded.lifecycle,is_connected=excluded.is_connected;
