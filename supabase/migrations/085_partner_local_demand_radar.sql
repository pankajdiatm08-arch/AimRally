-- ═══════════════════════════════════════════════════════════════════════
-- 085 — OPTIONAL LOCAL DEMAND RADAR FOR LEARNING PARTNERS
--
-- Learners already have mutual, adult-only Learning Circles. This adds the
-- supply-side equivalent without exposing any learner profile: a verified
-- Learning Partner privately opts into a coarse city, topics and languages,
-- then sees aggregate demand bands and open public-venue consulting requests.
-- No GPS, exact address, exact learner count or one-sided identity is returned.
-- ═══════════════════════════════════════════════════════════════════════

create table public.partner_local_discovery_preferences (
  partner_id          uuid primary key references public.profiles(id) on delete cascade,
  enabled             boolean not null default false,
  city_code           text not null check (city_code ~ '^[a-z0-9][a-z0-9_-]{1,39}$'),
  city_label          text not null check (length(trim(city_label)) between 2 and 80),
  area_label          text check (area_label is null or length(trim(area_label)) between 2 and 80),
  topic_slugs         text[] not null default '{}',
  languages           text[] not null default '{}',
  accepts_online      boolean not null default true,
  accepts_in_person   boolean not null default false,
  availability_note  text check (availability_note is null or length(trim(availability_note)) <= 240),
  consented_at        timestamptz not null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint partner_local_at_least_one_mode check (accepts_online or accepts_in_person),
  constraint partner_local_topics_bounded check (cardinality(topic_slugs) between 1 and 20),
  constraint partner_local_languages_bounded check (cardinality(languages) between 1 and 12)
);

create trigger trg_touch_partner_local_preferences
before update on public.partner_local_discovery_preferences
for each row execute function public.touch_updated_at();

alter table public.partner_local_discovery_preferences enable row level security;

create policy partner_local_preferences_owner_read
on public.partner_local_discovery_preferences for select
using (partner_id = auth.uid());

-- RPC-only writes keep verification, consent and rate limits in one place.
create policy partner_local_preferences_no_direct_insert
on public.partner_local_discovery_preferences for insert with check (false);
create policy partner_local_preferences_no_direct_update
on public.partner_local_discovery_preferences for update using (false);
create policy partner_local_preferences_no_direct_delete
on public.partner_local_discovery_preferences for delete using (false);

create or replace function public.upsert_partner_local_discovery(
  p_enabled boolean,
  p_city_code text,
  p_city_label text,
  p_area_label text,
  p_topic_slugs text[],
  p_languages text[],
  p_accepts_online boolean,
  p_accepts_in_person boolean,
  p_availability_note text,
  p_consent boolean
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_topics text[];
  v_languages text[];
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.is_verified_mentor(v_uid) then raise exception 'VERIFICATION_REQUIRED'; end if;
  if not exists (
    select 1 from public.feature_flags_for_current_user('mentor')
     where key = 'enableNearbyPartnerDiscovery' and enabled
  ) then raise exception 'FEATURE_DISABLED'; end if;
  if not coalesce(p_consent,false) then raise exception 'CONSENT_REQUIRED'; end if;

  if p_city_code is null or lower(trim(p_city_code)) !~ '^[a-z0-9][a-z0-9_-]{1,39}$' then
    raise exception 'VALIDATION_FAILED';
  end if;
  if length(trim(coalesce(p_city_label,''))) not between 2 and 80 then raise exception 'VALIDATION_FAILED'; end if;
  if p_area_label is not null and length(trim(p_area_label)) not between 2 and 80 then raise exception 'VALIDATION_FAILED'; end if;
  if not coalesce(p_accepts_online,false) and not coalesce(p_accepts_in_person,false) then raise exception 'VALIDATION_FAILED'; end if;
  if public.offline_text_flagged(concat_ws(E'\n',p_city_label,p_area_label,p_availability_note)) then
    raise exception 'CONTACT_DETAILS_NOT_ALLOWED';
  end if;

  select coalesce(array_agg(distinct lower(trim(x)) order by lower(trim(x))), '{}')
    into v_topics
    from unnest(coalesce(p_topic_slugs,'{}')) x
   where lower(trim(x)) ~ '^[a-z0-9][a-z0-9_-]{1,79}$';
  select coalesce(array_agg(distinct lower(trim(x)) order by lower(trim(x))), '{}')
    into v_languages
    from unnest(coalesce(p_languages,'{}')) x
   where length(trim(x)) between 2 and 40;

  if cardinality(v_topics) not between 1 and 20 or cardinality(v_languages) not between 1 and 12 then
    raise exception 'VALIDATION_FAILED';
  end if;

  perform public.consume_rate_limit('partner_local_preferences',v_uid::text,20,86400);

  insert into public.partner_local_discovery_preferences(
    partner_id,enabled,city_code,city_label,area_label,topic_slugs,languages,
    accepts_online,accepts_in_person,availability_note,consented_at
  ) values (
    v_uid,coalesce(p_enabled,false),lower(trim(p_city_code)),trim(p_city_label),nullif(trim(p_area_label),''),
    v_topics,v_languages,coalesce(p_accepts_online,false),coalesce(p_accepts_in_person,false),
    nullif(trim(p_availability_note),''),now()
  )
  on conflict (partner_id) do update set
    enabled=excluded.enabled,city_code=excluded.city_code,city_label=excluded.city_label,
    area_label=excluded.area_label,topic_slugs=excluded.topic_slugs,languages=excluded.languages,
    accepts_online=excluded.accepts_online,accepts_in_person=excluded.accepts_in_person,
    availability_note=excluded.availability_note,consented_at=excluded.consented_at,updated_at=now();

  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
  values (v_uid,'mentor','partner.local_discovery_updated','partner_local_discovery',v_uid::text,
    jsonb_build_object('enabled',coalesce(p_enabled,false),'city_code',lower(trim(p_city_code)),
      'topics',cardinality(v_topics),'languages',cardinality(v_languages),
      'accepts_online',coalesce(p_accepts_online,false),'accepts_in_person',coalesce(p_accepts_in_person,false)));

  return json_build_object('updated',true,'enabled',coalesce(p_enabled,false));
end;
$$;

create or replace function public.partner_local_demand_radar(p_limit int default 24)
returns table(
  kind text,
  entity_id text,
  title text,
  subtitle text,
  href text,
  demand_band text,
  rank_reasons text[],
  starts_at timestamptz
)
language plpgsql stable security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_pref public.partner_local_discovery_preferences%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.is_verified_mentor(v_uid) then raise exception 'VERIFICATION_REQUIRED'; end if;
  if not exists (
    select 1 from public.feature_flags_for_current_user('mentor')
     where key = 'enableNearbyPartnerDiscovery' and enabled
  ) then raise exception 'FEATURE_DISABLED'; end if;

  select * into v_pref from public.partner_local_discovery_preferences where partner_id=v_uid;
  if v_pref.partner_id is null or not v_pref.enabled then return; end if;

  return query
  with offline_rows as (
    select
      'offline_consulting'::text kind,
      r.id::text entity_id,
      r.title,
      trim(r.city_label || coalesce(' · '||r.area_label,'')) || ' · ' || r.capacity || ' seats' subtitle,
      '/offline-consulting/'||r.id::text href,
      case when r.capacity >= 10 then '10+' when r.capacity >= 6 then '6–10' else '1–5' end demand_band,
      array_remove(array[
        'open public-venue consulting request in your city',
        case when r.preferred_partner_id=v_uid then 'the learner invited you directly' end,
        case when r.area_label is not null and v_pref.area_label is not null and lower(r.area_label)=lower(v_pref.area_label) then 'same coarse area' end
      ],null)::text[] rank_reasons,
      r.starts_at
    from public.offline_consulting_requests r
    where v_pref.accepts_in_person
      and r.status='open' and r.starts_at>now()
      and r.city_code=v_pref.city_code
      and (r.preferred_partner_id is null or r.preferred_partner_id=v_uid)
      and (r.visibility='verified_partners' or r.preferred_partner_id=v_uid)
  ), circle_rows as (
    select
      'aggregate_learning_demand'::text kind,
      encode(digest(v_pref.city_code||':'||topic.topic_slug||':'||lang.language,'sha256'),'hex') entity_id,
      coalesce(t.label,topic.topic_slug) title,
      v_pref.city_label || ' · ' || lang.language subtitle,
      '/mentor/local-opportunities'::text href,
      case when count(distinct p.user_id)>=11 then '10+' when count(distinct p.user_id)>=6 then '6–10' else '3–5' end demand_band,
      array[
        'at least three opted-in adult learners share this coarse city, topic and language',
        case when v_pref.accepts_in_person and bool_or(p.in_person_ok) then 'in-person demand is available' else 'online demand is available' end,
        'learner identities and exact counts are intentionally hidden'
      ]::text[] rank_reasons,
      null::timestamptz starts_at
    from public.learning_circle_profiles p
    cross join lateral unnest(p.topic_slugs) as topic(topic_slug)
    cross join lateral unnest(p.languages) as lang(language)
    left join public.topics t on t.slug=topic.topic_slug and t.status='active'
    where p.enabled and p.city_code=v_pref.city_code
      and topic.topic_slug=any(v_pref.topic_slugs)
      and lower(lang.language)=any(v_pref.languages)
      and ((v_pref.accepts_in_person and p.in_person_ok)
        or (v_pref.accepts_online and p.online_ok))
    group by topic.topic_slug,lang.language,t.label
    having count(distinct p.user_id)>=3
  )
  select * from (
    select * from offline_rows
    union all
    select * from circle_rows
  ) x
  order by (starts_at is null), starts_at nulls last, title
  limit greatest(1,least(coalesce(p_limit,24),50));
end;
$$;

revoke all on function public.upsert_partner_local_discovery(boolean,text,text,text,text[],text[],boolean,boolean,text,boolean) from public;
revoke all on function public.partner_local_demand_radar(int) from public;
grant execute on function public.upsert_partner_local_discovery(boolean,text,text,text,text[],text[],boolean,boolean,text,boolean) to authenticated;
grant execute on function public.partner_local_demand_radar(int) to authenticated;
