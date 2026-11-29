-- ═══════════════════════════════════════════════════════════════════════
-- 082 — QUIET, DIVERSE RECOMMENDATIONS + SHARE CONTROLS
--
-- The feed remains relevance-first, explainable and paginated. When the
-- diversity flag is enabled, results are round-robin interleaved across
-- classes, learner pools, verified Learning Partners and opted-in peers so
-- one abundant entity type cannot crowd out every other useful next step.
-- Peer rows expose the search-signal id, never the peer's profile/user id.
-- ═══════════════════════════════════════════════════════════════════════

insert into public.feature_flags(
  key,enabled,label,description,category,risk_level,lifecycle,
  learner_enabled,mentor_enabled,anonymous_enabled,is_guardrail,is_connected
) values
  ('enableRecommendationDiversity',true,'Balanced recommendation mix',
   'Interleave relevant classes, learning pools, verified Learning Partners and opted-in peer intent so the feed stays useful without becoming noisy or popularity-only.',
   'growth','low','active',null,null,true,true,true),
  ('enableLearningShares',true,'Quiet learning shares',
   'Allow learners to share a search or public learning opportunity through the device share sheet or a copied link. No public like counters, follower pressure or infinite feed.',
   'growth','low','active',null,null,true,true,true)
on conflict(key) do update set
  label=excluded.label,description=excluded.description,category=excluded.category,
  risk_level=excluded.risk_level,lifecycle=excluded.lifecycle,is_guardrail=excluded.is_guardrail,
  is_connected=excluded.is_connected;

create or replace function public.recommend_learning_feed(
  p_query text default null,
  p_vertical text default null,
  p_language text default null,
  p_limit integer default 12,
  p_offset integer default 0
)
returns table(
  kind text,entity_id text,title text,subtitle text,href text,
  score numeric,rank_reasons text[],metadata jsonb,total_count bigint
)
language sql stable security definer set search_path=public as $$
with input as (
  select auth.uid() as uid,
         public.learning_text_normalized(p_query) as q,
         public.learning_text_tokens(p_query) as q_tokens,
         greatest(1,least(coalesce(p_limit,12),30)) as lim,
         greatest(0,coalesce(p_offset,0)) as off,
         coalesce((select enabled from public.feature_flags_for_current_user(
           case when auth.uid() is null then 'anonymous' else 'learner' end
         ) where key='enableRecommendationDiversity'),false) as diversify
),
context as (
  select i.*,
    coalesce((select array_agg(distinct lt.topic_slug) from public.learner_topics lt where lt.user_id=i.uid),'{}'::text[]) as learner_topics,
    coalesce((select array_agg(distinct li.vertical_key) from public.learner_interests li where li.user_id=i.uid),'{}'::text[]) as learner_verticals
  from input i
),
session_rows as (
  select 'session'::text kind,s.id::text entity_id,s.title,
    coalesce(p.full_name,'Verified Learning Partner')||' · '||s.vertical_key subtitle,
    '/sessions/'||s.id::text href,
    (
      case when c.q<>'' and lower(s.title) like '%'||c.q||'%' then 60 else 0 end
      + case when c.q<>'' and lower(coalesce(s.description,'')) like '%'||c.q||'%' then 25 else 0 end
      + case when p_vertical is not null and s.vertical_key=p_vertical then 25 else 0 end
      + case when p_language is not null and s.language=p_language then 12 else 0 end
      + case when s.vertical_key=any(c.learner_verticals) then 12 else 0 end
      + case when exists(select 1 from public.session_topics st where st.session_id=s.id and (st.topic_slug=any(c.learner_topics) or st.topic_slug=any(c.q_tokens))) then 20 else 0 end
      + case when (select count(*) from public.session_participants sp where sp.session_id=s.id and sp.seat_status<>'released')>=s.floor_learners then 8 else 0 end
      + case when s.scheduled_at<now()+interval '7 days' then 5 else 0 end
    )::numeric score,
    array_remove(array[
      case when c.q<>'' and lower(s.title) like '%'||c.q||'%' then 'matches your words in the title' end,
      case when p_vertical is not null and s.vertical_key=p_vertical then 'matches the track you chose' end,
      case when p_language is not null and s.language=p_language then 'runs in your chosen language' end,
      case when s.vertical_key=any(c.learner_verticals) then 'matches your saved learning interests' end,
      case when exists(select 1 from public.session_topics st where st.session_id=s.id and (st.topic_slug=any(c.learner_topics) or st.topic_slug=any(c.q_tokens))) then 'shares topics with your searches or profile' end,
      case when (select count(*) from public.session_participants sp where sp.session_id=s.id and sp.seat_status<>'released')>=s.floor_learners then 'already has enough learners to run' end,
      case when s.scheduled_at<now()+interval '7 days' then 'starts within a week' end
    ],null) rank_reasons,
    jsonb_build_object('verticalKey',s.vertical_key,'language',s.language,'pricePaise',s.price_paise,'scheduledAt',s.scheduled_at,'capacity',s.capacity) metadata
  from public.sessions s
  join public.verticals v on v.key=s.vertical_key and v.enabled
  join public.profiles p on p.id=s.mentor_id
  cross join context c
  where s.status='scheduled' and s.scheduled_at>now()
    and (p_vertical is null or s.vertical_key=p_vertical)
    and (p_language is null or s.language=p_language)
    and (c.q='' or lower(s.title||' '||coalesce(s.description,'')) like '%'||c.q||'%'
      or exists(select 1 from public.session_topics st join public.topics t on t.slug=st.topic_slug and t.status='active' where st.session_id=s.id and (lower(t.label) like '%'||c.q||'%' or st.topic_slug=any(c.q_tokens))))
),
campaign_rows as (
  select 'campaign'::text kind,cg.id::text entity_id,cg.title,
    (select count(*)::text from public.campaign_members cm where cm.campaign_id=cg.id)||' learners gathering · '||cg.vertical_key subtitle,
    '/campaigns/'||cg.id::text href,
    (
      case when c.q<>'' and lower(cg.title) like '%'||c.q||'%' then 55 else 0 end
      + case when c.q<>'' and lower(coalesce(cg.description,'')) like '%'||c.q||'%' then 20 else 0 end
      + case when p_vertical is not null and cg.vertical_key=p_vertical then 25 else 0 end
      + case when cg.vertical_key=any(c.learner_verticals) then 12 else 0 end
      + case when cg.status='open_to_mentors' then 8 else 3 end
    )::numeric score,
    array_remove(array[
      case when c.q<>'' and lower(cg.title) like '%'||c.q||'%' then 'matches your search words' end,
      case when p_vertical is not null and cg.vertical_key=p_vertical then 'matches the track you chose' end,
      case when cg.vertical_key=any(c.learner_verticals) then 'matches your saved learning interests' end,
      case when cg.status='open_to_mentors' then 'the learner group is ready for a Learning Partner' else 'other learners are already gathering' end
    ],null) rank_reasons,
    jsonb_build_object('verticalKey',cg.vertical_key,'pricePaise',cg.per_learner_paise,'status',cg.status,
      'learnerCount',(select count(*) from public.campaign_members cm where cm.campaign_id=cg.id)) metadata
  from public.campaigns cg join public.verticals v on v.key=cg.vertical_key and v.enabled cross join context c
  where cg.status in ('gathering_learners','open_to_mentors','mentor_accepted') and cg.expires_at>now()
    and (p_vertical is null or cg.vertical_key=p_vertical)
    and (c.q='' or lower(cg.title||' '||coalesce(cg.description,'')) like '%'||c.q||'%')
),
mentor_rows as (
  select 'mentor'::text kind,m.user_id::text entity_id,coalesce(p.full_name,'Verified Learning Partner') title,
    m.verified_title subtitle,'/mentors/'||m.user_id::text href,
    (
      case when c.q<>'' and lower(coalesce(p.full_name,'')||' '||m.verified_title||' '||coalesce(m.domain,'')||' '||coalesce(m.bio,'')) like '%'||c.q||'%' then 50 else 0 end
      + case when p_vertical is not null and (m.domain=p_vertical or exists(select 1 from public.mentor_credentials mc where mc.user_id=m.user_id and mc.domain=p_vertical)) then 25 else 0 end
      + case when exists(select 1 from public.mentor_topics mt where mt.user_id=m.user_id and (mt.topic_slug=any(c.learner_topics) or mt.topic_slug=any(c.q_tokens))) then 20 else 0 end
      + least(coalesce(m.rating_avg,0),5)
      + least(coalesce(m.sessions_completed,0),10)/2.0
    )::numeric score,
    array_remove(array[
      case when c.q<>'' and lower(coalesce(p.full_name,'')||' '||m.verified_title||' '||coalesce(m.domain,'')||' '||coalesce(m.bio,'')) like '%'||c.q||'%' then 'their verified profile matches your words' end,
      case when p_vertical is not null and (m.domain=p_vertical or exists(select 1 from public.mentor_credentials mc where mc.user_id=m.user_id and mc.domain=p_vertical)) then 'verified in the track you selected' end,
      case when exists(select 1 from public.mentor_topics mt where mt.user_id=m.user_id and (mt.topic_slug=any(c.learner_topics) or mt.topic_slug=any(c.q_tokens))) then 'teaches topics connected to your interests' end,
      case when m.sessions_completed>0 then 'has completed classes on the platform' end
    ],null) rank_reasons,
    jsonb_build_object('ratingAvg',m.rating_avg,'ratingCount',m.rating_count,'sessionsCompleted',m.sessions_completed,'domain',m.domain) metadata
  from public.mentor_profiles m join public.profiles p on p.id=m.user_id cross join context c
  where m.verified_title is not null
    and exists(select 1 from public.role_memberships r where r.user_id=m.user_id and r.role='mentor' and r.status='active')
    and (c.q='' or lower(coalesce(p.full_name,'')||' '||m.verified_title||' '||coalesce(m.domain,'')||' '||coalesce(m.bio,'')) like '%'||c.q||'%'
      or exists(select 1 from public.mentor_topics mt join public.topics t on t.slug=mt.topic_slug where mt.user_id=m.user_id and (lower(t.label) like '%'||c.q||'%' or mt.topic_slug=any(c.q_tokens))))
),
peer_rows as (
  select 'peer'::text kind,sig.id::text entity_id,peer.display_alias title,
    'Opted-in learner · '||peer.city_label subtitle,'/circles'::text href,
    (45 + case when sig.query_fingerprint=encode(digest(c.q,'sha256'),'hex') then 20 else 0 end
      + case when sig.topic_tokens && c.q_tokens then 12 else 0 end)::numeric score,
    array_remove(array[
      case when sig.query_fingerprint=encode(digest(c.q,'sha256'),'hex') then 'also searched for the same learning need' end,
      case when sig.topic_tokens && c.q_tokens then 'shares important words from your search' end,
      'both of you opted into private learning-circle discovery',
      case when peer.city_code=mine.city_code then 'in the same city band' end
    ],null) rank_reasons,
    jsonb_build_object('query',sig.query_text,'cityLabel',peer.city_label,'areaLabel',peer.area_label) metadata
  from context c
  join public.learning_circle_profiles mine on mine.user_id=c.uid and mine.enabled
  join public.learner_search_signals sig on sig.user_id<>c.uid and sig.visibility='circles' and sig.expires_at>now()
  join public.learning_circle_profiles peer on peer.user_id=sig.user_id and peer.enabled
  where c.uid is not null and c.q<>''
    and exists(select 1 from public.feature_flags_for_current_user('learner') where key='enablePeerIntentSuggestions' and enabled)
    and public.circle_candidate_eligible(c.uid,peer.user_id)
    and (sig.query_fingerprint=encode(digest(c.q,'sha256'),'hex') or sig.topic_tokens && c.q_tokens)
),
all_rows as (
  select * from session_rows union all select * from campaign_rows union all select * from mentor_rows union all select * from peer_rows
), eligible as (
  select a.*,
         count(*) over() as total_count,
         row_number() over(partition by a.kind order by a.score desc,a.title,a.entity_id) as kind_rank
  from all_rows a cross join context c
  where a.score>0 or c.q=''
), ranked as (
  select e.kind,e.entity_id,e.title,e.subtitle,e.href,e.score,e.rank_reasons,e.metadata,e.total_count
  from eligible e cross join input i
  order by
    case when i.diversify then e.kind_rank else 1 end,
    case when i.diversify then case e.kind when 'session' then 1 when 'campaign' then 2 when 'mentor' then 3 when 'peer' then 4 else 5 end else 1 end,
    e.score desc,e.kind,e.title,e.entity_id
  limit (select lim from input) offset (select off from input)
)
select * from ranked;
$$;

revoke all on function public.recommend_learning_feed(text,text,text,integer,integer) from public;
grant execute on function public.recommend_learning_feed(text,text,text,integer,integer) to anon,authenticated;
