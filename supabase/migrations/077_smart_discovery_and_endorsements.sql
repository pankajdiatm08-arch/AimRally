-- ═══════════════════════════════════════════════════════════════════════
--  077 — EXPLAINABLE SMART DISCOVERY + LEARNING-PARTNER ENDORSEMENTS
--
--  Recommendations combine the learner's words, chosen track/language,
--  private topic context and current marketplace state. Every row carries
--  reasons; there is no opaque engagement score. Peer suggestions are
--  available only to adults who already opted into Learning Circles and
--  explicitly allow a search intent to be shared with circles.
--
--  Endorsements are attendance-backed and skill-specific. Public pages show
--  aggregate counts, never the identities of endorsing learners.
-- ═══════════════════════════════════════════════════════════════════════

create table public.learner_search_signals (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references public.profiles(id) on delete cascade,
  query_text         text not null check (length(trim(query_text)) between 2 and 160),
  query_normalized   text not null check (length(query_normalized) between 2 and 160),
  query_fingerprint  text not null check (query_fingerprint ~ '^[0-9a-f]{64}$'),
  vertical_key       text references public.verticals(key),
  language           text check (language is null or language in ('en','hi','bn')),
  topic_tokens       text[] not null default '{}',
  visibility         text not null default 'private' check (visibility in ('private','circles')),
  last_searched_at   timestamptz not null default now(),
  expires_at         timestamptz not null default (now()+interval '30 days'),
  created_at         timestamptz not null default now()
);

create index idx_search_signals_user on public.learner_search_signals(user_id,last_searched_at desc);
create index idx_search_signals_peer on public.learner_search_signals(query_fingerprint,visibility,expires_at);
create index idx_search_signals_tokens on public.learner_search_signals using gin(topic_tokens);

create table public.mentor_skill_endorsements (
  id            uuid primary key default gen_random_uuid(),
  mentor_id     uuid not null references public.profiles(id) on delete cascade,
  endorser_id   uuid not null references public.profiles(id) on delete cascade,
  session_id    uuid not null references public.sessions(id) on delete cascade,
  skill_slug    text not null references public.topics(slug),
  note          text check (note is null or length(trim(note)) between 3 and 300),
  visible       boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique(mentor_id,endorser_id,skill_slug),
  constraint endorsement_not_self check (mentor_id<>endorser_id)
);

create index idx_mentor_endorsements_public on public.mentor_skill_endorsements(mentor_id,skill_slug) where visible=true;
create trigger trg_touch_mentor_skill_endorsements before update on public.mentor_skill_endorsements
for each row execute function public.touch_updated_at();

alter table public.learner_search_signals enable row level security;
alter table public.mentor_skill_endorsements enable row level security;
create policy search_signals_owner on public.learner_search_signals for select using(user_id=auth.uid());
create policy search_signals_no_direct_write on public.learner_search_signals for insert with check(false);
create policy endorsements_owner_read on public.mentor_skill_endorsements for select using(endorser_id=auth.uid() or mentor_id=auth.uid());
create policy endorsements_no_direct_write on public.mentor_skill_endorsements for insert with check(false);
create policy endorsements_no_direct_update on public.mentor_skill_endorsements for update using(false);

create or replace function public.learning_text_normalized(p_text text)
returns text language sql immutable as $$
  select left(trim(regexp_replace(lower(coalesce(p_text,'')),'[^a-z0-9+#. -]+',' ','g')),160);
$$;

create or replace function public.learning_text_tokens(p_text text)
returns text[] language sql immutable as $$
  select coalesce(array(
    select distinct token from unnest(regexp_split_to_array(public.learning_text_normalized(p_text),'\s+')) token
     where length(token)>=2 and token not in ('the','and','for','with','from','this','that','want','need','learn','class','course')
     order by token
     limit 24
  ),'{}'::text[]);
$$;

create or replace function public.record_learning_search_signal(
  p_query text,p_vertical text default null,p_language text default null,p_share_with_circles boolean default false
) returns uuid
language plpgsql security definer set search_path=public as $$
declare v_uid uuid:=auth.uid(); v_norm text; v_tokens text[]; v_fingerprint text; v_id uuid; v_limit json;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not exists(select 1 from public.feature_flags_for_current_user('learner') where key='enableSmartRecommendations' and enabled) then raise exception 'FEATURE_DISABLED'; end if;
  if not exists(select 1 from public.role_memberships where user_id=v_uid and role='learner' and status='active') then raise exception 'ROLE_NOT_HELD'; end if;
  if public.offline_text_flagged(p_query) then raise exception 'OFFPLATFORM_CONTACT_NOT_ALLOWED'; end if;
  v_norm:=public.learning_text_normalized(p_query);
  if length(v_norm) not between 2 and 160 then raise exception 'VALIDATION_FAILED'; end if;
  if p_vertical is not null and not exists(select 1 from public.verticals where key=p_vertical and enabled) then raise exception 'VERTICAL_DISABLED'; end if;
  if p_language is not null and p_language not in ('en','hi','bn') then raise exception 'VALIDATION_FAILED'; end if;
  if coalesce(p_share_with_circles,false) and (
    not exists(select 1 from public.feature_flags_for_current_user('learner') where key='enablePeerIntentSuggestions' and enabled)
    or not exists(select 1 from public.learning_circle_profiles where user_id=v_uid and enabled)
  ) then raise exception 'CIRCLE_OPT_IN_REQUIRED'; end if;
  select public.consume_rate_limit('learning_search_signal',v_uid::text,30,86400) into v_limit;
  if coalesce((v_limit->>'allowed')::boolean,false) is false then raise exception 'RATE_LIMITED'; end if;
  v_tokens:=public.learning_text_tokens(v_norm);
  v_fingerprint:=encode(digest(v_norm,'sha256'),'hex');
  select id into v_id from public.learner_search_signals
   where user_id=v_uid and query_fingerprint=v_fingerprint
     and coalesce(vertical_key,'')=coalesce(p_vertical,'')
     and visibility=case when p_share_with_circles then 'circles' else 'private' end
     and last_searched_at>now()-interval '24 hours'
   order by last_searched_at desc limit 1;
  if v_id is not null then
    update public.learner_search_signals set last_searched_at=now(),expires_at=now()+interval '30 days',language=p_language,topic_tokens=v_tokens where id=v_id;
    return v_id;
  end if;
  insert into public.learner_search_signals(user_id,query_text,query_normalized,query_fingerprint,vertical_key,language,topic_tokens,visibility)
  values(v_uid,trim(p_query),v_norm,v_fingerprint,p_vertical,p_language,v_tokens,case when p_share_with_circles then 'circles' else 'private' end)
  returning id into v_id;
  return v_id;
end;
$$;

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
         greatest(0,coalesce(p_offset,0)) as off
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
  select 'peer'::text kind,peer.user_id::text entity_id,peer.display_alias title,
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
), ranked as (
  select a.*,count(*) over() as total_count
  from all_rows a cross join context c
  where a.score>0 or c.q=''
  order by a.score desc,a.kind,a.title
  limit (select lim from input) offset (select off from input)
)
select * from ranked;
$$;

create or replace function public.endorse_mentor_skill(
  p_mentor_id uuid,p_skill_slug text,p_note text default null,p_visible boolean default true
) returns uuid
language plpgsql security definer set search_path=public as $$
declare v_uid uuid:=auth.uid(); v_session uuid; v_id uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not exists(select 1 from public.feature_flags_for_current_user('learner') where key='enableMentorSkillEndorsements' and enabled) then raise exception 'FEATURE_DISABLED'; end if;
  if v_uid=p_mentor_id then raise exception 'CONFLICT'; end if;
  if not public.is_verified_mentor(p_mentor_id) then raise exception 'MENTOR_NOT_VERIFIED'; end if;
  if not exists(select 1 from public.topics where slug=p_skill_slug and status='active') then raise exception 'TOPIC_NOT_ALLOWED'; end if;
  if public.offline_text_flagged(p_note) then raise exception 'OFFPLATFORM_CONTACT_NOT_ALLOWED'; end if;
  select s.id into v_session
    from public.sessions s join public.session_participants sp on sp.session_id=s.id
   where s.mentor_id=p_mentor_id and s.status='completed' and sp.user_id=v_uid and sp.attended
   order by s.completed_at desc nulls last limit 1;
  if v_session is null then raise exception 'ATTENDANCE_REQUIRED'; end if;
  insert into public.mentor_skill_endorsements(mentor_id,endorser_id,session_id,skill_slug,note,visible)
  values(p_mentor_id,v_uid,v_session,p_skill_slug,nullif(trim(coalesce(p_note,'')),''),coalesce(p_visible,true))
  on conflict(mentor_id,endorser_id,skill_slug) do update
    set session_id=excluded.session_id,note=excluded.note,visible=excluded.visible,updated_at=now()
  returning id into v_id;
  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
  values(v_uid,'learner','mentor.skill_endorsed','mentor',p_mentor_id::text,jsonb_build_object('skill_slug',p_skill_slug,'visible',p_visible,'session_id',v_session));
  return v_id;
end;
$$;

create or replace function public.withdraw_mentor_skill_endorsement(p_mentor_id uuid,p_skill_slug text)
returns void language plpgsql security definer set search_path=public as $$
declare v_uid uuid:=auth.uid();
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  delete from public.mentor_skill_endorsements where mentor_id=p_mentor_id and endorser_id=v_uid and skill_slug=p_skill_slug;
  if not found then raise exception 'NOT_FOUND'; end if;
  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
  values(v_uid,'learner','mentor.skill_endorsement_withdrawn','mentor',p_mentor_id::text,jsonb_build_object('skill_slug',p_skill_slug));
end;
$$;

create or replace function public.mentor_endorsement_summary(p_mentor_id uuid)
returns table(skill_slug text,skill_label text,endorsement_count bigint,viewer_endorsed boolean)
language sql stable security definer set search_path=public as $$
  select e.skill_slug,t.label,count(*)::bigint,
    bool_or(e.endorser_id=auth.uid())
  from public.mentor_skill_endorsements e join public.topics t on t.slug=e.skill_slug
  where e.mentor_id=p_mentor_id and e.visible
  group by e.skill_slug,t.label
  order by count(*) desc,t.label;
$$;

revoke all on function public.record_learning_search_signal(text,text,text,boolean) from public;
revoke all on function public.recommend_learning_feed(text,text,text,integer,integer) from public;
revoke all on function public.endorse_mentor_skill(uuid,text,text,boolean) from public;
revoke all on function public.withdraw_mentor_skill_endorsement(uuid,text) from public;
revoke all on function public.mentor_endorsement_summary(uuid) from public;
grant execute on function public.record_learning_search_signal(text,text,text,boolean) to authenticated;
grant execute on function public.recommend_learning_feed(text,text,text,integer,integer) to anon,authenticated;
grant execute on function public.endorse_mentor_skill(uuid,text,text,boolean) to authenticated;
grant execute on function public.withdraw_mentor_skill_endorsement(uuid,text) to authenticated;
grant execute on function public.mentor_endorsement_summary(uuid) to anon,authenticated;

insert into public.feature_flags(
  key,enabled,label,description,category,risk_level,lifecycle,
  learner_enabled,mentor_enabled,anonymous_enabled,is_guardrail,is_connected
) values
  ('enableSmartRecommendations',true,'Explainable smart recommendations',
   'Recommend classes, learner pools and verified Learning Partners using search text, track, language and private learner context. Every result shows why it was recommended.',
   'growth','medium','beta',null,null,true,true,true),
  ('enablePeerIntentSuggestions',false,'Peer search-intent suggestions',
   'Show an opted-in Learning Circle alias when another adult learner in the same privacy-safe city band explicitly shared a closely matching search intent.',
   'growth','high','beta',null,false,false,true,true),
  ('enableMentorSkillEndorsements',true,'Attendance-backed partner endorsements',
   'Learners who attended a completed class may endorse a verified Learning Partner for a specific approved topic. Public profiles show aggregate counts, never endorser identities.',
   'trust','medium','beta',null,null,true,true,true)
on conflict(key) do update set
  label=excluded.label,description=excluded.description,category=excluded.category,
  risk_level=excluded.risk_level,lifecycle=excluded.lifecycle,is_guardrail=excluded.is_guardrail,
  is_connected=excluded.is_connected;
