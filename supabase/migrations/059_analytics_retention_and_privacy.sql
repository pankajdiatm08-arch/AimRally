-- ═══════════════════════════════════════════════════════════════════════
-- 059 — FIRST-PARTY ANALYTICS RETENTION + DATABASE PRIVACY BACKSTOP
--
-- The application already allowlists analytics properties. This migration
-- adds the independent database backstop that the first-party ledger needs:
-- scalar-only properties, value-level PII refusal, bounded retention and a
-- service-role purge. A direct RPC caller therefore cannot bypass the same
-- privacy contract the TypeScript seam enforces.
-- ═══════════════════════════════════════════════════════════════════════

create table public.analytics_settings (
  id              smallint primary key default 1 check (id = 1),
  retention_days  int not null default 365 check (retention_days between 30 and 730),
  updated_by      uuid references public.profiles(id) on delete set null,
  updated_at      timestamptz not null default now()
);

insert into public.analytics_settings (id, retention_days)
values (1, 365)
on conflict (id) do nothing;

alter table public.analytics_settings enable row level security;

create policy analytics_settings_platform_read on public.analytics_settings
  for select using (public.has_scope('platform'));

-- Changes go through the audited RPC below; direct mutations remain denied.

create or replace function public.set_analytics_retention(
  p_retention_days int,
  p_reason text
) returns int
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
begin
  perform public.require_scope('platform');
  if p_retention_days is null or p_retention_days not between 30 and 730 then
    raise exception 'VALIDATION_FAILED: retention must be between 30 and 730 days';
  end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then
    raise exception 'REASON_REQUIRED';
  end if;

  insert into public.analytics_settings (id, retention_days, updated_by, updated_at)
  values (1, p_retention_days, v_uid, now())
  on conflict (id) do update set
    retention_days = excluded.retention_days,
    updated_by = excluded.updated_by,
    updated_at = excluded.updated_at;

  insert into public.audit_log (
    actor_id, actor_role, action, entity_type, entity_id, reason, metadata
  ) values (
    v_uid, 'admin', 'analytics.retention_changed', 'analytics_settings', '1',
    trim(p_reason), jsonb_build_object('retention_days', p_retention_days)
  );

  return p_retention_days;
end;
$$;

-- Replace the 054 function. The application check is the first line of
-- defence; this function is the authority for callers that reach Postgres
-- directly through the service role.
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
  v_value jsonb;
  v_text text;
  v_entity_id text := nullif(trim(p_entity_id), '');
begin
  if coalesce(p_event_name, '') !~ '^[a-z][a-z0-9_]{1,79}$' then
    raise exception 'VALIDATION_FAILED: invalid analytics event name';
  end if;
  if p_environment not in ('development','qa','production') then
    raise exception 'VALIDATION_FAILED: invalid environment';
  end if;
  if p_entity_type is not null and trim(p_entity_type) !~ '^[a-z][a-z0-9_]{0,39}$' then
    raise exception 'VALIDATION_FAILED: invalid analytics entity type';
  end if;
  if v_entity_id is not null
     and v_entity_id !~ '^[A-Za-z0-9][A-Za-z0-9:_-]{0,159}$' then
    raise exception 'ANALYTICS_PII_REFUSED';
  end if;
  if jsonb_typeof(coalesce(p_properties, '{}'::jsonb)) <> 'object'
     or octet_length(coalesce(p_properties, '{}'::jsonb)::text) > 8192 then
    raise exception 'VALIDATION_FAILED: invalid analytics properties';
  end if;

  for v_key, v_value in
    select key, value from jsonb_each(coalesce(p_properties, '{}'::jsonb))
  loop
    if lower(v_key) ~ '(email|phone|full.?name|(^|_)name($|_)|address|token|password|secret|otp|pan|account|storage.?path|(^|_)path($|_)|url|message|body|query|document|file)' then
      raise exception 'ANALYTICS_PII_REFUSED';
    end if;

    if jsonb_typeof(v_value) not in ('string', 'number', 'boolean', 'null') then
      raise exception 'ANALYTICS_PII_REFUSED';
    end if;

    if jsonb_typeof(v_value) = 'string' then
      v_text := trim(both '"' from v_value::text);
      -- UUIDs are the intended opaque identifier and must not be mistaken
      -- for phone-like digit/hyphen strings.
      if v_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        continue;
      end if;
      if v_text ~* '[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}'
         or v_text ~ '(\+?[0-9][0-9[:space:]().-]{7,}[0-9])'
         or v_text ~* '(-----BEGIN [A-Z ]*PRIVATE KEY-----|postgres(ql)?://|mysql://|mongodb(\+srv)?://|redis://|https?://|api[_ -]?key|bearer[[:space:]]+[A-Za-z0-9._~-]+)' then
        raise exception 'ANALYTICS_PII_REFUSED';
      end if;
    end if;
  end loop;

  insert into public.product_events (
    event_name, actor_id, entity_type, entity_id, properties, environment
  ) values (
    p_event_name, p_actor_id, nullif(trim(p_entity_type), ''),
    v_entity_id, coalesce(p_properties, '{}'::jsonb), p_environment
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
  v_retention int;
begin
  perform public.require_scope('platform');
  v_since := now() - make_interval(days => v_days);

  select retention_days into v_retention
    from public.analytics_settings where id = 1;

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
    'retention_days', coalesce(v_retention, 365),
    'total', coalesce(v_total, 0),
    'unique_actors', coalesce(v_unique, 0),
    'by_event', v_by_event,
    'daily', v_daily
  );
end;
$$;

create or replace function public.purge_product_events()
returns int
language plpgsql security definer set search_path = public as $$
declare
  v_retention int;
  v_deleted int;
begin
  select retention_days into v_retention
    from public.analytics_settings where id = 1;
  if v_retention is null then
    raise exception 'INTERNAL_ERROR: analytics settings missing';
  end if;

  delete from public.product_events
   where occurred_at < now() - make_interval(days => v_retention);
  get diagnostics v_deleted = row_count;

  if v_deleted > 0 then
    insert into public.audit_log (
      actor_id, actor_role, action, entity_type, entity_id, metadata
    ) values (
      null, 'service', 'analytics.retention_purged', 'product_events', null,
      jsonb_build_object('deleted', v_deleted, 'retention_days', v_retention)
    );
  end if;

  return v_deleted;
end;
$$;

revoke all on function public.set_analytics_retention(int,text) from public;
grant execute on function public.set_analytics_retention(int,text) to authenticated;
revoke all on function public.record_product_event(text,uuid,text,text,jsonb,text) from public;
grant execute on function public.record_product_event(text,uuid,text,text,jsonb,text) to service_role;
revoke all on function public.purge_product_events() from public;
grant execute on function public.purge_product_events() to service_role;
