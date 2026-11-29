-- ═══════════════════════════════════════════════════════════════════════
--  150 — VISIBILITY IN THE RECOMMENDATION FEED
-- ═══════════════════════════════════════════════════════════════════════
--  The widest leak of the set, and the reason it gets a migration of its
--  own: `recommend_learning_feed` is the only projection that enumerates
--  sessions AND campaigns together, and four wrapper functions
--  (`_hyper`, `_strict`, `_explore`) plus the digest generator re-rank its
--  output. Six pages and one API route read those. Filtering here fixes all
--  of them at once, because every wrapper selects from this function rather
--  than from the tables.
--
--  ⚠️  WHY NOT FILTER IN THE REPOSITORY, WHICH WOULD HAVE BEEN FAR SMALLER.
--
--      Because of the last two lines of 114:
--
--          grant execute on function public.recommend_learning_feed(...)
--            to anon,authenticated;
--
--      PostgREST exposes every granted function as an RPC endpoint. Anyone
--      holding the anon key — which ships in the browser bundle, by design —
--      can call this directly and page through the results. An
--      application-layer filter would be decoration; the predicate has to be
--      inside the function.
--
--  ⚠️  REPRODUCED VERBATIM FROM 114 WITH EXACTLY TWO LINES ADDED, both
--      marked `-- 150:` below. Diff this against 114 and nothing else should
--      differ. The scoring arithmetic, the diversity ordering and the
--      `count(*) over()` total are all load-bearing and none of them moved.
--
--  ⚠️  `sig.visibility='circles'` IN peer_rows IS A DIFFERENT COLUMN.
--      `learner_search_signals.visibility` has its own values and has
--      nothing to do with 148's session visibility. It is left exactly as it
--      was — a careless find-and-replace here would silently change who
--      appears in peer suggestions.
-- ═══════════════════════════════════════════════════════════════════════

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
    (case when s.status='live' then 'Live now · ' when s.status='completed' then 'Completed · ' else '' end)
      ||coalesce(p.full_name,'Verified Learning Partner')||' · '||s.vertical_key subtitle,
    '/sessions/'||s.id::text href,
    (
      case when c.q<>'' and lower(s.title) like '%'||c.q||'%' then 60 else 0 end
      + case when c.q<>'' and lower(coalesce(s.description,'')) like '%'||c.q||'%' then 25 else 0 end
      + case when p_vertical is not null and s.vertical_key=p_vertical then 25 else 0 end
      + case when p_language is not null and s.language=p_language then 12 else 0 end
      + case when s.vertical_key=any(c.learner_verticals) then 12 else 0 end
      + case when exists(select 1 from public.session_topics st where st.session_id=s.id and (st.topic_slug=any(c.learner_topics) or st.topic_slug=any(c.q_tokens))) then 20 else 0 end
      + case when (select count(*) from public.session_participants sp where sp.session_id=s.id and sp.seat_status<>'released')>=s.floor_learners then 8 else 0 end
      + case when s.status in ('scheduled','confirmed') and s.scheduled_at<now()+interval '7 days' then 5 else 0 end
      + case when s.status='live' then 40 else 0 end
      + case when s.status='completed' then 15 else 0 end
    )::numeric score,
    array_remove(array[
      case when c.q<>'' and lower(s.title) like '%'||c.q||'%' then 'matches your words in the title' end,
      case when p_vertical is not null and s.vertical_key=p_vertical then 'matches the track you chose' end,
      case when p_language is not null and s.language=p_language then 'runs in your chosen language' end,
      case when s.vertical_key=any(c.learner_verticals) then 'matches your saved learning interests' end,
      case when exists(select 1 from public.session_topics st where st.session_id=s.id and (st.topic_slug=any(c.learner_topics) or st.topic_slug=any(c.q_tokens))) then 'shares topics with your searches or profile' end,
      case when (select count(*) from public.session_participants sp where sp.session_id=s.id and sp.seat_status<>'released')>=s.floor_learners then 'already has enough learners to run' end,
      case when s.status in ('scheduled','confirmed') and s.scheduled_at<now()+interval '7 days' then 'starts within a week' end,
      case when s.status='live' then 'happening right now' end,
      case when s.status='completed' then 'a completed class — see how it went' end
    ],null) rank_reasons,
    jsonb_build_object('verticalKey',s.vertical_key,'language',s.language,'pricePaise',s.price_paise,'scheduledAt',s.scheduled_at,'capacity',s.capacity,'status',s.status) metadata
  from public.sessions s
  join public.verticals v on v.key=s.vertical_key and v.enabled
  join public.profiles p on p.id=s.mentor_id
  cross join context c
  where (
      (s.status in ('scheduled','confirmed') and s.scheduled_at>now())
      or s.status='live'
      or s.status='completed'
    )
    -- 150: an unlisted or roster-only class is not recommended to anybody.
    and s.visibility='public'
    and (p_vertical is null or s.vertical_key=p_vertical)
    and (p_language is null or s.language=p_language)
    and (c.q='' or lower(s.title||' '||coalesce(s.description,'')) like '%'||c.q||'%'
      or exists(select 1 from public.session_topics st join public.topics t on t.slug=st.topic_slug and t.status='active' where st.session_id=s.id and (lower(t.label) like '%'||c.q||'%' or st.topic_slug=any(c.q_tokens))))
),
campaign_rows as (
  select 'campaign'::text kind,cg.id::text entity_id,cg.title,
    (case when cg.status='expired'
       then (select count(*)::text from public.campaign_members cm where cm.campaign_id=cg.id)||' learners wanted this · '||cg.vertical_key
       else (select count(*)::text from public.campaign_members cm where cm.campaign_id=cg.id)||' learners gathering · '||cg.vertical_key
     end) subtitle,
    '/campaigns/'||cg.id::text href,
    (
      case when c.q<>'' and lower(cg.title) like '%'||c.q||'%' then 55 else 0 end
      + case when c.q<>'' and lower(coalesce(cg.description,'')) like '%'||c.q||'%' then 20 else 0 end
      + case when p_vertical is not null and cg.vertical_key=p_vertical then 25 else 0 end
      + case when cg.vertical_key=any(c.learner_verticals) then 12 else 0 end
      + case when cg.status='open_to_mentors' then 8 when cg.status='expired' then 2 else 3 end
    )::numeric score,
    array_remove(array[
      case when c.q<>'' and lower(cg.title) like '%'||c.q||'%' then 'matches your search words' end,
      case when p_vertical is not null and cg.vertical_key=p_vertical then 'matches the track you chose' end,
      case when cg.vertical_key=any(c.learner_verticals) then 'matches your saved learning interests' end,
      case when cg.status='open_to_mentors' then 'the learner group is ready for a Learning Partner'
           when cg.status='expired' then 'similar demand existed before — you could start a new one'
           else 'other learners are already gathering' end
    ],null) rank_reasons,
    jsonb_build_object('verticalKey',cg.vertical_key,'pricePaise',cg.per_learner_paise,'status',cg.status,
      'learnerCount',(select count(*) from public.campaign_members cm where cm.campaign_id=cg.id)) metadata
  from public.campaigns cg join public.verticals v on v.key=cg.vertical_key and v.enabled cross join context c
  where (
      (cg.status in ('gathering_learners','open_to_mentors','mentor_accepted') and cg.expires_at>now())
      or cg.status='expired'
    )
    -- 150: an admin who hid a pool hid it here too.
    and cg.visibility='public'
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
note_rows as (
  select 'note'::text kind,n.id::text entity_id,n.title,
    coalesce(p.full_name,'a member')||' · '||greatest(coalesce((select sum(v.vote) from public.note_votes v where v.note_id=n.id),0),0)||' upvotes' subtitle,
    '/notes/'||n.id::text href,
    (
      case when c.q<>'' and lower(n.title) like '%'||c.q||'%' then 55 else 0 end
      + case when c.q<>'' and lower(coalesce(n.body,'')) like '%'||c.q||'%' then 20 else 0 end
      + case when p_vertical is not null and n.vertical_key=p_vertical then 20 else 0 end
      + case when n.vertical_key=any(c.learner_verticals) then 10 else 0 end
      + least(greatest(coalesce((select sum(v.vote) from public.note_votes v where v.note_id=n.id),0),0),20)
    )::numeric score,
    array_remove(array[
      case when c.q<>'' and lower(n.title) like '%'||c.q||'%' then 'matches your words in the title' end,
      case when p_vertical is not null and n.vertical_key=p_vertical then 'matches the track you chose' end,
      case when n.vertical_key=any(c.learner_verticals) then 'matches your saved learning interests' end,
      'a note published by a member, not the platform'
    ],null) rank_reasons,
    jsonb_build_object('verticalKey',n.vertical_key,'authorName',p.full_name,'hasAttachment',n.attachment_path is not null) metadata
  from public.published_notes n join public.profiles p on p.id=n.author_id cross join context c
  where n.status='published'
    and (p_vertical is null or n.vertical_key=p_vertical)
    and (c.q='' or lower(n.title||' '||coalesce(n.body,'')) like '%'||c.q||'%')
),
all_rows as (
  select * from session_rows union all select * from campaign_rows union all select * from mentor_rows
  union all select * from peer_rows union all select * from note_rows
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
    case when i.diversify then case e.kind when 'session' then 1 when 'campaign' then 2 when 'mentor' then 3 when 'peer' then 4 when 'note' then 5 else 6 end else 1 end,
    e.score desc,e.kind,e.title,e.entity_id
  limit (select lim from input) offset (select off from input)
)
select * from ranked;
$$;

-- Grants restated: `create or replace` keeps them, but 114 spelled them out
-- and a reader comparing the two files should not have to infer it.
revoke all on function public.recommend_learning_feed(text,text,text,integer,integer) from public;
grant execute on function public.recommend_learning_feed(text,text,text,integer,integer) to anon,authenticated;
