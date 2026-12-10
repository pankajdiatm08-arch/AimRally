-- 309 — HYBRID LIVE-PROVIDER ROUTING AND FREE-TIER GUARD
--
-- Extends the existing live_room and 086 media-budget seams. It does not
-- replace Razorpay, attendance, escrow or room-opening leases.

insert into public.feature_flags (
  key, enabled, label, description, category, risk_level, lifecycle,
  rollout, learner_enabled, mentor_enabled, anonymous_enabled,
  is_guardrail, is_connected, parent_key
) values
  ('enableDailyLiveVideo', false, 'Daily live classroom',
   'Permit the Daily.co provider in the paid-class live video fallback chain.',
   'delivery', 'high', 'beta', 'none', null, null, false, true, true,
   'enableLiveSessions'),
  ('enable100msLiveVideo', false, '100ms live classroom',
   'Permit the 100ms provider in the paid-class live video fallback chain.',
   'delivery', 'high', 'beta', 'none', null, null, false, true, true,
    'enableLiveSessions'),
    ('enableLiveKitVideo', false, 'LiveKit live classroom',
    'Permit the LiveKit provider as the first paid-class live video option.',
    'delivery', 'high', 'beta', 'none', null, null, false, true, true,
    'enableLiveSessions'),
    ('enableZegoLiveVideo', false, 'ZEGOCLOUD live classroom',
    'Permit ZEGOCLOUD as a paid-class live video fallback option.',
    'delivery', 'high', 'beta', 'none', null, null, false, true, true,
    'enableLiveSessions')
on conflict (key) do update set
  label = excluded.label,
  description = excluded.description,
  category = excluded.category,
  risk_level = excluded.risk_level,
  lifecycle = excluded.lifecycle,
  is_guardrail = excluded.is_guardrail,
  is_connected = excluded.is_connected,
  parent_key = excluded.parent_key;

create table if not exists public.live_provider_usage_reservations (
  id                  uuid primary key default gen_random_uuid(),
  session_id          uuid not null references public.sessions(id) on delete cascade,
  provider            text not null check (provider in (
    'cloudflare_realtimekit', 'daily', 'hundred_ms'
  )),
  period_key          text not null,
  reserved_minutes    integer not null check (reserved_minutes >= 0),
  actual_minutes      integer not null default 0 check (actual_minutes >= 0),
  created_at          timestamptz not null default now(),
  reconciled_at       timestamptz,
  unique (session_id, provider)
);

create index if not exists idx_live_provider_usage_period
  on public.live_provider_usage_reservations(provider, period_key);

alter table public.live_provider_usage_reservations
  drop constraint if exists live_provider_usage_reservations_provider_check;
alter table public.live_provider_usage_reservations
  add constraint live_provider_usage_reservations_provider_check
  check (provider in (
    'cloudflare_realtimekit', 'daily', 'hundred_ms', 'livekit', 'zego'
  ));

alter table public.live_rooms drop constraint if exists live_rooms_provider_check;
alter table public.live_rooms add constraint live_rooms_provider_check
  check (provider in (
    'mock', 'jitsi', 'hundred_ms', 'daily', 'cloudflare_realtimekit',
    'livekit', 'zego', 'external'
  ));

alter table public.live_provider_usage_reservations enable row level security;
drop policy if exists live_provider_usage_platform_read
  on public.live_provider_usage_reservations;
create policy live_provider_usage_platform_read
on public.live_provider_usage_reservations for select
using (public.has_scope('platform'));

revoke all on public.live_provider_usage_reservations from public, anon, authenticated;

create or replace function public.reserve_live_provider_capacity(
  p_session_id uuid,
  p_provider text
) returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_session public.sessions%rowtype;
  v_period text;
  v_reserved integer;
  v_used integer;
  v_existing public.live_provider_usage_reservations%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select * into v_session from public.sessions where id = p_session_id for update;
  if v_session.id is null then raise exception 'NOT_FOUND'; end if;
  if v_session.mentor_id <> v_uid then raise exception 'FORBIDDEN'; end if;
  if v_session.price_paise <= 0 then raise exception 'VALIDATION_FAILED'; end if;
  if p_provider not in ('livekit', 'zego', 'cloudflare_realtimekit', 'daily', 'hundred_ms') then
    raise exception 'VALIDATION_FAILED';
  end if;

  v_reserved := v_session.capacity * v_session.duration_minutes;
  v_period := case
    when p_provider = 'hundred_ms' then 'lifetime'
    else to_char(now() at time zone 'UTC', 'YYYY-MM')
  end;

  perform pg_advisory_xact_lock(hashtext('live-provider-capacity:' || p_provider || ':' || v_period));

  select * into v_existing
    from public.live_provider_usage_reservations
   where session_id = p_session_id and provider = p_provider;
  if v_existing.id is not null then
    return json_build_object(
      'reserved', true, 'provider', p_provider, 'period_key', v_period,
      'reserved_minutes', v_existing.reserved_minutes,
      'actual_minutes', v_existing.actual_minutes
    );
  end if;

  select coalesce(sum(reserved_minutes), 0) into v_used
    from public.live_provider_usage_reservations
   where provider = p_provider and period_key = v_period;

  if v_used + v_reserved > 9000 then
    return json_build_object(
      'reserved', false, 'provider', p_provider, 'period_key', v_period,
      'reserved_minutes', v_reserved, 'used_minutes', v_used,
      'remaining_minutes', greatest(9000 - v_used, 0), 'reason', 'provider_capacity_full'
    );
  end if;

  insert into public.live_provider_usage_reservations(
    session_id, provider, period_key, reserved_minutes
  ) values (
    p_session_id, p_provider, v_period, v_reserved
  );

  return json_build_object(
    'reserved', true, 'provider', p_provider, 'period_key', v_period,
    'reserved_minutes', v_reserved, 'used_minutes', v_used + v_reserved,
    'remaining_minutes', 9000 - v_used - v_reserved
  );
end;
$$;

create or replace function public.release_live_provider_capacity(
  p_session_id uuid,
  p_provider text
) returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_session public.sessions%rowtype;
  v_row public.live_provider_usage_reservations%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  select * into v_session from public.sessions where id = p_session_id for update;
  if v_session.id is null then raise exception 'NOT_FOUND'; end if;
  if v_session.mentor_id <> v_uid then raise exception 'FORBIDDEN'; end if;

  delete from public.live_provider_usage_reservations
   where session_id = p_session_id and provider = p_provider
  returning * into v_row;
  if v_row.id is null then
    return json_build_object('released', false);
  end if;
  return json_build_object(
    'released', true, 'provider', p_provider,
    'period_key', v_row.period_key, 'reserved_minutes', v_row.reserved_minutes
  );
end;
$$;

create or replace function public.reconcile_live_provider_usage(
  p_session_id uuid
) returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_session public.sessions%rowtype;
  v_actual bigint := 0;
  v_row public.live_provider_usage_reservations%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  select * into v_session from public.sessions where id = p_session_id for update;
  if v_session.id is null then raise exception 'NOT_FOUND'; end if;
  if v_session.mentor_id <> v_uid then raise exception 'FORBIDDEN'; end if;

  select coalesce(ceil(sum(seconds_present::numeric) / 60.0), 0)::bigint
    into v_actual
    from public.live_attendance
   where session_id = p_session_id;

  select * into v_row
    from public.live_provider_usage_reservations
   where session_id = p_session_id
   order by created_at desc limit 1
   for update;

  if v_row.id is not null then
    update public.live_provider_usage_reservations
       set actual_minutes = least(v_row.reserved_minutes, v_actual::integer),
           reserved_minutes = least(v_row.reserved_minutes, v_actual::integer),
           reconciled_at = now()
     where id = v_row.id;
  end if;

  return json_build_object(
    'reconciled', v_row.id is not null,
    'actual_minutes', v_actual,
    'reserved_minutes', case when v_row.id is null then 0 else
      least(v_row.reserved_minutes, v_actual::integer) end
  );
end;
$$;

-- External Google Meet / Zoom handoff belongs only to free classes.
-- Existing migration 293/302 RPCs remain the sole implementation; these
-- triggers enforce the price invariant even for direct SQL or a future API.
create or replace function public.assert_free_external_delivery()
returns trigger
language plpgsql set search_path = public
as $$
declare v_price integer;
begin
  select price_paise into v_price from public.sessions where id = new.session_id;
  if v_price is null then raise exception 'NOT_FOUND'; end if;
  if v_price <> 0 then raise exception 'PAID_CLASS_EXTERNAL_NOT_ALLOWED'; end if;
  return new;
end;
$$;

drop trigger if exists trg_assert_free_external_delivery on public.session_external_deliveries;
create trigger trg_assert_free_external_delivery
before insert or update on public.session_external_deliveries
for each row execute function public.assert_free_external_delivery();

create or replace function public.assert_free_external_live_room()
returns trigger
language plpgsql set search_path = public
as $$
declare v_price integer;
begin
  if new.provider = 'external' then
    select price_paise into v_price from public.sessions where id = new.session_id;
    if v_price is null then raise exception 'NOT_FOUND'; end if;
    if v_price <> 0 then raise exception 'PAID_CLASS_EXTERNAL_NOT_ALLOWED'; end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_assert_free_external_live_room on public.live_rooms;
create trigger trg_assert_free_external_live_room
before insert or update of provider on public.live_rooms
for each row execute function public.assert_free_external_live_room();

create or replace function public.assert_session_price_has_no_external_delivery()
returns trigger
language plpgsql set search_path = public
as $$
begin
  if new.price_paise <> 0 and exists (
    select 1 from public.session_external_deliveries d where d.session_id = new.id
  ) then
    raise exception 'PAID_CLASS_EXTERNAL_NOT_ALLOWED';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_assert_session_price_has_no_external_delivery on public.sessions;
create trigger trg_assert_session_price_has_no_external_delivery
before update of price_paise on public.sessions
for each row execute function public.assert_session_price_has_no_external_delivery();

create or replace function public.reconcile_live_provider_usage_on_close()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_seconds bigint := 0;
  v_actual integer := 0;
  v_row public.live_provider_usage_reservations%rowtype;
begin
  if old.closed_at is not null or new.closed_at is null then
    return new;
  end if;

  select coalesce(sum(seconds_present), 0)::bigint
    into v_seconds
    from public.live_attendance
   where session_id = new.session_id;
  v_actual := least(greatest(ceil(v_seconds::numeric / 60.0)::integer, 0), 480);

  select * into v_row
    from public.live_provider_usage_reservations
   where session_id = new.session_id
   order by created_at desc
   limit 1
   for update;

  if v_row.id is not null then
    update public.live_provider_usage_reservations
       set actual_minutes = least(v_row.reserved_minutes, v_actual),
           reserved_minutes = least(v_row.reserved_minutes, v_actual),
           reconciled_at = now()
     where id = v_row.id;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_reconcile_live_provider_usage_on_close on public.live_rooms;
create trigger trg_reconcile_live_provider_usage_on_close
after update of closed_at on public.live_rooms
for each row execute function public.reconcile_live_provider_usage_on_close();

create or replace function public.expire_live_rooms()
returns table(session_id uuid, provider text, room_ref text)
language plpgsql security definer set search_path = public
as $$
declare
  v_room record;
  v_required_seconds integer;
begin
  if auth.uid() is not null or coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'FORBIDDEN';
  end if;

  for v_room in
    select lr.session_id, lr.provider, lr.room_ref, s.duration_minutes
      from public.live_rooms lr
      join public.sessions s on s.id = lr.session_id
     where lr.opened_at is not null
       and lr.closed_at is null
       and lr.provider <> 'external'
       and now() >= s.scheduled_at + make_interval(mins => s.duration_minutes + 5)
     order by s.scheduled_at
     for update of lr skip locked
  loop
    update public.live_rooms
       set closed_at = now()
     where live_rooms.session_id = v_room.session_id
       and live_rooms.closed_at is null;

    v_required_seconds := (v_room.duration_minutes * 60 * 5000) / 10000;
    update public.session_participants sp
       set attended = true,
           joined_at = coalesce(sp.joined_at, la.first_joined_at)
      from public.live_attendance la
     where la.session_id = sp.session_id
       and la.user_id = sp.user_id
       and sp.session_id = v_room.session_id
       and la.seconds_present >= v_required_seconds
       and sp.attended = false;

    insert into public.audit_log(actor_id, actor_role, action, entity_type, entity_id, metadata)
    values (null, 'system', 'session.live_room_auto_closed', 'live_room', v_room.session_id::text,
      jsonb_build_object('provider', v_room.provider, 'reason', 'scheduled_end_plus_grace'));

    session_id := v_room.session_id;
    provider := v_room.provider;
    room_ref := v_room.room_ref;
    return next;
  end loop;
end;
$$;

revoke all on function public.assert_free_external_delivery() from public, anon, authenticated;
revoke all on function public.assert_free_external_live_room() from public, anon, authenticated;
revoke all on function public.assert_session_price_has_no_external_delivery() from public, anon, authenticated;
revoke all on function public.reconcile_live_provider_usage_on_close() from public, anon, authenticated;
revoke all on function public.expire_live_rooms() from public, anon, authenticated;
grant execute on function public.expire_live_rooms() to service_role;
