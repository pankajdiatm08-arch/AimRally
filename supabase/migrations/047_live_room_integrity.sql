-- ═══════════════════════════════════════════════════════════════════════
--  047 — LIVE-ROOM INTEGRITY
--
--  Closes four trust holes found during the independent recheck:
--    1. attendance/chat/pulse could be written while no room was open;
--    2. terminal sessions could acquire an open room;
--    3. two concurrent opens could create two external provider rooms;
--    4. `zoom` was admitted by the database although no provider existed.
--
--  External calls cannot run inside Postgres. A short-lived lease is the
--  transaction boundary: one caller reserves, calls the provider, then
--  finalises. Every other caller sees `opening` and performs no external
--  call. Stale leases can be reclaimed after two minutes.
-- ═══════════════════════════════════════════════════════════════════════

alter table public.live_rooms drop constraint if exists live_rooms_provider_check;
alter table public.live_rooms add constraint live_rooms_provider_check
  check (provider in ('mock', 'jitsi', 'hundred_ms', 'daily'));

create table public.live_room_open_leases (
  session_id   uuid primary key references public.sessions(id) on delete cascade,
  token        uuid not null default gen_random_uuid(),
  claimed_by   uuid not null references public.profiles(id) on delete cascade,
  expires_at   timestamptz not null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

alter table public.live_room_open_leases enable row level security;

-- The route uses the RPCs below. This read policy is only for operational
-- visibility and keeps the verifier honest; there is deliberately no direct
-- INSERT/UPDATE/DELETE policy.
create policy live_room_open_leases_mentor_read
on public.live_room_open_leases for select
using (
  exists (
    select 1 from public.sessions s
     where s.id = session_id and s.mentor_id = auth.uid()
  )
);

/** Reserve the one external-provider call for this session. */
create or replace function public.reserve_live_room_open(
  p_session_id uuid,
  p_lease_seconds int default 120
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_session public.sessions%rowtype;
  v_room public.live_rooms%rowtype;
  v_lease public.live_room_open_leases%rowtype;
  v_token uuid := gen_random_uuid();
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select * into v_session
    from public.sessions
   where id = p_session_id
   for update;

  if v_session is null then raise exception 'NOT_FOUND'; end if;
  if v_session.mentor_id <> v_uid then raise exception 'FORBIDDEN'; end if;
  if v_session.status not in ('scheduled', 'confirmed', 'live') then
    raise exception 'SESSION_CLOSED';
  end if;

  select * into v_room
    from public.live_rooms
   where session_id = p_session_id
   for update;

  -- Re-opening an existing room never calls a provider again. This is both
  -- the ordinary double-click path and the recovery path after a page crash.
  if v_room.session_id is not null then
    update public.live_rooms
       set opened_at = coalesce(opened_at, now()),
           closed_at = null
     where session_id = p_session_id;

    if v_session.status in ('scheduled', 'confirmed') then
      update public.sessions
         set status = 'live', updated_at = now(),
             mentor_joined_at = coalesce(mentor_joined_at, now())
       where id = p_session_id;
    end if;

    insert into public.live_attendance (session_id, user_id)
    values (p_session_id, v_uid)
    on conflict (session_id, user_id) do update set last_seen_at = now();

    delete from public.live_room_open_leases where session_id = p_session_id;

    return json_build_object(
      'state', 'existing',
      'provider', v_room.provider,
      'room_ref', v_room.room_ref
    );
  end if;

  select * into v_lease
    from public.live_room_open_leases
   where session_id = p_session_id
   for update;

  if v_lease.session_id is not null and v_lease.expires_at > now() then
    return json_build_object('state', 'opening');
  end if;

  insert into public.live_room_open_leases (
    session_id, token, claimed_by, expires_at, created_at, updated_at
  ) values (
    p_session_id, v_token, v_uid,
    now() + make_interval(secs => greatest(30, least(coalesce(p_lease_seconds, 120), 300))),
    now(), now()
  )
  on conflict (session_id) do update
    set token = excluded.token,
        claimed_by = excluded.claimed_by,
        expires_at = excluded.expires_at,
        updated_at = now();

  return json_build_object('state', 'reserved', 'token', v_token);
end;
$$;

/** Persist the provider result only for the caller that owns the lease. */
create or replace function public.finalize_live_room_open(
  p_session_id uuid,
  p_token uuid,
  p_provider text,
  p_room_ref text
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_session public.sessions%rowtype;
  v_lease public.live_room_open_leases%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if p_provider not in ('mock', 'jitsi', 'hundred_ms', 'daily') then
    raise exception 'VALIDATION_FAILED';
  end if;
  if coalesce(trim(p_room_ref), '') = '' then raise exception 'VALIDATION_FAILED'; end if;

  select * into v_session
    from public.sessions
   where id = p_session_id
   for update;

  if v_session is null then raise exception 'NOT_FOUND'; end if;
  if v_session.mentor_id <> v_uid then raise exception 'FORBIDDEN'; end if;
  if v_session.status not in ('scheduled', 'confirmed', 'live') then
    raise exception 'SESSION_CLOSED';
  end if;

  select * into v_lease
    from public.live_room_open_leases
   where session_id = p_session_id
   for update;

  if v_lease.session_id is null
     or v_lease.token <> p_token
     or v_lease.claimed_by <> v_uid
     or v_lease.expires_at <= now() then
    raise exception 'ROOM_OPENING';
  end if;

  insert into public.live_rooms (session_id, provider, room_ref, opened_at, closed_at)
  values (p_session_id, p_provider, p_room_ref, now(), null)
  on conflict (session_id) do update
    set provider = excluded.provider,
        room_ref = excluded.room_ref,
        opened_at = coalesce(public.live_rooms.opened_at, excluded.opened_at),
        closed_at = null;

  if v_session.status in ('scheduled', 'confirmed') then
    update public.sessions
       set status = 'live', updated_at = now(),
           mentor_joined_at = coalesce(mentor_joined_at, now())
     where id = p_session_id;
  end if;

  insert into public.live_attendance (session_id, user_id)
  values (p_session_id, v_uid)
  on conflict (session_id, user_id) do update set last_seen_at = now();

  delete from public.live_room_open_leases
   where session_id = p_session_id and token = p_token;

  return json_build_object('session_id', p_session_id, 'opened', true);
end;
$$;

/** Release a failed provider attempt without touching another caller's lease. */
create or replace function public.release_live_room_open(
  p_session_id uuid,
  p_token uuid
) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not exists (
    select 1 from public.sessions where id = p_session_id and mentor_id = v_uid
  ) then
    raise exception 'FORBIDDEN';
  end if;

  delete from public.live_room_open_leases
   where session_id = p_session_id
     and token = p_token
     and claimed_by = v_uid;
end;
$$;

-- Keep the legacy RPC safe for existing callers and tests. The application
-- route now uses reserve/finalise, but a direct RPC call must still refuse a
-- terminal class rather than opening the room first and discovering later.
create or replace function public.open_live_room(
  p_session_id uuid, p_provider text, p_room_ref text
) returns json
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_session public.sessions%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select * into v_session from public.sessions where id = p_session_id for update;
  if v_session is null then raise exception 'NOT_FOUND'; end if;
  if v_session.mentor_id <> v_uid then raise exception 'FORBIDDEN'; end if;
  if v_session.status not in ('scheduled', 'confirmed', 'live') then
    raise exception 'SESSION_CLOSED';
  end if;
  if p_provider not in ('mock', 'jitsi', 'hundred_ms', 'daily')
     or coalesce(trim(p_room_ref), '') = '' then
    raise exception 'VALIDATION_FAILED';
  end if;

  insert into public.live_rooms (session_id, provider, room_ref, opened_at)
  values (p_session_id, p_provider, p_room_ref, now())
  on conflict (session_id) do update
    set opened_at = coalesce(public.live_rooms.opened_at, now()),
        closed_at = null,
        provider  = excluded.provider,
        room_ref  = excluded.room_ref;

  if v_session.status in ('scheduled', 'confirmed') then
    update public.sessions
       set status = 'live', updated_at = now(),
           mentor_joined_at = coalesce(mentor_joined_at, now())
     where id = p_session_id;
  end if;

  insert into public.live_attendance (session_id, user_id)
  values (p_session_id, v_uid)
  on conflict (session_id, user_id) do update set last_seen_at = now();

  return json_build_object('session_id', p_session_id, 'opened', true);
end;
$$;

create or replace function public.live_heartbeat(p_session_id uuid) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_gap int;
  v_total int;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  if not exists (
    select 1 from public.session_participants
     where session_id = p_session_id and user_id = v_uid and seat_status <> 'released'
  ) and not exists (
    select 1 from public.sessions where id = p_session_id and mentor_id = v_uid
  ) then
    raise exception 'NOT_A_PARTICIPANT';
  end if;

  if not exists (
    select 1
      from public.live_rooms lr
      join public.sessions s on s.id = lr.session_id
     where lr.session_id = p_session_id
       and lr.opened_at is not null
       and lr.closed_at is null
       and s.status = 'live'
  ) then
    raise exception 'ROOM_NOT_OPEN';
  end if;

  insert into public.live_attendance (session_id, user_id)
  values (p_session_id, v_uid)
  on conflict (session_id, user_id) do nothing;

  select least(greatest(extract(epoch from (now() - last_seen_at))::int, 0), 120)
    into v_gap
    from public.live_attendance
   where session_id = p_session_id and user_id = v_uid;

  update public.live_attendance
     set seconds_present = seconds_present + coalesce(v_gap, 0),
         last_seen_at = now()
   where session_id = p_session_id and user_id = v_uid
  returning seconds_present into v_total;

  return json_build_object('seconds_present', coalesce(v_total, 0));
end;
$$;

create or replace function public.post_chat_message(
  p_session_id uuid, p_body text, p_reply_to uuid default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_settings public.chat_settings%rowtype;
  v_is_mentor boolean;
  v_last timestamptz;
  v_id uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select exists (
    select 1 from public.sessions where id = p_session_id and mentor_id = v_uid
  ) into v_is_mentor;

  if not v_is_mentor and not exists (
    select 1 from public.session_participants
     where session_id = p_session_id and user_id = v_uid and seat_status <> 'released'
  ) then
    raise exception 'NOT_A_PARTICIPANT';
  end if;

  if not exists (
    select 1
      from public.live_rooms lr
      join public.sessions s on s.id = lr.session_id
     where lr.session_id = p_session_id
       and lr.opened_at is not null
       and lr.closed_at is null
       and s.status = 'live'
  ) then
    raise exception 'ROOM_NOT_OPEN';
  end if;

  select * into v_settings from public.chat_settings where session_id = p_session_id;

  if v_settings.session_id is not null then
    if not v_settings.enabled then raise exception 'CHAT_DISABLED'; end if;
    if not v_settings.posting_enabled then raise exception 'CHAT_READ_ONLY'; end if;
    if p_reply_to is not null and not v_settings.replies_enabled and not v_is_mentor then
      raise exception 'CHAT_REPLIES_DISABLED';
    end if;
    if v_settings.cooldown_seconds > 0 and not v_is_mentor then
      select max(created_at) into v_last
        from public.chat_messages
       where session_id = p_session_id and author_id = v_uid;
      if v_last is not null
         and now() - v_last < make_interval(secs => v_settings.cooldown_seconds) then
        raise exception 'CHAT_COOLDOWN';
      end if;
    end if;
  end if;

  if p_reply_to is not null then
    select coalesce(reply_to, id) into p_reply_to
      from public.chat_messages
     where id = p_reply_to and session_id = p_session_id;
    if p_reply_to is null then raise exception 'NOT_FOUND'; end if;
  end if;

  insert into public.chat_messages (session_id, author_id, body, reply_to)
  values (p_session_id, v_uid, p_body, p_reply_to)
  returning id into v_id;

  return v_id;
end;
$$;

create or replace function public.pulse_summary(
  p_session_id uuid, p_window_minutes int default 10
) returns json
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_rows json; v_total int;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not exists (
    select 1 from public.sessions where id = p_session_id and mentor_id = v_uid
  ) and not public.is_session_participant(p_session_id, v_uid) then
    raise exception 'FORBIDDEN';
  end if;
  if not exists (
    select 1
      from public.live_rooms lr
      join public.sessions s on s.id = lr.session_id
     where lr.session_id = p_session_id
       and lr.opened_at is not null
       and lr.closed_at is null
       and s.status = 'live'
  ) then
    raise exception 'ROOM_NOT_OPEN';
  end if;

  select count(*)::int into v_total
    from public.live_pulse
   where session_id = p_session_id
     and updated_at > now() - make_interval(mins => greatest(coalesce(p_window_minutes, 10), 1));

  select coalesce(json_agg(json_build_object('signal', signal, 'count', c)), '[]'::json)
    into v_rows
    from (
      select signal, count(*)::int as c
        from public.live_pulse
       where session_id = p_session_id
         and updated_at > now() - make_interval(mins => greatest(coalesce(p_window_minutes, 10), 1))
       group by signal
       order by count(*) desc
    ) t;

  return json_build_object('total', v_total, 'signals', v_rows);
end;
$$;

create or replace function public.send_pulse(p_session_id uuid, p_signal text)
returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.is_session_participant(p_session_id, v_uid) then
    raise exception 'NOT_A_PARTICIPANT';
  end if;
  if not exists (
    select 1
      from public.live_rooms lr
      join public.sessions s on s.id = lr.session_id
     where lr.session_id = p_session_id
       and lr.opened_at is not null
       and lr.closed_at is null
       and s.status = 'live'
  ) then
    raise exception 'ROOM_NOT_OPEN';
  end if;

  insert into public.live_pulse (session_id, user_id, signal)
  values (p_session_id, v_uid, p_signal)
  on conflict (session_id, user_id) do update
    set signal = excluded.signal, updated_at = now();
end;
$$;

create or replace function public.close_live_room(
  p_session_id uuid, p_min_share_bps int default 5000
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_session public.sessions%rowtype;
  v_required int;
  v_marked int := 0;
  v_closed int := 0;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select * into v_session from public.sessions where id = p_session_id for update;
  if v_session is null then raise exception 'NOT_FOUND'; end if;
  if v_session.mentor_id <> v_uid then raise exception 'FORBIDDEN'; end if;

  update public.live_rooms
     set closed_at = now()
   where session_id = p_session_id and opened_at is not null and closed_at is null;
  get diagnostics v_closed = row_count;
  if v_closed = 0 then raise exception 'ROOM_NOT_OPEN'; end if;

  v_required := (v_session.duration_minutes * 60 * coalesce(p_min_share_bps, 5000)) / 10000;

  update public.session_participants sp
     set attended = true,
         joined_at = coalesce(sp.joined_at, la.first_joined_at)
    from public.live_attendance la
   where la.session_id = sp.session_id
     and la.user_id = sp.user_id
     and sp.session_id = p_session_id
     and la.seconds_present >= v_required
     and sp.attended = false;

  get diagnostics v_marked = row_count;

  return json_build_object('attendance_marked', v_marked, 'required_seconds', v_required);
end;
$$;
