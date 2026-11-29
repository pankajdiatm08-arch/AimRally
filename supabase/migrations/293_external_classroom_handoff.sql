-- 293 — A PRIVATE EXTERNAL CLASSROOM HANDOFF
--
-- A verified mentor may attach one manually-created Zoom or Google Meet
-- destination to an already-created class. The URL is deliberately NOT a
-- column on `sessions`: scheduled/live sessions are catalogue-readable, and
-- a meeting URL is a bearer secret once it has left Mentorpool.
--
-- The external service supplies video. Mentorpool still owns the class
-- state, attendance heartbeat, chat, canvas, resources and the entitlement
-- gate. `live_rooms.room_ref` remains an opaque, non-secret state marker;
-- it never contains the provider URL.

insert into public.feature_flags (
  key, enabled, label, description, category, risk_level, lifecycle,
  rollout, learner_enabled, mentor_enabled, anonymous_enabled,
  is_guardrail, is_connected, parent_key
) values (
  'enableExternalMeetingHandoff',
  false,
  'External Zoom or Google Meet classroom',
  'Let a verified Learning Partner attach one manually created Zoom or Google Meet link to a class. Mentorpool keeps the link private, releases it only to a confirmed learner through an authenticated join action, and keeps chat, attendance and class resources in Mentorpool. Off preserves the current live-room delivery unchanged.',
  'delivery', 'medium', 'beta',
  'none', null, null, false,
  false, true, null
)
on conflict (key) do update set
  label = excluded.label,
  description = excluded.description,
  category = excluded.category,
  risk_level = excluded.risk_level,
  lifecycle = excluded.lifecycle,
  learner_enabled = excluded.learner_enabled,
  mentor_enabled = excluded.mentor_enabled,
  anonymous_enabled = excluded.anonymous_enabled,
  is_guardrail = excluded.is_guardrail,
  is_connected = excluded.is_connected,
  parent_key = excluded.parent_key;

do $$
declare f public.feature_flags%rowtype;
begin
  select * into f from public.feature_flags where key = 'enableExternalMeetingHandoff';
  if not found then raise exception '293: enableExternalMeetingHandoff was not created'; end if;
  if f.rollout <> 'none' or f.enabled is not false then
    raise exception '293: enableExternalMeetingHandoff must ship off (rollout=%, enabled=%)', f.rollout, f.enabled;
  end if;
  if f.learner_enabled is not null or f.mentor_enabled is not null or f.anonymous_enabled is not false then
    raise exception '293: external classroom audience must be signed-in global (learner=%, mentor=%, anonymous=%)', f.learner_enabled, f.mentor_enabled, f.anonymous_enabled;
  end if;
  if f.category <> 'delivery' or f.risk_level <> 'medium' or f.lifecycle <> 'beta' or f.is_guardrail is not false or f.is_connected is not true or f.parent_key is not null then
    raise exception '293: external classroom flag metadata is not as declared';
  end if;
end $$;

-- The classroom and its provider timer are deliberately separate switches.
-- A platform operator can pilot the manual handoff without adding a new live
-- cue, and can turn the cue off instantly if it proves distracting in class.
insert into public.feature_flags (
  key, enabled, label, description, category, risk_level, lifecycle,
  rollout, learner_enabled, mentor_enabled, anonymous_enabled,
  is_guardrail, is_connected, parent_key
) values (
  'enableClassTimeGuard',
  false,
  'External classroom time guard',
  'Show the lead Learning Partner and pool creator an in-workspace five-minute warning before the external video time limit they selected. It does not end a class or send a provider link.',
  'delivery', 'low', 'beta',
  'none', null, null, false,
  false, true, 'enableExternalMeetingHandoff'
)
on conflict (key) do update set
  label = excluded.label,
  description = excluded.description,
  category = excluded.category,
  risk_level = excluded.risk_level,
  lifecycle = excluded.lifecycle,
  learner_enabled = excluded.learner_enabled,
  mentor_enabled = excluded.mentor_enabled,
  anonymous_enabled = excluded.anonymous_enabled,
  is_guardrail = excluded.is_guardrail,
  is_connected = excluded.is_connected,
  parent_key = excluded.parent_key;

-- This reserves the second, automatic option in the same mentor-facing
-- screen. It remains off until the platform has a reviewed provider OAuth
-- integration; a UI must never claim to create a meeting without that
-- provider-authorised connection.
insert into public.feature_flags (
  key, enabled, label, description, category, risk_level, lifecycle,
  rollout, learner_enabled, mentor_enabled, anonymous_enabled,
  is_guardrail, is_connected, parent_key
) values (
  'enableProviderManagedMeetingCreation',
  false,
  'Provider-managed meeting creation',
  'Allow a Learning Partner to create an approved provider meeting from Mentorpool after an explicit provider account connection. Off keeps the manual link path only.',
  'delivery', 'high', 'planned',
  'none', null, null, false,
  false, true, 'enableExternalMeetingHandoff'
)
on conflict (key) do update set
  label = excluded.label,
  description = excluded.description,
  category = excluded.category,
  risk_level = excluded.risk_level,
  lifecycle = excluded.lifecycle,
  learner_enabled = excluded.learner_enabled,
  mentor_enabled = excluded.mentor_enabled,
  anonymous_enabled = excluded.anonymous_enabled,
  is_guardrail = excluded.is_guardrail,
  is_connected = excluded.is_connected,
  parent_key = excluded.parent_key;

create table public.session_external_deliveries (
  session_id  uuid primary key references public.sessions(id) on delete cascade,
  provider    text not null check (provider in ('google_meet', 'zoom')),
  -- A bearer URL. No client role receives table access; use only the narrowly
  -- scoped security-definer resolver below.
  join_url    text not null check (length(join_url) between 12 and 2000),
  -- The mentor supplies the earlier of their provider account's cutoff and
  -- the lesson plan. It is safe metadata, unlike `join_url`, and lets the
  -- workspace warn at the correct point rather than assuming every account
  -- has the same free-tier limit.
  time_limit_minutes integer not null check (time_limit_minutes between 5 and 720),
  version     integer not null default 1 check (version >= 1),
  created_by  uuid not null references public.profiles(id),
  updated_by  uuid not null references public.profiles(id),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

comment on table public.session_external_deliveries is
  'Private external-classroom destination. join_url is never readable through sessions, a public API, or direct client RLS; only the entitled join resolver may return it.';

alter table public.session_external_deliveries enable row level security;
revoke all on public.session_external_deliveries from public, anon, authenticated;

-- An external classroom has an ordinary Mentorpool live workspace alongside
-- it. `room_ref` is only a stable non-secret marker; the private table above
-- remains the sole holder of the destination.
alter table public.live_rooms drop constraint if exists live_rooms_provider_check;
alter table public.live_rooms add constraint live_rooms_provider_check
  check (provider in ('mock', 'jitsi', 'hundred_ms', 'daily', 'cloudflare_realtimekit', 'external'));

/**
 * Derive and validate a URL's provider host in SQL, before it reaches the
 * private table. This is intentionally strict: a HTTPS check alone accepts
 * a lookalike domain or a URL-userinfo trick such as meet.google.com@evil.
 */
create or replace function public.external_delivery_host(
  p_provider text,
  p_join_url text
) returns text
language plpgsql immutable set search_path = public
as $$
declare
  v_url text := trim(coalesce(p_join_url, ''));
  v_authority text;
  v_host text;
begin
  if length(v_url) > 2000 or v_url !~ '^https://[^/?#[:space:]]+' then
    raise exception 'VALIDATION_FAILED';
  end if;
  -- WHATWG URL parsers treat a backslash as a path separator for HTTPS URLs.
  -- A raw suffix check would otherwise mistake `evil\\zoom.us` for a Zoom
  -- authority while a browser redirects to `evil`. Reject it before deriving
  -- the authority, then accept only ordinary DNS labels below.
  if strpos(v_url, E'\\') > 0 then
    raise exception 'VALIDATION_FAILED';
  end if;

  v_authority := lower(substring(v_url from '^https://([^/?#[:space:]]+)'));
  -- No credentials, ports or encoded/IPv6 authority forms. Zoom and Meet
  -- use their normal HTTPS domains, so accepting these buys no capability.
  if v_authority is null or v_authority = '' or v_authority ~ '[@:]'
     or v_authority !~ '^[a-z0-9.-]+$'
     or v_authority like '.%' or v_authority like '%.' or v_authority like '%..%' then
    raise exception 'VALIDATION_FAILED';
  end if;
  v_host := v_authority;

  if p_provider = 'google_meet' and v_host = 'meet.google.com' then
    return v_host;
  end if;
  if p_provider = 'zoom' and (v_host = 'zoom.us' or right(v_host, length('.zoom.us')) = '.zoom.us') then
    return v_host;
  end if;

  raise exception 'VALIDATION_FAILED';
end;
$$;

revoke all on function public.external_delivery_host(text, text) from public, anon, authenticated;

/**
 * The lead mentor configures an external destination before class starts.
 * Co-mentors and admins do not inherit this power: silently replacing a paid
 * class destination is too consequential. The audit retains provider/host
 * and version, never the bearer URL or its query token.
 */
create or replace function public.upsert_session_external_delivery(
  p_session_id uuid,
  p_provider text,
  p_join_url text,
  p_time_limit_minutes integer
) returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_session public.sessions%rowtype;
  v_host text;
  v_version integer;
  v_created boolean := false;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.flag_on_for_me('enableExternalMeetingHandoff') then raise exception 'FEATURE_DISABLED'; end if;

  select * into v_session from public.sessions where id = p_session_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_session.mentor_id <> v_uid or not public.is_verified_mentor(v_uid) then
    raise exception 'FORBIDDEN';
  end if;
  if v_session.status not in ('scheduled', 'confirmed') then
    raise exception 'SESSION_CLOSED';
  end if;
  if exists (
    select 1 from public.live_rooms lr
     where lr.session_id = p_session_id and lr.opened_at is not null and lr.closed_at is null
  ) then
    raise exception 'CONFLICT';
  end if;
  if p_time_limit_minutes is null or p_time_limit_minutes < 5 or p_time_limit_minutes > 720 then
    raise exception 'VALIDATION_FAILED';
  end if;

  v_host := public.external_delivery_host(p_provider, p_join_url);

  if exists (select 1 from public.session_external_deliveries where session_id = p_session_id) then
    update public.session_external_deliveries
       set provider = p_provider,
           join_url = trim(p_join_url),
           time_limit_minutes = p_time_limit_minutes,
           version = version + 1,
           updated_by = v_uid,
           updated_at = now()
     where session_id = p_session_id
     returning version into v_version;
  else
    insert into public.session_external_deliveries (
      session_id, provider, join_url, time_limit_minutes, version, created_by, updated_by
    ) values (
      p_session_id, p_provider, trim(p_join_url), p_time_limit_minutes, 1, v_uid, v_uid
    ) returning version into v_version;
    v_created := true;
  end if;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (
    v_uid, 'mentor',
    case when v_created then 'session.external_delivery_configured' else 'session.external_delivery_replaced' end,
    'session_external_delivery', p_session_id::text,
    jsonb_build_object(
      'provider', p_provider, 'host', v_host, 'version', v_version,
      'time_limit_minutes', p_time_limit_minutes
    )
  );

  return json_build_object(
    'configured', true, 'provider', p_provider, 'host', v_host,
    'version', v_version, 'time_limit_minutes', p_time_limit_minutes,
    'opened', false
  );
end;
$$;

/** Remove a not-yet-open destination. Once a class is live the mentor must
 * keep its destination stable; a future explicit handoff/version feature can
 * add a new destination without pretending a browser can silently move it. */
create or replace function public.remove_session_external_delivery(
  p_session_id uuid
) returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_session public.sessions%rowtype;
  v_delivery public.session_external_deliveries%rowtype;
  v_host text;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.flag_on_for_me('enableExternalMeetingHandoff') then raise exception 'FEATURE_DISABLED'; end if;

  select * into v_session from public.sessions where id = p_session_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_session.mentor_id <> v_uid or not public.is_verified_mentor(v_uid) then raise exception 'FORBIDDEN'; end if;
  if v_session.status not in ('scheduled', 'confirmed') then raise exception 'SESSION_CLOSED'; end if;
  if exists (
    select 1 from public.live_rooms lr
     where lr.session_id = p_session_id and lr.opened_at is not null and lr.closed_at is null
  ) then raise exception 'CONFLICT'; end if;

  select * into v_delivery from public.session_external_deliveries where session_id = p_session_id;
  if not found then raise exception 'NOT_FOUND'; end if;
  v_host := public.external_delivery_host(v_delivery.provider, v_delivery.join_url);
  delete from public.session_external_deliveries where session_id = p_session_id;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (
    v_uid, 'mentor', 'session.external_delivery_removed', 'session_external_delivery', p_session_id::text,
    jsonb_build_object('provider', v_delivery.provider, 'host', v_host, 'version', v_delivery.version)
  );
end;
$$;

/** Metadata only. It is safe for the confirmed learner to know that their
 * live class uses Zoom or Meet; the function never returns the URL. */
create or replace function public.session_external_delivery_status(
  p_session_id uuid
) returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_session public.sessions%rowtype;
  v_delivery public.session_external_deliveries%rowtype;
  v_host text;
  v_opened boolean;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select * into v_session from public.sessions where id = p_session_id;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_session.mentor_id <> v_uid and not exists (
    select 1 from public.session_participants p
     where p.session_id = p_session_id and p.user_id = v_uid and p.seat_status = 'confirmed'
  ) then raise exception 'NOT_A_PARTICIPANT'; end if;

  select * into v_delivery from public.session_external_deliveries where session_id = p_session_id;
  if not found then
    -- The lead mentor needs this safe fact even after an operator pauses the
    -- rollout, otherwise the legacy native-room button could silently open a
    -- second delivery for a class that already has a private external setup.
    if not public.flag_on_for_me('enableExternalMeetingHandoff') and v_session.mentor_id <> v_uid then
      raise exception 'FEATURE_DISABLED';
    end if;
    return json_build_object('configured', false);
  end if;

  v_host := public.external_delivery_host(v_delivery.provider, v_delivery.join_url);
  select exists (
    select 1 from public.live_rooms lr
     where lr.session_id = p_session_id and lr.provider = 'external'
       and lr.opened_at is not null and lr.closed_at is null
  ) into v_opened;

  -- A kill switch stops setup and future openings. It does not strand a paid
  -- class that is already live: that link has already reached the provider
  -- and the only safe recovery path is the same gated Mentorpool join action.
  if not public.flag_on_for_me('enableExternalMeetingHandoff')
     and v_session.mentor_id <> v_uid and not v_opened then
    raise exception 'FEATURE_DISABLED';
  end if;

  return json_build_object(
    'configured', true, 'provider', v_delivery.provider, 'host', v_host,
    'version', v_delivery.version,
    'time_limit_minutes', v_delivery.time_limit_minutes,
    'opened', v_opened
  );
end;
$$;

/** Open the Mentorpool class workspace for the configured external service.
 * It deliberately writes a non-secret `external:<session id>` marker to the
 * existing live-room state, so existing chat, canvas, attendance and close
 * rules retain one source of truth. */
create or replace function public.open_session_external_delivery(
  p_session_id uuid
) returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_session public.sessions%rowtype;
  v_delivery public.session_external_deliveries%rowtype;
  v_host text;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.flag_on_for_me('enableExternalMeetingHandoff') then raise exception 'FEATURE_DISABLED'; end if;

  select * into v_session from public.sessions where id = p_session_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_session.mentor_id <> v_uid or not public.is_verified_mentor(v_uid) then raise exception 'FORBIDDEN'; end if;
  if v_session.status not in ('scheduled', 'confirmed', 'live') then raise exception 'SESSION_CLOSED'; end if;
  if now() < v_session.scheduled_at - interval '30 minutes' then
    raise exception 'EXTERNAL_DELIVERY_NOT_RELEASED';
  end if;
  if now() > public.session_ends_at(p_session_id) + interval '4 hours' then
    raise exception 'EXTERNAL_DELIVERY_EXPIRED';
  end if;
  select * into v_delivery from public.session_external_deliveries where session_id = p_session_id;
  if not found then raise exception 'NOT_FOUND'; end if;

  if exists (
    select 1 from public.live_rooms lr
     where lr.session_id = p_session_id and lr.opened_at is not null and lr.closed_at is null
       and lr.provider <> 'external'
  ) then raise exception 'CONFLICT'; end if;

  insert into public.live_rooms (session_id, provider, room_ref, opened_at, closed_at)
  values (p_session_id, 'external', 'external:' || p_session_id::text, now(), null)
  on conflict (session_id) do update
    set provider = 'external',
        room_ref = 'external:' || p_session_id::text,
        opened_at = coalesce(public.live_rooms.opened_at, now()),
        closed_at = null;

  if v_session.status in ('scheduled', 'confirmed') then
    update public.sessions
       set status = 'live', updated_at = now(), mentor_joined_at = coalesce(mentor_joined_at, now())
     where id = p_session_id;
  end if;

  insert into public.live_attendance (session_id, user_id)
  values (p_session_id, v_uid)
  on conflict (session_id, user_id) do update set last_seen_at = now();

  v_host := public.external_delivery_host(v_delivery.provider, v_delivery.join_url);
  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (
    v_uid, 'mentor', 'session.external_delivery_opened', 'session_external_delivery', p_session_id::text,
    jsonb_build_object('provider', v_delivery.provider, 'host', v_host, 'version', v_delivery.version)
  );

  return json_build_object(
    'opened', true, 'provider', v_delivery.provider, 'host', v_host,
    'time_limit_minutes', v_delivery.time_limit_minutes
  );
end;
$$;

/**
 * The only reader that can return the raw external destination. It is
 * service-role-only: the authenticated HTTP gateway proves the learner's
 * confirmed seat, timing and device claim first, then performs its 303
 * redirect. Giving an ordinary browser JWT this function would let it read a
 * bearer URL as JSON and bypass that gateway entirely.
 */
create or replace function public.session_external_delivery_for_server(
  p_session_id uuid
) returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_session public.sessions%rowtype;
  v_delivery public.session_external_deliveries%rowtype;
begin
  select * into v_session from public.sessions where id = p_session_id;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_session.status in ('completed', 'cancelled', 'mentor_no_show', 'not_held') then raise exception 'SESSION_CLOSED'; end if;

  if not exists (
    select 1 from public.live_rooms lr
     where lr.session_id = p_session_id and lr.provider = 'external'
       and lr.opened_at is not null and lr.closed_at is null
  ) then raise exception 'ROOM_NOT_OPEN'; end if;
  -- Match the shared live-room policy: parts can outlast the nominal class
  -- duration, and a genuine overrun is recoverable for four hours. This is a
  -- delivery window, not the provider's separately chosen alert limit.
  if now() > public.session_ends_at(p_session_id) + interval '4 hours' then
    raise exception 'EXTERNAL_DELIVERY_EXPIRED';
  end if;

  select * into v_delivery from public.session_external_deliveries where session_id = p_session_id;
  if not found then raise exception 'NOT_FOUND'; end if;
  -- Revalidate stored data before each release. A damaged/manual DB row does
  -- not become a generic open redirect merely because it once existed.
  perform public.external_delivery_host(v_delivery.provider, v_delivery.join_url);

  return json_build_object(
    'join_url', v_delivery.join_url,
    'provider', v_delivery.provider,
    'version', v_delivery.version
  );
end;
$$;

-- External providers take a learner out of the Mentorpool browser tab on
-- mobile, so browser heartbeats cannot be presented as proof that the person
-- watched the provider video. A mentor can already record attendance through
-- the ordinary class controls; this redefinition prevents a short foreground
-- heartbeat from turning into an automatic certificate/review entitlement.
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
  v_external boolean := false;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select * into v_session from public.sessions where id = p_session_id for update;
  if v_session is null then raise exception 'NOT_FOUND'; end if;
  if v_session.mentor_id <> v_uid then raise exception 'FORBIDDEN'; end if;

  select coalesce(lr.provider = 'external', false) into v_external
    from public.live_rooms lr
   where lr.session_id = p_session_id and lr.opened_at is not null and lr.closed_at is null;

  update public.live_rooms
     set closed_at = now()
   where session_id = p_session_id and opened_at is not null and closed_at is null;
  get diagnostics v_closed = row_count;
  if v_closed = 0 then raise exception 'ROOM_NOT_OPEN'; end if;

  v_required := (v_session.duration_minutes * 60 * coalesce(p_min_share_bps, 5000)) / 10000;

  if not v_external then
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
  end if;

  return json_build_object(
    'attendance_marked', v_marked,
    'required_seconds', v_required,
    'requires_manual_attendance_review', v_external
  );
end;
$$;

-- The checked external handoff only admits confirmed seats. Keep the shared
-- heartbeat authority equally strict so a checkout reservation can never
-- accumulate presence by directly calling the ordinary live endpoint.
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
     where session_id = p_session_id and user_id = v_uid and seat_status = 'confirmed'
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

revoke all on function public.upsert_session_external_delivery(uuid, text, text, integer) from public, anon;
revoke all on function public.remove_session_external_delivery(uuid) from public, anon;
revoke all on function public.session_external_delivery_status(uuid) from public, anon;
revoke all on function public.open_session_external_delivery(uuid) from public, anon;
revoke all on function public.session_external_delivery_for_server(uuid) from public, anon, authenticated;
grant execute on function public.upsert_session_external_delivery(uuid, text, text, integer) to authenticated, service_role;
grant execute on function public.remove_session_external_delivery(uuid) to authenticated, service_role;
grant execute on function public.session_external_delivery_status(uuid) to authenticated, service_role;
grant execute on function public.open_session_external_delivery(uuid) to authenticated, service_role;
grant execute on function public.session_external_delivery_for_server(uuid) to service_role;
