-- ═══════════════════════════════════════════════════════════════════════
--  066 — PRIVACY-FIRST NEARBY LEARNING CIRCLES
--
--  This is deliberately not a dating-style swipe product. Adults opt in
--  around shared topics, language, availability and a coarse city/area.
--  No GPS coordinates, exact address, distance in metres, contact details
--  or direct messages are stored or exposed. Interest is private until it
--  is mutual; a match can then be invited into an ordinary learning pool.
-- ═══════════════════════════════════════════════════════════════════════

create table public.learning_circle_profiles (
  user_id               uuid primary key references public.profiles(id) on delete cascade,
  display_alias         text not null check (length(trim(display_alias)) between 2 and 40),
  city_code             text not null check (city_code ~ '^[a-z0-9][a-z0-9_-]{1,39}$'),
  city_label            text not null check (length(trim(city_label)) between 2 and 80),
  area_label            text check (area_label is null or length(trim(area_label)) between 2 and 80),
  radius_km             smallint not null default 10 check (radius_km between 2 and 50),
  online_ok             boolean not null default true,
  in_person_ok          boolean not null default false,
  languages             text[] not null check (cardinality(languages) between 1 and 5),
  topic_slugs           text[] not null check (cardinality(topic_slugs) between 1 and 12),
  availability_summary  text not null check (length(trim(availability_summary)) between 3 and 240),
  intro                  text check (intro is null or length(trim(intro)) <= 300),
  adult_confirmed_at     timestamptz not null,
  enabled                boolean not null default true,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  constraint circle_mode_required check (online_ok or in_person_ok)
);

create table public.learning_circle_interests (
  id            uuid primary key default gen_random_uuid(),
  requester_id  uuid not null references public.profiles(id) on delete cascade,
  recipient_id  uuid not null references public.profiles(id) on delete cascade,
  status        text not null default 'pending'
                check (status in ('pending','matched','declined','withdrawn')),
  matched_at    timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (requester_id,recipient_id),
  constraint circle_interest_not_self check (requester_id <> recipient_id),
  constraint circle_match_timestamp check (
    (status='matched' and matched_at is not null) or (status<>'matched' and matched_at is null)
  )
);

create index idx_circle_profiles_city on public.learning_circle_profiles(city_code,enabled);
create index idx_circle_interests_recipient on public.learning_circle_interests(recipient_id,status,created_at desc);

create trigger trg_touch_circle_profiles before update on public.learning_circle_profiles
for each row execute function public.touch_updated_at();
create trigger trg_touch_circle_interests before update on public.learning_circle_interests
for each row execute function public.touch_updated_at();

alter table public.learning_circle_profiles enable row level security;
alter table public.learning_circle_interests enable row level security;
create policy circle_profiles_no_direct_access on public.learning_circle_profiles for select using (false);
create policy circle_interests_no_direct_access on public.learning_circle_interests for select using (false);

create or replace function public.circle_feature_enabled()
returns boolean language sql stable security definer set search_path=public as $$
  select coalesce((select enabled from public.feature_flags_for_current_user('learner')
                    where key='enableLearningCircles'),false);
$$;

create or replace function public.circle_text_flagged(p_text text)
returns boolean language sql immutable as $$
  select p_text is not null and (
    p_text ~* 'https?://|www\.'
    or p_text ~* '\y[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\y'
    or p_text ~* '(\+?91[- .]?)?[6-9][0-9]{9}'
    or p_text ~* '\y(whatsapp|telegram|signal|instagram|snapchat|dm me|call me|text me)\y'
  );
$$;

create or replace function public.circle_candidate_eligible(p_requester uuid, p_peer uuid)
returns boolean language sql stable security definer set search_path=public as $$
  select p_requester is not null and p_peer is not null and p_requester <> p_peer
    and exists (
      select 1
        from public.learning_circle_profiles me
        join public.learning_circle_profiles peer on peer.user_id=p_peer
       where me.user_id=p_requester
         and me.enabled=true and peer.enabled=true
         and me.city_code=peer.city_code
         and ((me.online_ok and peer.online_ok) or (me.in_person_ok and peer.in_person_ok))
         -- A radius of five is deliberately interpreted as the only
         -- privacy-safe hard location filter available: same coarse area.
         -- Larger values never imply a calculated kilometre distance.
         and (
           (me.radius_km > 5 and peer.radius_km > 5)
           or (
             me.area_label is not null and peer.area_label is not null
             and lower(trim(me.area_label))=lower(trim(peer.area_label))
           )
         )
         and me.topic_slugs && peer.topic_slugs
         and me.languages && peer.languages
         and exists (select 1 from public.role_memberships r
                      where r.user_id=me.user_id and r.role='learner' and r.status='active')
         and exists (select 1 from public.role_memberships r
                      where r.user_id=peer.user_id and r.role='learner' and r.status='active')
         and not public.is_blocked_between(p_requester,p_peer)
         and not exists (
           select 1 from public.learning_circle_interests i
            where i.requester_id=p_peer and i.recipient_id=p_requester
              and i.status in ('declined','withdrawn')
         )
    );
$$;

create or replace function public.circle_profile_for_current_user()
returns table (
  display_alias text, city_code text, city_label text, area_label text,
  radius_km int, online_ok boolean, in_person_ok boolean,
  languages text[], topic_slugs text[], availability_summary text,
  intro text, enabled boolean, updated_at timestamptz
)
language sql stable security definer set search_path=public as $$
  select p.display_alias,p.city_code,p.city_label,p.area_label,p.radius_km::int,
         p.online_ok,p.in_person_ok,p.languages,p.topic_slugs,
         p.availability_summary,p.intro,p.enabled,p.updated_at
    from public.learning_circle_profiles p where p.user_id=auth.uid();
$$;

create or replace function public.upsert_learning_circle_profile(
  p_display_alias text,
  p_city_code text,
  p_city_label text,
  p_area_label text,
  p_radius_km int,
  p_online_ok boolean,
  p_in_person_ok boolean,
  p_languages text[],
  p_topic_slugs text[],
  p_availability_summary text,
  p_intro text,
  p_adult_confirmed boolean,
  p_enabled boolean default true
) returns json
language plpgsql security definer set search_path=public as $$
declare
  v_uid uuid:=auth.uid(); v_topic text; v_languages text[]; v_topics text[];
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.circle_feature_enabled() then raise exception 'FEATURE_DISABLED'; end if;
  if not exists (select 1 from public.role_memberships
    where user_id=v_uid and role='learner' and status='active') then raise exception 'ROLE_NOT_HELD'; end if;
  if p_adult_confirmed is not true then raise exception 'ADULT_CONFIRMATION_REQUIRED'; end if;

  v_languages:=array(select distinct lower(trim(x)) from unnest(coalesce(p_languages,'{}'::text[])) x
                      where trim(x) ~ '^[A-Za-z]{2,3}(-[A-Za-z]{2})?$' order by 1);
  v_topics:=array(select distinct lower(trim(x)) from unnest(coalesce(p_topic_slugs,'{}'::text[])) x
                  where trim(x) ~ '^[a-z0-9][a-z0-9-]{0,79}$' order by 1);

  if length(trim(coalesce(p_display_alias,''))) not between 2 and 40
     or lower(trim(coalesce(p_city_code,''))) !~ '^[a-z0-9][a-z0-9_-]{1,39}$'
     or length(trim(coalesce(p_city_label,''))) not between 2 and 80
     or (p_area_label is not null and length(trim(p_area_label)) not between 2 and 80)
     or coalesce(p_radius_km,0) not between 2 and 50
     or not (coalesce(p_online_ok,false) or coalesce(p_in_person_ok,false))
     or cardinality(v_languages) not between 1 and 5
     or cardinality(v_topics) not between 1 and 12
     or length(trim(coalesce(p_availability_summary,''))) not between 3 and 240
     or length(trim(coalesce(p_intro,''))) > 300 then raise exception 'VALIDATION_FAILED'; end if;
  if public.circle_text_flagged(p_display_alias) or public.circle_text_flagged(p_availability_summary)
     or public.circle_text_flagged(p_intro) then raise exception 'OFFPLATFORM_CONTACT_NOT_ALLOWED'; end if;
  foreach v_topic in array v_topics loop
    if not exists (select 1 from public.topics where slug=v_topic and status='active') then
      raise exception 'TOPIC_NOT_ALLOWED';
    end if;
  end loop;

  -- Serialise profile opt-in/out with interest creation. Without this, an
  -- interest transaction that observed enabled=true could insert a pending
  -- row immediately after the owner withdrew consent.
  perform pg_advisory_xact_lock(hashtextextended('learning-circle-user:' || v_uid::text,0));

  insert into public.learning_circle_profiles(
    user_id,display_alias,city_code,city_label,area_label,radius_km,
    online_ok,in_person_ok,languages,topic_slugs,availability_summary,
    intro,adult_confirmed_at,enabled
  ) values (
    v_uid,trim(p_display_alias),lower(trim(p_city_code)),trim(p_city_label),
    nullif(trim(coalesce(p_area_label,'')),''),p_radius_km,
    coalesce(p_online_ok,false),coalesce(p_in_person_ok,false),v_languages,v_topics,
    trim(p_availability_summary),nullif(trim(coalesce(p_intro,'')),''),now(),coalesce(p_enabled,true)
  ) on conflict (user_id) do update set
    display_alias=excluded.display_alias,city_code=excluded.city_code,city_label=excluded.city_label,
    area_label=excluded.area_label,radius_km=excluded.radius_km,online_ok=excluded.online_ok,
    in_person_ok=excluded.in_person_ok,languages=excluded.languages,topic_slugs=excluded.topic_slugs,
    availability_summary=excluded.availability_summary,intro=excluded.intro,
    adult_confirmed_at=excluded.adult_confirmed_at,enabled=excluded.enabled;

  if not coalesce(p_enabled,true) then
    -- Opting out removes the profile from both suggestions and existing
    -- matches. No peer should retain a live relationship after the owner
    -- has withdrawn consent.
    update public.learning_circle_interests set status='withdrawn',matched_at=null
     where (requester_id=v_uid or recipient_id=v_uid) and status in ('pending','matched');
  end if;

  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
  values (v_uid,'learner','learning_circle.profile_saved','learning_circle_profile',v_uid,
          jsonb_build_object('city_code',lower(trim(p_city_code)),'enabled',coalesce(p_enabled,true),
                             'online_ok',coalesce(p_online_ok,false),'in_person_ok',coalesce(p_in_person_ok,false)));
  return json_build_object('saved',true,'enabled',coalesce(p_enabled,true));
end;
$$;

create or replace function public.list_learning_circle_candidates(p_limit int default 24)
returns table (
  peer_id uuid, display_alias text, city_label text, distance_band text,
  shared_topics text[], shared_languages text[],
  online_ok boolean, in_person_ok boolean, availability_summary text,
  intro text, score int
)
language plpgsql stable security definer set search_path=public as $$
declare v_uid uuid:=auth.uid(); v_me public.learning_circle_profiles%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.circle_feature_enabled() then raise exception 'FEATURE_DISABLED'; end if;
  select * into v_me from public.learning_circle_profiles where user_id=v_uid and enabled=true;
  if not found then raise exception 'CIRCLE_PROFILE_REQUIRED'; end if;

  return query
  with candidates as (
    select p.*,
      array(select x from unnest(p.topic_slugs) x where x=any(v_me.topic_slugs) order by x) as shared_t,
      array(select x from unnest(p.languages) x where x=any(v_me.languages) order by x) as shared_l
    from public.learning_circle_profiles p
    where public.circle_candidate_eligible(v_uid,p.user_id)
      and not exists (select 1 from public.learning_circle_interests i
        where i.requester_id=v_uid and i.recipient_id=p.user_id
          and i.status in ('pending','matched','declined','withdrawn'))
  )
  select c.user_id,c.display_alias,c.city_label,
         case when c.area_label is not null and v_me.area_label is not null
                    and lower(c.area_label)=lower(v_me.area_label)
              then 'same area' else 'same city' end,
         c.shared_t,c.shared_l,c.online_ok,c.in_person_ok,c.availability_summary,c.intro,
         (cardinality(c.shared_t)*5 + cardinality(c.shared_l)*2
          + case when c.in_person_ok and v_me.in_person_ok then 2 else 0 end
          + case when c.area_label is not null and v_me.area_label is not null
                       and lower(trim(c.area_label))=lower(trim(v_me.area_label))
                  then case when v_me.radius_km <= 10 then 6 else 2 end else 0 end)::int
    from candidates c
   where cardinality(c.shared_t)>0 and cardinality(c.shared_l)>0
   order by 11 desc,c.updated_at desc
   limit least(greatest(coalesce(p_limit,24),1),50);
end;
$$;

create or replace function public.express_learning_circle_interest(p_peer_id uuid)
returns json
language plpgsql security definer set search_path=public as $$
declare
  v_uid uuid:=auth.uid(); v_limit json; v_recip public.learning_circle_interests%rowtype;
  v_existing public.learning_circle_interests%rowtype;
  v_reciprocal boolean:=false; v_matched boolean:=false; v_id uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.circle_feature_enabled() then raise exception 'FEATURE_DISABLED'; end if;
  if p_peer_id=v_uid then raise exception 'CONFLICT'; end if;
  if p_peer_id is null then raise exception 'VALIDATION_FAILED'; end if;
  -- Lock both people in deterministic order. This closes the two races that
  -- otherwise leave mutual interests pending or create a new interest after
  -- either person opted out.
  perform pg_advisory_xact_lock(hashtextextended(
    'learning-circle-user:' || least(v_uid::text,p_peer_id::text),0));
  perform pg_advisory_xact_lock(hashtextextended(
    'learning-circle-user:' || greatest(v_uid::text,p_peer_id::text),0));
  if not exists (select 1 from public.learning_circle_profiles where user_id=v_uid and enabled=true)
     or not exists (select 1 from public.learning_circle_profiles where user_id=p_peer_id and enabled=true) then
    raise exception 'CIRCLE_PROFILE_REQUIRED';
  end if;
  if public.is_blocked_between(v_uid,p_peer_id) then raise exception 'BLOCKED'; end if;
  if not public.circle_candidate_eligible(v_uid,p_peer_id) then
    raise exception 'CANDIDATE_NOT_AVAILABLE';
  end if;
  select * into v_existing from public.learning_circle_interests
   where requester_id=v_uid and recipient_id=p_peer_id for update;
  if found and v_existing.status in ('declined','withdrawn') then
    raise exception 'CANDIDATE_NOT_AVAILABLE';
  end if;
  if found and v_existing.status='matched' then
    return json_build_object('matched',true);
  end if;
  select public.consume_rate_limit('learning_circle_interest',v_uid::text,30,86400) into v_limit;
  if coalesce((v_limit->>'allowed')::boolean,false) is false then raise exception 'RATE_LIMITED'; end if;

  select * into v_recip from public.learning_circle_interests
   where requester_id=p_peer_id and recipient_id=v_uid and status='pending' for update;
  v_reciprocal:=found;

  insert into public.learning_circle_interests(requester_id,recipient_id,status,matched_at)
  values (v_uid,p_peer_id,case when v_reciprocal then 'matched' else 'pending' end,
          case when v_reciprocal then now() else null end)
  on conflict (requester_id,recipient_id) do update set
    status=case when learning_circle_interests.status='matched' then 'matched'
                when v_reciprocal then 'matched' else 'pending' end,
    matched_at=case when learning_circle_interests.status='matched' then learning_circle_interests.matched_at
                    when v_reciprocal then now() else null end,
    updated_at=now()
  returning id,status='matched' into v_id,v_matched;

  if v_reciprocal and v_recip.id is not null then
    update public.learning_circle_interests set status='matched',matched_at=coalesce(matched_at,now())
     where id=v_recip.id;
    v_matched:=true;
  end if;

  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
  values (v_uid,'learner',case when v_matched then 'learning_circle.matched' else 'learning_circle.interest_sent' end,
          'learning_circle_interest',v_id,jsonb_build_object('peer_id',p_peer_id));
  return json_build_object('matched',v_matched);
end;
$$;

create or replace function public.decline_learning_circle_candidate(p_peer_id uuid)
returns void
language plpgsql security definer set search_path=public as $$
declare v_uid uuid:=auth.uid();
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.circle_feature_enabled() then raise exception 'FEATURE_DISABLED'; end if;
  if p_peer_id=v_uid then raise exception 'CONFLICT'; end if;
  if p_peer_id is null then raise exception 'VALIDATION_FAILED'; end if;
  perform pg_advisory_xact_lock(hashtextextended(
    'learning-circle-user:' || least(v_uid::text,p_peer_id::text),0));
  perform pg_advisory_xact_lock(hashtextextended(
    'learning-circle-user:' || greatest(v_uid::text,p_peer_id::text),0));
  if not exists (select 1 from public.learning_circle_profiles where user_id=v_uid and enabled=true)
     or not exists (select 1 from public.learning_circle_profiles where user_id=p_peer_id and enabled=true) then
    raise exception 'CIRCLE_PROFILE_REQUIRED';
  end if;
  insert into public.learning_circle_interests(requester_id,recipient_id,status)
  values (v_uid,p_peer_id,'declined')
  on conflict (requester_id,recipient_id) do update set status='declined',matched_at=null,updated_at=now();
  update public.learning_circle_interests set status='declined',matched_at=null
   where requester_id=p_peer_id and recipient_id=v_uid and status in ('pending','matched');
  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
  values (v_uid,'learner','learning_circle.candidate_declined','learning_circle_profile',p_peer_id,
          jsonb_build_object('peer_id',p_peer_id));
end;
$$;

create or replace function public.list_learning_circle_matches()
returns table (
  peer_id uuid, display_alias text, city_label text, distance_band text,
  shared_topics text[], shared_languages text[], online_ok boolean,
  in_person_ok boolean, availability_summary text, intro text, matched_at timestamptz
)
language plpgsql stable security definer set search_path=public as $$
declare v_uid uuid:=auth.uid(); v_me public.learning_circle_profiles%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.circle_feature_enabled() then raise exception 'FEATURE_DISABLED'; end if;
  select * into v_me from public.learning_circle_profiles where user_id=v_uid and enabled=true;
  if not found then return; end if;
  return query
  select p.user_id,p.display_alias,p.city_label,
         case when p.area_label is not null and v_me.area_label is not null
                   and lower(p.area_label)=lower(v_me.area_label)
              then 'same area' else 'same city' end,
         array(select x from unnest(p.topic_slugs) x where x=any(v_me.topic_slugs) order by x),
         array(select x from unnest(p.languages) x where x=any(v_me.languages) order by x),
         p.online_ok,p.in_person_ok,p.availability_summary,p.intro,
         greatest(i.matched_at,coalesce(r.matched_at,i.matched_at))
    from public.learning_circle_interests i
    join public.learning_circle_profiles p on p.user_id=i.recipient_id
    left join public.learning_circle_interests r
      on r.requester_id=i.recipient_id and r.recipient_id=i.requester_id
   where i.requester_id=v_uid and i.status='matched' and p.enabled=true
     and r.status='matched'
     and not public.is_blocked_between(v_uid,p.user_id)
   order by 11 desc;
end;
$$;

insert into public.feature_flags(
  key,enabled,description,label,category,risk_level,lifecycle,
  learner_enabled,mentor_enabled,anonymous_enabled,is_guardrail,is_connected
) values (
  'enableLearningCircles',false,
  'Adult learners may opt into coarse city/area matching by shared topic, language, mode and availability. No GPS, exact distance, contact reveal, direct messaging or public interest state.',
  'Nearby learning circles','growth','high','beta',null,false,false,true,true
) on conflict (key) do update set
  description=excluded.description,label=excluded.label,category=excluded.category,
  risk_level=excluded.risk_level,lifecycle=excluded.lifecycle,
  is_guardrail=excluded.is_guardrail,is_connected=excluded.is_connected;
