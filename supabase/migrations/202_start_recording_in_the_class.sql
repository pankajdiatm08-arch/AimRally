-- ═══════════════════════════════════════════════════════════════════════
--  202 — START RECORDING, FROM INSIDE THE CLASS
-- ═══════════════════════════════════════════════════════════════════════
--  Asked for plainly: a Start recording control in the class, the way
--  Teams has one. The class owner can start it; a co-teacher or a
--  replacement partner who joins can start it; anybody else can ASK the
--  owner, who can grant it.
--
--  ⚠️  WHAT THIS DOES AND DOES NOT DO, STATED FIRST BECAUSE THE GAP IS THE
--      WHOLE RISK.
--
--      With `LIVE_PROVIDER=jitsi` the provider's `canRecord` is FALSE —
--      public `meet.jit.si` has no server-side recorder. `mock` and
--      `cloudflare_realtimekit` are false too; only `daily` and
--      `hundred_ms` declare true. So pressing this button cannot, today,
--      make a file appear.
--
--      What it CAN do honestly, and what Teams users actually rely on, is
--      the part that is not the encoder:
--
--        · everyone in the room is told recording has begun, and by whom;
--        · the moment is on the record — an `audit_log` row, so consent and
--          who started it are answerable later;
--        · stopping it registers that a recording is EXPECTED, so the
--          existing upload path has something to chase rather than relying
--          on the partner remembering.
--
--      Where a provider CAN record, the same two RPCs are the place to call
--      its API — `provider_can_record` is returned so the UI and any future
--      caller can tell the two worlds apart. `index.ts:186` already refuses
--      to let metadata imply a capability the product has not wired, and
--      this migration keeps that promise: it records the DECISION, never
--      claims the CAPTURE.
--
--  ⚠️  CONSENT IS WHY THE STATE IS SHARED, NOT PRIVATE. A recording nobody
--      was told about is the failure mode that matters here, so the row is
--      readable by every participant, not just the person who started it.
-- ═══════════════════════════════════════════════════════════════════════

/**
 * One live recording stretch. Several per class are allowed — Teams lets
 * you stop and start again, and each stretch is its own artefact.
 */
create table if not exists public.session_live_recordings (
  id           uuid primary key default gen_random_uuid(),
  session_id   uuid not null references public.sessions(id) on delete cascade,

  started_by   uuid not null references public.profiles(id),
  started_at   timestamptz not null default now(),
  stopped_by   uuid references public.profiles(id),
  stopped_at   timestamptz,

  /**
   * What the provider could do WHEN IT STARTED, copied in rather than
   * derived later. A class recorded while the provider could not capture is
   * a different fact from one recorded while it could, and the provider can
   * change between then and now.
   */
  provider     text not null,
  provider_can_record boolean not null,

  created_at   timestamptz not null default now(),

  constraint session_live_recordings_stop_is_whole check (
    (stopped_at is null and stopped_by is null)
    or (stopped_at is not null and stopped_by is not null and stopped_at >= started_at)
  )
);

/**
 * ⚠️  ONE RUNNING STRETCH PER CLASS. Two people pressing Start within the
 *     same second would otherwise open two, and "stop recording" then has
 *     no single thing to stop. A partial unique index is the only way to
 *     say this that a race cannot beat.
 */
create unique index if not exists idx_live_recording_one_running
  on public.session_live_recordings(session_id)
  where stopped_at is null;

create index if not exists idx_live_recording_session
  on public.session_live_recordings(session_id, started_at desc);

/**
 * "Ask the owner" — a grant, per class, per person.
 *
 * Deliberately not a role: this is one class, and the person granted it is
 * usually a guest expert or a learner presenting. It expires with the
 * class because the row hangs off the session.
 */
create table if not exists public.session_recording_grants (
  session_id  uuid not null references public.sessions(id) on delete cascade,
  user_id     uuid not null references public.profiles(id) on delete cascade,

  /** `null` while requested, set when the owner allows it. */
  granted_by  uuid references public.profiles(id),
  granted_at  timestamptz,
  requested_at timestamptz not null default now(),
  reason      text check (reason is null or length(trim(reason)) between 3 and 300),

  primary key (session_id, user_id),

  /* Granted means somebody granted it, and it was not the asker. */
  constraint session_recording_grants_whole check (
    (granted_at is null and granted_by is null)
    or (granted_at is not null and granted_by is not null and granted_by <> user_id)
  )
);

comment on table public.session_recording_grants is
  'Per-class permission to start a recording, for somebody who is neither the '
  'owner nor a co-teacher. `granted_at is null` means requested and not yet '
  'allowed. See 202.';

/* ── who may press Start ──────────────────────────────────────────────── */

/**
 * The owner, a co-teacher who accepted, an accepted replacement partner,
 * or somebody the owner granted.
 *
 * ⚠️  `accepted_at is not null` FOR A CO-TEACHER. An invitation is not a
 *     relationship: a pending co-teacher must not be able to start
 *     recording a class they have not agreed to teach.
 */
create or replace function public.can_start_recording(p_session_id uuid, p_uid uuid default auth.uid())
returns boolean
language sql stable security definer set search_path = public
as $$
  select p_uid is not null and (
    exists (select 1 from public.sessions s
             where s.id = p_session_id and s.mentor_id = p_uid)
    or exists (select 1 from public.session_co_mentors cm
                where cm.session_id = p_session_id and cm.mentor_id = p_uid
                  and cm.accepted_at is not null)
    or exists (select 1 from public.session_replacements r
                where r.session_id = p_session_id and r.status = 'accepted'
                  and r.proposed_mentor_id = p_uid)
    or exists (select 1 from public.session_recording_grants g
                where g.session_id = p_session_id and g.user_id = p_uid
                  and g.granted_at is not null)
  );
$$;

/* ── start ────────────────────────────────────────────────────────────── */

/*
 * ⚠️  THE PROVIDER IS A PARAMETER, NOT A SESSION SETTING. The first draft
 *     read `current_setting('mentorpool.live_provider', true)` — and
 *     NOTHING IN THE APPLICATION SETS THAT, so it would have recorded
 *     "unknown"/false on every row for ever while looking deliberate. The
 *     route knows `live().driver` and its `canRecord`; it passes them.
 *
 *     A caller could pass a false capability. That is acceptable because
 *     this is descriptive metadata, not a permission — nothing is
 *     authorised by it, and `can_start_recording` is what guards the
 *     action.
 */
create or replace function public.start_live_recording(
  p_session_id uuid,
  p_provider text default 'unknown',
  p_can_record boolean default false
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_session public.sessions%rowtype;
  v_running uuid;
  v_id uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not coalesce((
    select f.enabled from public.feature_flags_for_current_user('mentor') f
     where f.key = 'enableLiveRecordingControl'
  ), false) then
    raise exception 'FEATURE_DISABLED';
  end if;

  select * into v_session from public.sessions where id = p_session_id;
  if not found then raise exception 'NOT_FOUND'; end if;
  if not public.can_start_recording(p_session_id, v_uid) then raise exception 'FORBIDDEN'; end if;

  /* A class that has not started or is over cannot be recorded live. */
  if v_session.status not in ('scheduled','confirmed','live') then
    raise exception 'SESSION_CLOSED';
  end if;

  select id into v_running from public.session_live_recordings
   where session_id = p_session_id and stopped_at is null;
  if v_running is not null then
    -- Idempotent on purpose: two taps, or two people, is one recording.
    return jsonb_build_object('recordingId', v_running, 'alreadyRunning', true);
  end if;

  insert into public.session_live_recordings (
    session_id, started_by, provider, provider_can_record
  ) values (
    p_session_id, v_uid,
    coalesce(nullif(trim(coalesce(p_provider, '')), ''), 'unknown'),
    coalesce(p_can_record, false)
  )
  returning id into v_id;

  insert into public.audit_log(actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (v_uid, 'mentor', 'session.recording_started', 'session', p_session_id,
          jsonb_build_object('recording_id', v_id));

  return jsonb_build_object('recordingId', v_id, 'alreadyRunning', false);
end;
$$;

/* ── stop ─────────────────────────────────────────────────────────────── */

create or replace function public.stop_live_recording(p_session_id uuid)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.can_start_recording(p_session_id, v_uid) then raise exception 'FORBIDDEN'; end if;

  select id into v_id from public.session_live_recordings
   where session_id = p_session_id and stopped_at is null;
  if v_id is null then raise exception 'NOT_FOUND'; end if;

  update public.session_live_recordings
     set stopped_at = now(), stopped_by = v_uid
   where id = v_id;

  insert into public.audit_log(actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (v_uid, 'mentor', 'session.recording_stopped', 'session', p_session_id,
          jsonb_build_object('recording_id', v_id));

  return jsonb_build_object('recordingId', v_id, 'stopped', true);
end;
$$;

/* ── ask, and allow ───────────────────────────────────────────────────── */

create or replace function public.request_recording_permission(p_session_id uuid, p_reason text default null)
returns void
language plpgsql security definer set search_path = public
as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if public.can_start_recording(p_session_id, v_uid) then raise exception 'CONFLICT'; end if;
  /* Only somebody actually in the class may ask. */
  if not exists (select 1 from public.session_participants sp
                  where sp.session_id = p_session_id and sp.user_id = v_uid
                    and sp.seat_status <> 'released') then
    raise exception 'NOT_A_PARTICIPANT';
  end if;

  insert into public.session_recording_grants (session_id, user_id, reason)
  values (p_session_id, v_uid, nullif(trim(coalesce(p_reason, '')), ''))
  on conflict (session_id, user_id) do nothing;
end;
$$;

create or replace function public.grant_recording_permission(p_session_id uuid, p_user_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  /* Only the class OWNER grants. A co-teacher may record, not deputise. */
  if not exists (select 1 from public.sessions s
                  where s.id = p_session_id and s.mentor_id = v_uid) then
    raise exception 'FORBIDDEN';
  end if;
  if p_user_id = v_uid then raise exception 'CONFLICT'; end if;

  insert into public.session_recording_grants (session_id, user_id, granted_by, granted_at)
  values (p_session_id, p_user_id, v_uid, now())
  on conflict (session_id, user_id)
    do update set granted_by = v_uid, granted_at = now();

  insert into public.audit_log(actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (v_uid, 'mentor', 'session.recording_permission_granted', 'session', p_session_id,
          jsonb_build_object('user_id', p_user_id));
end;
$$;

/* ── what the room shows everybody ────────────────────────────────────── */

/**
 * ⚠️  READABLE BY EVERY PARTICIPANT, WHICH IS THE POINT. A recording
 *     nobody was told about is the failure that matters, so this is not
 *     scoped to whoever started it.
 */
create or replace function public.live_recording_state(p_session_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.session_live_recordings%rowtype;
  v_name text;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not exists (
    select 1 from public.session_participants sp
     where sp.session_id = p_session_id and sp.user_id = v_uid and sp.seat_status <> 'released'
    union all
    select 1 from public.sessions s where s.id = p_session_id and s.mentor_id = v_uid
    union all
    select 1 from public.session_co_mentors cm
     where cm.session_id = p_session_id and cm.mentor_id = v_uid
  ) then raise exception 'FORBIDDEN'; end if;

  select * into v_row from public.session_live_recordings
   where session_id = p_session_id and stopped_at is null;

  if found then
    select p.full_name into v_name from public.profiles p where p.id = v_row.started_by;
  end if;

  return jsonb_build_object(
    'recording', found,
    'recordingId', v_row.id,
    'startedAt', v_row.started_at,
    'startedByName', v_name,
    'providerCanRecord', coalesce(v_row.provider_can_record, false),
    'canStart', public.can_start_recording(p_session_id, v_uid),
    'canGrant', exists (select 1 from public.sessions s
                         where s.id = p_session_id and s.mentor_id = v_uid),
    'pendingRequests', coalesce((
      select jsonb_agg(jsonb_build_object('userId', g.user_id, 'name', pr.full_name, 'reason', g.reason))
        from public.session_recording_grants g
        join public.profiles pr on pr.id = g.user_id
       where g.session_id = p_session_id and g.granted_at is null
    ), '[]'::jsonb)
  );
end;
$$;

/* ── RLS: every write goes through the RPCs above ─────────────────────── */

alter table public.session_live_recordings enable row level security;
alter table public.session_recording_grants enable row level security;

/*
 * ⚠️  SELECT-ONLY POLICIES, AND NO UPDATE POLICY AT ALL. A `.update()`
 *     against a table with no UPDATE policy does NOT error — it matches
 *     zero rows and returns success, which is how `gateway_order_id` stayed
 *     NULL until 182. Every mutation here is an RPC.
 */
create policy live_recordings_participant_read on public.session_live_recordings
  for select using (
    public.is_session_participant(session_id, auth.uid())
    or exists (select 1 from public.sessions s where s.id = session_id and s.mentor_id = auth.uid())
    or public.is_admin()
  );

create policy recording_grants_party_read on public.session_recording_grants
  for select using (
    user_id = auth.uid()
    or exists (select 1 from public.sessions s where s.id = session_id and s.mentor_id = auth.uid())
    or public.is_admin()
  );

revoke all on function public.start_live_recording(uuid,text,boolean) from public;
revoke all on function public.stop_live_recording(uuid) from public;
revoke all on function public.request_recording_permission(uuid,text) from public;
revoke all on function public.grant_recording_permission(uuid,uuid) from public;
revoke all on function public.live_recording_state(uuid) from public;
grant execute on function public.start_live_recording(uuid,text,boolean) to authenticated;
grant execute on function public.stop_live_recording(uuid) to authenticated;
grant execute on function public.request_recording_permission(uuid,text) to authenticated;
grant execute on function public.grant_recording_permission(uuid,uuid) to authenticated;
grant execute on function public.live_recording_state(uuid) to authenticated;
grant execute on function public.can_start_recording(uuid,uuid) to authenticated;

/* ── the admin switch ─────────────────────────────────────────────────── */

/*
 * Ships OFF, like every other delivery control: it is a new capability and
 * rule 7 applies. `rollout = 'all'` would ship it on — `enabled` is derived
 * by `sync_flag_rollout` (125), so writing `enabled` is a no-op.
 *
 * `category` and `lifecycle` come from 034's allowed sets
 * (learning/delivery/money/trust/identity/growth/support/operations/
 * experimental, and active/beta/planned/core/superseded). Getting these
 * wrong aborts the migration and boots the server with every flag failing
 * closed — 201 did exactly that.
 */
insert into public.feature_flags (
  key, label, description, category, risk_level, lifecycle,
  rollout, learner_enabled, mentor_enabled, anonymous_enabled,
  is_guardrail, is_connected
) values (
  'enableLiveRecordingControl',
  'Start recording in the class',
  'Let the class owner, an accepted co-teacher or an accepted replacement partner start and stop a recording from inside the class, and let the owner grant that to somebody else who asks. Everyone in the room is told when recording starts and by whom. This records the DECISION; whether the provider captures video depends on the live provider.',
  'delivery', 'high', 'beta',
  'none', false, true, false,
  false, true
)
on conflict (key) do update set
  description = excluded.description,
  is_connected = true;

/*
 * ⚠️  CALLED, NOT JUST CREATED — five defects in this project applied
 *     cleanly and could not run. `P0001` proves the body resolved and
 *     reached a decision; a `42xxx` would mean it can never run.
 */
do $$
begin
  perform public.can_start_recording(
    (select s.id from public.sessions s limit 1),
    (select p.id from public.profiles p limit 1)
  );
  raise notice '202: can_start_recording resolves';
exception when others then
  raise exception '202: can_start_recording is not callable: % %', sqlstate, sqlerrm;
end $$;
