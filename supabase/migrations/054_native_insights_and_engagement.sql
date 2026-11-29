-- ═══════════════════════════════════════════════════════════════════════
-- 054 — NATIVE INSIGHTS + SAFE ENGAGEMENT FLAGS
--
-- Product analytics is first-party by default in the native deployment
-- profile. The ledger accepts only opaque identifiers and a bounded JSON
-- allowlist produced by the application analytics seam; no email, phone,
-- name, address, token or credential-like key is accepted.
-- ═══════════════════════════════════════════════════════════════════════

create table public.product_events (
  id            bigint generated always as identity primary key,
  event_name    text not null check (event_name ~ '^[a-z][a-z0-9_]{1,79}$'),
  actor_id      uuid references public.profiles(id) on delete set null,
  entity_type   text check (entity_type is null or entity_type ~ '^[a-z][a-z0-9_]{0,39}$'),
  entity_id     text check (entity_id is null or length(entity_id) between 1 and 160),
  properties    jsonb not null default '{}'::jsonb
                check (jsonb_typeof(properties) = 'object')
                check (octet_length(properties::text) <= 8192),
  environment   text not null check (environment in ('development','qa','production')),
  occurred_at   timestamptz not null default now()
);

create index idx_product_events_time on public.product_events(occurred_at desc);
create index idx_product_events_name_time on public.product_events(event_name, occurred_at desc);
create index idx_product_events_actor_time on public.product_events(actor_id, occurred_at desc)
  where actor_id is not null;

alter table public.product_events enable row level security;

create policy product_events_platform_read on public.product_events
  for select using (public.has_scope('platform'));

create or replace function public.record_product_event(
  p_event_name text,
  p_actor_id uuid default null,
  p_entity_type text default null,
  p_entity_id text default null,
  p_properties jsonb default '{}'::jsonb,
  p_environment text default 'production'
) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  v_id bigint;
  v_key text;
begin
  if coalesce(p_event_name, '') !~ '^[a-z][a-z0-9_]{1,79}$' then
    raise exception 'VALIDATION_FAILED: invalid analytics event name';
  end if;
  if p_environment not in ('development','qa','production') then
    raise exception 'VALIDATION_FAILED: invalid environment';
  end if;
  if jsonb_typeof(coalesce(p_properties, '{}'::jsonb)) <> 'object'
     or octet_length(coalesce(p_properties, '{}'::jsonb)::text) > 8192 then
    raise exception 'VALIDATION_FAILED: invalid analytics properties';
  end if;

  for v_key in select jsonb_object_keys(coalesce(p_properties, '{}'::jsonb)) loop
    if lower(v_key) ~ '(email|phone|full.?name|address|token|password|secret|otp|pan|account|storage.?path|url)' then
      raise exception 'ANALYTICS_PII_REFUSED';
    end if;
  end loop;

  insert into public.product_events (
    event_name, actor_id, entity_type, entity_id, properties, environment
  ) values (
    p_event_name, p_actor_id, nullif(trim(p_entity_type), ''),
    nullif(trim(p_entity_id), ''), coalesce(p_properties, '{}'::jsonb), p_environment
  ) returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.analytics_overview(p_days int default 30)
returns json
language plpgsql stable security definer set search_path = public as $$
declare
  v_days int := greatest(1, least(coalesce(p_days, 30), 365));
  v_since timestamptz;
  v_total bigint;
  v_unique bigint;
  v_by_event json;
  v_daily json;
begin
  perform public.require_scope('platform');
  v_since := now() - make_interval(days => v_days);

  select count(*), count(distinct actor_id) filter (where actor_id is not null)
    into v_total, v_unique
    from public.product_events where occurred_at >= v_since;

  select coalesce(json_agg(json_build_object('event_name', x.event_name, 'count', x.n)
                           order by x.n desc, x.event_name), '[]'::json)
    into v_by_event
    from (
      select event_name, count(*)::bigint n
        from public.product_events
       where occurred_at >= v_since
       group by event_name
    ) x;

  select coalesce(json_agg(json_build_object('day', x.day, 'count', x.n)
                           order by x.day), '[]'::json)
    into v_daily
    from (
      select occurred_at::date as "day", count(*)::bigint as n
        from public.product_events
       where occurred_at >= v_since
       group by occurred_at::date
    ) x;

  return json_build_object(
    'days', v_days,
    'total', coalesce(v_total, 0),
    'unique_actors', coalesce(v_unique, 0),
    'by_event', v_by_event,
    'daily', v_daily
  );
end;
$$;

revoke all on function public.record_product_event(text,uuid,text,text,jsonb,text) from public;
grant execute on function public.record_product_event(text,uuid,text,text,jsonb,text) to service_role;
revoke all on function public.analytics_overview(int) from public;
grant execute on function public.analytics_overview(int) to authenticated;

insert into public.feature_flags (
  key, enabled, description, label, category, risk_level, lifecycle,
  learner_enabled, mentor_enabled, anonymous_enabled, is_guardrail, is_connected
) values
  ('enableNativeAnalytics', true,
   'Write privacy-bounded product events to the first-party analytics ledger and expose aggregate platform reporting.',
   'First-party product analytics', 'operations', 'medium', 'active', null, null, null, true, true),
  ('enableAchievements', true,
   'Show private achievement badges derived from attendance, certificates, referrals and learning progress. No public leaderboard by default.',
   'Private learning achievements', 'growth', 'low', 'active', null, null, false, false, true),
  ('enableSmartNextSteps', true,
   'Show transparent next-step recommendations based on completed learning, interests and outstanding commitments.',
   'Adaptive next steps', 'learning', 'low', 'active', null, null, false, false, true),
  ('enableOfflineLearning', false,
   'Cache the public application shell and explicitly downloaded non-sensitive learning resources. Never caches payment, support, live-room or private recording responses.',
   'Low-connectivity learning mode', 'delivery', 'medium', 'beta', null, null, false, true, true)
on conflict (key) do update set
  description = excluded.description, label = excluded.label,
  category = excluded.category, risk_level = excluded.risk_level,
  lifecycle = excluded.lifecycle, is_guardrail = excluded.is_guardrail,
  is_connected = excluded.is_connected;
