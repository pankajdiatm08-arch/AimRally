-- 096 - V13 release hardening: open webinar polls atomically, protect cron-only digest generation,
-- and enforce hyper-personal recommendation feature gating at the database boundary.

create or replace function public.create_webinar_poll(p_session_id uuid,p_question text,p_options jsonb) returns uuid
language plpgsql security definer set search_path=public as $$
declare v_id uuid; begin
 if auth.uid() is null then raise exception 'UNAUTHENTICATED'; end if;
 if not exists(select 1 from public.feature_flags_for_current_user() where key='enableWebinarPolls' and enabled) then raise exception 'FEATURE_DISABLED'; end if;
 if not exists(select 1 from public.webinar_presenters where session_id=p_session_id and user_id=auth.uid() and status='accepted') then raise exception 'FORBIDDEN'; end if;
 if length(trim(coalesce(p_question,''))) not between 3 and 300 then raise exception 'VALIDATION_FAILED'; end if;
 if jsonb_typeof(p_options)<>'array' or jsonb_array_length(p_options) not between 2 and 8 then raise exception 'VALIDATION_FAILED'; end if;
 insert into public.webinar_polls(session_id,created_by,question,options_json,status,opened_at)
 values(p_session_id,auth.uid(),trim(p_question),p_options,'open',now()) returning id into v_id;
 return v_id;
end; $$;

-- Background digest generation must never be callable by an ordinary browser session.
revoke all on function public.generate_due_recommendation_digests(integer) from public, anon, authenticated;
grant execute on function public.generate_due_recommendation_digests(integer) to service_role;

-- Public callers may use this RPC only when the recommendation feature itself resolves ON.
-- We deliberately tune only explicit learning text and opt-in feedback; no protected traits,
-- inferred mental state, political/religious identity, health state, or precise location.
create or replace function public.recommend_learning_feed_hyper(
 p_query text default null,p_vertical text default null,p_language text default null,p_limit int default 12,p_offset int default 0,
 p_use_tone boolean default false,p_use_behavior boolean default false
) returns table(kind text,entity_id text,title text,subtitle text,href text,score numeric,rank_reasons text[],metadata jsonb,total_count bigint)
language sql stable security definer set search_path=public as $$
 with enabled as (
   select coalesce((select f.enabled from public.feature_flags_for_current_user('learner') f where f.key='enableHyperPersonalRecommendations'),false) ok
 ), base as (
   select * from public.recommend_learning_feed(p_query,p_vertical,p_language,greatest(24,p_limit*4),0)
 ), tokens as (
   select regexp_split_to_array(lower(trim(coalesce(p_query,''))),'[^a-z0-9+#.]+') vals
 ), affinity as (
   select e.target_term,e.weight,e.reason from public.learning_affinity_edges e,tokens t
   where e.active and lower(e.source_term)=any(t.vals)
 ), tone as (
   /**
    * ⚠️  `explicit_learning_tone` RETURNS jsonb, NOT A TABLE (093).
    *
    *     `select * from` a scalar function yields a single column named after
    *     the function — so `t.signal` did not exist and the migration was
    *     rejected with `column t.signal does not exist`.
    *
    *     The urgency lives at the `urgency` key, and its time-pressure value
    *     is `time_sensitive`. Projecting it AS `signal` here means the two
    *     `where t.signal='time_sensitive'` tests below read correctly without
    *     being touched — the CTE was the wrong shape, not the call sites.
    */
   select public.explicit_learning_tone(
     case when p_use_tone then p_query else null end
   )->>'urgency' as signal
 ), feedback as (
   select rf.entity_kind,rf.entity_id,
     max(case when rf.action='dismiss' then 1 else 0 end) dismissed,
     sum(case when rf.action in ('join','complete','save') then 1 else 0 end) positive
   from public.recommendation_feedback rf
   where p_use_behavior and rf.user_id=auth.uid() and rf.created_at>now()-interval '180 days'
   group by rf.entity_kind,rf.entity_id
 ), adjusted as (
   select b.kind,b.entity_id,b.title,b.subtitle,b.href,
     b.score
     + coalesce((select max(a.weight) from affinity a where lower(b.title||' '||coalesce(b.subtitle,'')) like '%'||lower(a.target_term)||'%'),0)
     + case when p_use_tone and exists(select 1 from tone t where t.signal='time_sensitive') and lower(array_to_string(b.rank_reasons,' ')) like '%soon%' then 8 else 0 end
     + least(12,coalesce(f.positive,0)*3) score,
     b.rank_reasons || coalesce((select array['Related next step: '||a.reason] from affinity a where lower(b.title||' '||coalesce(b.subtitle,'')) like '%'||lower(a.target_term)||'%' order by a.weight desc limit 1),'{}'::text[])
       || case when p_use_tone and exists(select 1 from tone t where t.signal='time_sensitive') then array['Matches your explicit timing words'] else '{}'::text[] end rank_reasons,
     b.metadata
   from base b left join feedback f on f.entity_kind=b.kind and f.entity_id=b.entity_id
   where coalesce(f.dismissed,0)=0 and exists(select 1 from enabled where ok)
 )
 select kind,entity_id,title,subtitle,href,score,rank_reasons,metadata,count(*) over() total_count from adjusted
 order by score desc,title limit greatest(1,least(coalesce(p_limit,12),50)) offset greatest(0,coalesce(p_offset,0));
$$;
