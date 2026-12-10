/**
 * A closed mock room is a legacy chat-only delivery record. When a mentor
 * reopens that class after a real provider is configured, let the provider
 * waterfall create the media room instead of permanently restoring mock.
 * Existing real-provider rooms remain pinned to their original provider.
 */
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
  select * into v_session from public.sessions where id = p_session_id for update;
  if v_session is null then raise exception 'NOT_FOUND'; end if;
  if v_session.mentor_id <> v_uid then raise exception 'FORBIDDEN'; end if;
  if v_session.status not in ('scheduled', 'confirmed', 'live') then raise exception 'SESSION_CLOSED'; end if;

  select * into v_room from public.live_rooms where session_id = p_session_id for update;

  if v_room.session_id is not null and not (v_room.closed_at is not null and v_room.provider = 'mock') then
    update public.live_rooms
       set opened_at = coalesce(opened_at, now()), closed_at = null
     where session_id = p_session_id;
    if v_session.status in ('scheduled', 'confirmed') then
      update public.sessions set status = 'live', updated_at = now(), mentor_joined_at = coalesce(mentor_joined_at, now()) where id = p_session_id;
    end if;
    insert into public.live_attendance (session_id, user_id) values (p_session_id, v_uid)
      on conflict (session_id, user_id) do update set last_seen_at = now();
    delete from public.live_room_open_leases where session_id = p_session_id;
    return json_build_object('state', 'existing', 'provider', v_room.provider, 'room_ref', v_room.room_ref);
  end if;

  if v_lease.session_id is null then
    select * into v_lease from public.live_room_open_leases where session_id = p_session_id for update;
  end if;
  if v_lease.session_id is not null and v_lease.expires_at > now() then
    return json_build_object('state', 'opening');
  end if;
  insert into public.live_room_open_leases (session_id, token, claimed_by, expires_at, created_at, updated_at)
    values (p_session_id, v_token, v_uid, now() + make_interval(secs => greatest(30, least(coalesce(p_lease_seconds, 120), 300))), now(), now())
    on conflict (session_id) do update set token = excluded.token, claimed_by = excluded.claimed_by, expires_at = excluded.expires_at, updated_at = now();
  return json_build_object('state', 'reserved', 'token', v_token);
end;
$$;
