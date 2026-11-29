-- ═══════════════════════════════════════════════════════════════════════
--  229 — IN-APP VOICE CALLS BETWEEN A LEARNER AND THEIR PARTNER
-- ═══════════════════════════════════════════════════════════════════════
--  The owner's requirement: a FREE voice call between a learner and the
--  partner of a class they have a real relationship with, so neither
--  phone number is ever exposed and nothing is added to the operating
--  budget. No telephony vendor, no paid TURN, no Realtime.
--
--  The audio is WebRTC, peer to peer, between two browsers. This schema is
--  only the SIGNALLING: who may ring whom, the offer/answer/ICE messages
--  the two browsers exchange by HTTP polling, and the call's lifecycle.
--  Not a byte of audio passes through the platform, and nothing records it.
--
--  ── WHAT MAKES A PAIR ELIGIBLE (in_app_call_reason) ──────────────────────
--
--    · the class exists and did go ahead — not cancelled, not_held or
--      mentor_no_show — and ended no more than `eligible_days_after_class`
--      days ago (call_settings, default 7);
--    · the partner is the class's partner, or an ACCEPTED co-teacher
--      (`accepted_at is not null and declined_at is null`, as 143 reads it);
--    · the learner holds a `confirmed` seat. That is the same test
--      `sessionsRepo.isParticipant` uses for the live room: free seats are
--      written confirmed outright, and capture flips a paid one (019/185).
--      A `reserved` row is an unpaid checkout and does NOT count. A seat
--      whose order was refunded or charged back does not count either,
--      even if nothing released the row;
--    · neither person is suspended in the role they are acting in;
--    · neither has blocked the other (is_blocked_between, 017);
--    · the partner has switched ON "allow in-app calls from learners in my
--      classes" — partner_call_preferences, default OFF;
--    · `enableInAppCalls` resolves on for BOTH people, each in the role
--      they play in the call.
--
--  ── IDOR ────────────────────────────────────────────────────────────────
--
--    The side the caller is on is DERIVED from the class, never taken from
--    input. A learner's target defaults to the class's partner; an explicit
--    target must be one of the class's partners (learner side) or one of
--    its confirmed learners (partner side). Anything else is refused with
--    one generic reason, `not_eligible`, whether or not the person or the
--    class exists — a private batch id must not become an oracle.
--
--  ── THE STATE MACHINE ───────────────────────────────────────────────────
--
--    requested  created; the callee's app has not fetched it yet
--    ringing    the callee's open app has fetched it (their banner is up)
--    accepted   the callee pressed Accept; the browsers are negotiating
--    connected  a browser reported the peer connection connected
--    ended | missed | declined | failed | expired   — terminal
--
--    Time-based moves are applied LAZILY, on every read and write of the
--    call (in_app_call_settle), so correctness never depends on a cron:
--    requested -> expired and ringing -> missed when the ring window
--    passes; accepted -> failed when it never connects; connected -> ended
--    at the duration cap or when both sides stop polling. A NEW function,
--    sweep_in_app_calls, does the same in bulk for a scheduler, and is not
--    wired into any existing sweep.
--
--  ── PRIVACY ─────────────────────────────────────────────────────────────
--
--    No phone number is stored, returned or logged — the view projects a
--    display name and nothing else about the other person. SDP and ICE
--    candidates carry IP addresses, so a call's signals are DELETED the
--    moment it reaches a terminal state. call_events keeps the transitions
--    (who moved it, from what, to what, when) — the lightweight record the
--    owner asked for in place of audit rows, which are for privileged acts.
--
--  ── ISOLATION ───────────────────────────────────────────────────────────
--
--    Calls never feed recommendations, search, LeadOps or payments. These
--    functions write only the five call tables, and read payment_orders for
--    one purpose: a refunded seat is not a seat. Asserted at the bottom of
--    this file in both directions: nothing here writes those tables, and no
--    function outside this file reads a call table.
--
--  ── GRANTS ──────────────────────────────────────────────────────────────
--
--    Every function is revoked from PUBLIC, anon AND authenticated by name
--    (225: `revoke ... from public` alone leaves Supabase's default grants
--    in place), then the ten user-facing RPCs are granted to authenticated.
--    The helpers take arbitrary user ids, so they stay service-role only —
--    composition still works because a definer calls them as its owner
--    (209, Shape 1).
-- ═══════════════════════════════════════════════════════════════════════

-- ── 1. Settings: the "configurable constants" ───────────────────────────
-- A row rather than literals, so the ring window or a rate limit can move
-- without a deploy. Every reader coalesces to these same defaults, so a
-- missing row degrades to the shipped values instead of to NULL arithmetic.
create table public.call_settings (
  id                         int primary key default 1 check (id = 1),
  ring_seconds               int not null default 45  check (ring_seconds between 15 and 120),
  connect_timeout_seconds    int not null default 60  check (connect_timeout_seconds between 15 and 300),
  max_call_seconds           int not null default 900 check (max_call_seconds between 60 and 3600),
  heartbeat_timeout_seconds  int not null default 60  check (heartbeat_timeout_seconds between 20 and 600),
  caller_gone_seconds        int not null default 25  check (caller_gone_seconds between 10 and 120),
  eligible_days_after_class  int not null default 7   check (eligible_days_after_class between 0 and 60),
  caller_daily_limit         int not null default 30  check (caller_daily_limit between 1 and 500),
  pair_hourly_limit          int not null default 6   check (pair_hourly_limit between 1 and 60),
  max_signals_per_call       int not null default 300 check (max_signals_per_call between 20 and 2000),
  updated_at                 timestamptz not null default now()
);

insert into public.call_settings (id) values (1) on conflict (id) do nothing;

comment on table public.call_settings is
  'Singleton. Ring window, connect timeout, 15-minute cap, eligibility window after a class, and the per-caller-per-day and per-pair-per-hour rate limits for in-app calls (229).';

-- ── 2. The partner's own switch ─────────────────────────────────────────
-- A NEW table rather than a column on mentor_profiles: the owner asked that
-- this feature touch no existing table. Absent row = OFF.
create table public.partner_call_preferences (
  user_id              uuid primary key references public.profiles(id) on delete cascade,
  allow_learner_calls  boolean not null default false,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

comment on table public.partner_call_preferences is
  'A partner''s choice to allow in-app calls from learners in their classes. Default OFF; an absent row is OFF (229).';

-- ── 3. Calls ────────────────────────────────────────────────────────────
create table public.call_sessions (
  id                uuid primary key default gen_random_uuid(),
  session_id        uuid not null references public.sessions(id) on delete cascade,
  caller_id         uuid not null references public.profiles(id) on delete cascade,
  callee_id         uuid not null references public.profiles(id) on delete cascade,
  -- Which of the two is which, fixed at creation, so a re-check never has
  -- to guess the direction.
  learner_id        uuid not null references public.profiles(id) on delete cascade,
  partner_id        uuid not null references public.profiles(id) on delete cascade,
  status            text not null default 'requested'
                    check (status in ('requested','ringing','accepted','connected',
                                      'ended','missed','declined','failed','expired')),
  created_at        timestamptz not null default now(),
  ringing_at        timestamptz,
  ring_expires_at   timestamptz not null,
  answered_at       timestamptz,
  -- The tab that pressed Accept. A second open tab of the same person sees
  -- "answered elsewhere" instead of negotiating a second, doomed answer.
  answer_device     text check (answer_device is null or answer_device ~ '^[A-Za-z0-9_-]{8,64}$'),
  connected_at      timestamptz,
  ended_at          timestamptz,
  ended_by          uuid references public.profiles(id) on delete set null,
  end_reason        text check (end_reason is null or end_reason in (
                      'hangup','cancelled','declined','missed','expired','connect_failed',
                      'connect_timeout','connection_lost','max_duration','lost',
                      'switched_off','ineligible')),
  duration_seconds  int check (duration_seconds is null or duration_seconds >= 0),
  max_call_seconds  int not null check (max_call_seconds between 60 and 3600),
  caller_seen_at    timestamptz not null default now(),
  callee_seen_at    timestamptz,

  constraint call_parties_differ check (caller_id <> callee_id),
  constraint call_is_between_learner_and_partner check (
    (caller_id = learner_id and callee_id = partner_id)
    or (caller_id = partner_id and callee_id = learner_id)),
  constraint call_end_matches_status check (
    (status in ('ended','missed','declined','failed','expired')) = (ended_at is not null)),
  constraint call_end_reason_when_ended check ((ended_at is null) = (end_reason is null)),
  constraint call_connected_after_answer check (connected_at is null or answered_at is not null),
  constraint call_duration_within_cap check (duration_seconds is null or duration_seconds <= max_call_seconds)
);

comment on table public.call_sessions is
  'One in-app voice call between a learner and the partner of a class they share. Holds no phone number and no audio - the audio is peer to peer (229).';

-- One live call per pair, whichever of them started it. The function takes
-- per-person advisory locks first, so this index is the backstop a race
-- cannot beat rather than the primary mechanism.
create unique index call_sessions_one_live_call_per_pair
  on public.call_sessions (least(caller_id, callee_id), greatest(caller_id, callee_id))
  where status in ('requested','ringing','accepted','connected');

create index call_sessions_incoming
  on public.call_sessions (callee_id, created_at desc)
  where status in ('requested','ringing');

create index call_sessions_live
  on public.call_sessions (created_at)
  where status in ('requested','ringing','accepted','connected');

create index call_sessions_by_caller on public.call_sessions (caller_id, created_at desc);
create index call_sessions_by_callee on public.call_sessions (callee_id, created_at desc);
create index call_sessions_by_session on public.call_sessions (session_id);

-- ── 4. Signalling messages ──────────────────────────────────────────────
create table public.call_signals (
  id          bigserial primary key,
  call_id     uuid not null references public.call_sessions(id) on delete cascade,
  sender_id   uuid not null references public.profiles(id) on delete cascade,
  kind        text not null check (kind in ('offer','answer','ice','hangup')),
  payload     jsonb not null default '{}'::jsonb check (jsonb_typeof(payload) = 'object'),
  created_at  timestamptz not null default now(),
  -- An audio-only SDP is a few KB; 16 KB is generous and bounds what a
  -- participant can park in the table.
  constraint call_signal_payload_size check (octet_length(payload::text) <= 16384)
);

create index call_signals_by_call on public.call_signals (call_id, id);

comment on table public.call_signals is
  'WebRTC offer/answer/ICE messages for one call. Deleted when the call ends - SDP carries IP addresses (229).';

-- ── 5. The lightweight record of transitions ────────────────────────────
create table public.call_events (
  id           bigserial primary key,
  call_id      uuid not null references public.call_sessions(id) on delete cascade,
  -- null = the clock moved it (ring window, timeout, cap).
  actor_id     uuid references public.profiles(id) on delete set null,
  from_status  text,
  to_status    text not null,
  reason       text,
  created_at   timestamptz not null default now()
);

create index call_events_by_call on public.call_events (call_id, id);

comment on table public.call_events is
  'Every state transition of an in-app call, with who or what moved it. Not audit_log: a call between two people is not a privileged act (229).';

-- ═══════════════════════════════════════════════════════════════════════
--  RLS — default deny. SELECT only, and only for the two participants.
--  No INSERT/UPDATE/DELETE policy anywhere: every write is an RPC below.
--  (A `.update()` against a table with no UPDATE policy matches zero rows
--  and reports success, which is why writes never take that path.)
-- ═══════════════════════════════════════════════════════════════════════
alter table public.call_settings            enable row level security;
alter table public.partner_call_preferences enable row level security;
alter table public.call_sessions            enable row level security;
alter table public.call_signals             enable row level security;
alter table public.call_events              enable row level security;

create policy call_settings_read on public.call_settings
  for select to authenticated using (true);

create policy partner_call_preferences_self_read on public.partner_call_preferences
  for select to authenticated using (user_id = auth.uid());

create policy call_sessions_participants_read on public.call_sessions
  for select to authenticated using (caller_id = auth.uid() or callee_id = auth.uid());

create policy call_signals_participants_read on public.call_signals
  for select to authenticated using (
    exists (select 1 from public.call_sessions c
             where c.id = call_signals.call_id
               and (c.caller_id = auth.uid() or c.callee_id = auth.uid())));

create policy call_events_participants_read on public.call_events
  for select to authenticated using (
    exists (select 1 from public.call_sessions c
             where c.id = call_events.call_id
               and (c.caller_id = auth.uid() or c.callee_id = auth.uid())));

-- Table grants, belt to RLS's braces: anon gets nothing, authenticated may
-- only SELECT (and RLS narrows that to their own rows).
revoke all on table public.call_settings, public.partner_call_preferences,
  public.call_sessions, public.call_signals, public.call_events from anon;
revoke insert, update, delete, truncate, references, trigger on table
  public.call_settings, public.partner_call_preferences,
  public.call_sessions, public.call_signals, public.call_events from authenticated;
grant select on table public.call_settings, public.partner_call_preferences,
  public.call_sessions, public.call_signals, public.call_events to authenticated;
grant all on table public.call_settings, public.partner_call_preferences,
  public.call_sessions, public.call_signals, public.call_events to service_role;
revoke all on sequence public.call_signals_id_seq, public.call_events_id_seq from anon, authenticated;
grant usage, select on sequence public.call_signals_id_seq, public.call_events_id_seq to service_role;

-- ═══════════════════════════════════════════════════════════════════════
--  INTERNAL HELPERS — service_role only (they take arbitrary user ids).
--  `language sql` wherever the rule fits one statement: those bodies are
--  resolved at CREATE time, so a wrong column name fails this migration
--  instead of shipping (the 164/065/117 family cannot hide in them).
-- ═══════════════════════════════════════════════════════════════════════

-- `enableInAppCalls` for a GIVEN person in a GIVEN role. The resolution
-- order is 169's, step for step: kill switch, per-user override, listed,
-- audience (null inherits the master), then every ancestor via parent_key,
-- bounded at ten levels and failing closed on a cycle. It exists because
-- `feature_flag_for_user` refuses to answer about anybody but the caller,
-- and a call needs the callee's answer too.
create or replace function public.call_flag_on_for(p_user uuid, p_role text)
returns boolean
language plpgsql stable security definer set search_path = public
as $$
declare
  v_key       text := 'enableInAppCalls';
  v_depth     int := 0;
  v_flag      public.feature_flags%rowtype;
  v_override  boolean;
  v_has       boolean;
  v_on        boolean;
begin
  if p_user is null then
    return false;
  end if;
  loop
    select * into v_flag from public.feature_flags f where f.key = v_key;
    if v_flag.key is null then
      return false;
    end if;
    v_override := null;
    v_has := false;
    select o.enabled, true into v_override, v_has
      from public.feature_flag_user_overrides o
     where o.flag_key = v_key and o.user_id = p_user;
    v_on := case
      when v_flag.rollout = 'none' then false
      when coalesce(v_has, false) then coalesce(v_override, false)
      when v_flag.rollout = 'listed' then false
      when p_role = 'learner' then coalesce(v_flag.learner_enabled, v_flag.enabled)
      when p_role = 'mentor' then coalesce(v_flag.mentor_enabled, v_flag.enabled)
      else v_flag.enabled
    end;
    if not coalesce(v_on, false) then
      return false;
    end if;
    exit when v_flag.parent_key is null;
    v_depth := v_depth + 1;
    if v_depth >= 10 then
      return false;
    end if;
    v_key := v_flag.parent_key;
  end loop;
  return true;
end;
$$;

-- The class itself: does it exist, did it go ahead, is it recent enough?
create or replace function public.in_app_call_class_reason(p_session_id uuid)
returns text
language sql stable security definer set search_path = public
as $$
  select case
    when s.id is null then 'not_eligible'
    when s.status in ('cancelled','not_held','mentor_no_show') then 'class_closed'
    when now() > greatest(
                   coalesce(public.session_ends_at(s.id), s.scheduled_at),
                   coalesce(s.completed_at, s.scheduled_at))
                 + make_interval(days => coalesce(
                     (select cs.eligible_days_after_class from public.call_settings cs where cs.id = 1), 7))
      then 'class_window_closed'
    else null
  end
  from (select 1) as one
  left join public.sessions s on s.id = p_session_id;
$$;

-- The learner's standing in that class: a confirmed seat that was not
-- refunded, and an active learner role.
create or replace function public.in_app_call_learner_reason(p_session_id uuid, p_learner uuid)
returns text
language sql stable security definer set search_path = public
as $$
  select case
    when p_learner is null or sp.user_id is null then 'not_eligible'
    when sp.seat_status <> 'confirmed' then 'seat_not_confirmed'
    when exists (
           select 1 from public.payment_orders o
            where o.session_id = p_session_id
              and o.status in ('refunded','charged_back')
              and (o.learner_id = p_learner
                   or exists (select 1 from public.order_beneficiaries b
                               where b.order_id = o.id and b.user_id = p_learner)))
     and not exists (
           select 1 from public.payment_orders o
            where o.session_id = p_session_id
              and o.status in ('paid_held','released','partially_refunded')
              and (o.learner_id = p_learner
                   or exists (select 1 from public.order_beneficiaries b
                               where b.order_id = o.id and b.user_id = p_learner)))
      then 'seat_refunded'
    when not exists (
           select 1 from public.role_memberships m
            where m.user_id = p_learner and m.role = 'learner' and m.status = 'active')
      then 'learner_suspended'
    else null
  end
  from (select 1) as one
  left join public.session_participants sp
    on sp.session_id = p_session_id and sp.user_id = p_learner;
$$;

-- The partner's standing: actually teaching this class, active, and has
-- switched calls on.
create or replace function public.in_app_call_partner_reason(p_session_id uuid, p_partner uuid)
returns text
language sql stable security definer set search_path = public
as $$
  select case
    when p_partner is null then 'not_eligible'
    when not exists (select 1 from public.sessions s
                      where s.id = p_session_id and s.mentor_id = p_partner)
     and not exists (select 1 from public.session_co_mentors cm
                      where cm.session_id = p_session_id and cm.mentor_id = p_partner
                        and cm.accepted_at is not null and cm.declined_at is null)
      then 'not_eligible'
    when not exists (
           select 1 from public.role_memberships m
            where m.user_id = p_partner and m.role = 'mentor' and m.status = 'active')
      then 'partner_suspended'
    when not coalesce((select pr.allow_learner_calls from public.partner_call_preferences pr
                        where pr.user_id = p_partner), false)
      then 'partner_calls_off'
    else null
  end;
$$;

-- Either direction of a block keeps two people apart (017).
create or replace function public.in_app_call_pair_reason(p_learner uuid, p_partner uuid)
returns text
language sql stable security definer set search_path = public
as $$
  select case
    when p_learner is null or p_partner is null or p_learner = p_partner then 'not_eligible'
    when public.is_blocked_between(p_learner, p_partner) then 'blocked'
    else null
  end;
$$;

-- The whole relationship, first failure wins. Null = eligible.
create or replace function public.in_app_call_reason(p_session_id uuid, p_learner uuid, p_partner uuid)
returns text
language sql stable security definer set search_path = public
as $$
  select coalesce(
    public.in_app_call_class_reason(p_session_id),
    public.in_app_call_learner_reason(p_session_id, p_learner),
    public.in_app_call_partner_reason(p_session_id, p_partner),
    public.in_app_call_pair_reason(p_learner, p_partner));
$$;

-- What one participant is shown about a call. A display name and nothing
-- else about the other person: no id, no email, and never a phone number.
-- A "name" that is mostly digits is withheld, because some people type
-- their number into the name field and this projection must not carry it.
create or replace function public.in_app_call_view(p_call_id uuid, p_viewer uuid)
returns json
language sql stable security definer set search_path = public
as $$
  select json_build_object(
    'id', c.id,
    'sessionId', c.session_id,
    'sessionTitle', s.title,
    'status', c.status,
    'myRole', case when c.caller_id = p_viewer then 'caller' else 'callee' end,
    'mySide', case when c.learner_id = p_viewer then 'learner' else 'partner' end,
    'otherName', case
                   when o.full_name is null or o.full_name ~ '[0-9]{6,}' then null
                   else o.full_name
                 end,
    'createdAt', c.created_at,
    'ringExpiresAt', c.ring_expires_at,
    'answeredAt', c.answered_at,
    'connectedAt', c.connected_at,
    'endedAt', c.ended_at,
    'endReason', c.end_reason,
    'endedByMe', case when c.ended_by is null then null else c.ended_by = p_viewer end,
    'durationSeconds', c.duration_seconds,
    'maxCallSeconds', c.max_call_seconds,
    'serverNow', now())
  from public.call_sessions c
  join public.sessions s on s.id = c.session_id
  left join public.profiles o
    on o.id = case when c.caller_id = p_viewer then c.callee_id else c.caller_id end
  where c.id = p_call_id;
$$;

-- The only path to a terminal state: stamps the end, computes the duration
-- (capped), purges the signals, records the transition. Idempotent - a
-- call already over is left exactly as it is.
create or replace function public.in_app_call_finish(
  p_call_id uuid, p_status text, p_reason text, p_actor uuid, p_at timestamptz
)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_call      public.call_sessions%rowtype;
  v_at        timestamptz;
  v_duration  int;
begin
  if p_status is null or p_status not in ('ended','missed','declined','failed','expired') then
    raise exception 'VALIDATION_FAILED: in_app_call=not_a_terminal_status';
  end if;

  select * into v_call from public.call_sessions c where c.id = p_call_id for update;
  if v_call.id is null or v_call.status in ('ended','missed','declined','failed','expired') then
    return;
  end if;

  v_at := greatest(coalesce(p_at, now()), v_call.created_at);
  if v_call.connected_at is not null then
    v_at := greatest(v_at, v_call.connected_at);
    v_duration := least(
      v_call.max_call_seconds,
      greatest(0, floor(extract(epoch from (v_at - v_call.connected_at)))::int));
  end if;

  update public.call_sessions c
     set status = p_status,
         end_reason = p_reason,
         ended_at = v_at,
         ended_by = p_actor,
         duration_seconds = v_duration
   where c.id = p_call_id;

  -- SDP and ICE candidates carry IP addresses. Nothing needs them once the
  -- call is over, so they do not outlive it.
  delete from public.call_signals s where s.call_id = p_call_id;

  insert into public.call_events (call_id, actor_id, from_status, to_status, reason)
  values (p_call_id, p_actor, v_call.status, p_status, p_reason);
end;
$$;

-- Apply whatever the clock has decided about one call. Returns its status
-- afterwards. Every user-facing function calls this before it reads or
-- writes a call, which is what makes expiry correct without a scheduler.
create or replace function public.in_app_call_settle(p_call_id uuid)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  v_call    public.call_sessions%rowtype;
  v_cfg     public.call_settings%rowtype;
  v_last    timestamptz;
  v_status  text;
begin
  select * into v_call from public.call_sessions c where c.id = p_call_id for update;
  if v_call.id is null then
    return null;
  end if;
  if v_call.status not in ('requested','ringing','accepted','connected') then
    return v_call.status;
  end if;

  select * into v_cfg from public.call_settings cs where cs.id = 1;

  if v_call.status in ('requested','ringing') then
    if now() >= v_call.ring_expires_at then
      -- `requested` never reached the callee's open app; `ringing` did and
      -- nobody answered. Different facts, so different words.
      perform public.in_app_call_finish(
        p_call_id,
        case when v_call.status = 'ringing' then 'missed' else 'expired' end,
        case when v_call.status = 'ringing' then 'missed' else 'expired' end,
        null, v_call.ring_expires_at);
    elsif v_call.caller_seen_at < now() - make_interval(secs => coalesce(v_cfg.caller_gone_seconds, 25)) then
      -- The caller's tab stopped polling mid-ring: nobody is there to answer.
      perform public.in_app_call_finish(p_call_id, 'ended', 'cancelled', null, v_call.caller_seen_at);
    end if;
  elsif v_call.status = 'accepted' then
    if now() >= v_call.answered_at + make_interval(secs => coalesce(v_cfg.connect_timeout_seconds, 60)) then
      perform public.in_app_call_finish(
        p_call_id, 'failed', 'connect_timeout', null,
        v_call.answered_at + make_interval(secs => coalesce(v_cfg.connect_timeout_seconds, 60)));
    end if;
  else
    v_last := least(v_call.caller_seen_at, coalesce(v_call.callee_seen_at, v_call.connected_at));
    if now() >= v_call.connected_at + make_interval(secs => v_call.max_call_seconds + 30) then
      perform public.in_app_call_finish(
        p_call_id, 'ended', 'max_duration', null,
        v_call.connected_at + make_interval(secs => v_call.max_call_seconds));
    elsif v_last < now() - make_interval(secs => coalesce(v_cfg.heartbeat_timeout_seconds, 60)) then
      perform public.in_app_call_finish(
        p_call_id, 'ended', 'lost', null, greatest(v_last, v_call.connected_at));
    end if;
  end if;

  select c.status into v_status from public.call_sessions c where c.id = p_call_id;
  return v_status;
end;
$$;

-- Settle every live call one person is part of.
create or replace function public.in_app_calls_settle_for(p_user uuid)
returns int
language plpgsql security definer set search_path = public
as $$
declare
  v_id  uuid;
  v_n   int := 0;
begin
  if p_user is null then
    return 0;
  end if;
  for v_id in
    select c.id from public.call_sessions c
     where (c.caller_id = p_user or c.callee_id = p_user)
       and c.status in ('requested','ringing','accepted','connected')
     order by c.created_at
     limit 20
  loop
    if public.in_app_call_settle(v_id) in ('ended','missed','declined','failed','expired') then
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end;
$$;

-- Settle a bounded batch of live calls platform-wide. Rows another request
-- is already working on are skipped rather than waited for.
create or replace function public.in_app_calls_settle_stale(p_limit int)
returns int
language plpgsql security definer set search_path = public
as $$
declare
  v_id  uuid;
  v_n   int := 0;
begin
  for v_id in
    select c.id from public.call_sessions c
     where c.status in ('requested','ringing','accepted','connected')
     order by c.created_at
     limit greatest(1, least(coalesce(p_limit, 50), 1000))
     for update skip locked
  loop
    if public.in_app_call_settle(v_id) in ('ended','missed','declined','failed','expired') then
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  USER-FACING RPCs — granted to authenticated, every one re-deriving who
--  the caller is from auth.uid() and the class, never from an argument.
-- ═══════════════════════════════════════════════════════════════════════

-- Who may I call about this class? Drives the class page. Takes no person
-- id, so it cannot be turned into a lookup of somebody else's seat.
create or replace function public.in_app_call_targets(p_session_id uuid)
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_uid      uuid := auth.uid();
  v_session  public.sessions%rowtype;
  v_side     text;
  v_reason   text;
  v_pr       text;
  v_allow    boolean;
  v_items    json[] := array[]::json[];
  v_row      record;
begin
  if v_uid is null then
    return json_build_object('enabled', false, 'side', null, 'eligible', false,
      'reason', 'not_signed_in', 'partnerAllowsCalls', null, 'targets', '[]'::json);
  end if;

  select * into v_session from public.sessions s where s.id = p_session_id;

  if v_session.id is not null and (
       v_session.mentor_id = v_uid
       or exists (select 1 from public.session_co_mentors cm
                   where cm.session_id = p_session_id and cm.mentor_id = v_uid
                     and cm.accepted_at is not null and cm.declined_at is null)) then
    v_side := 'partner';
  elsif v_session.id is not null and exists (
       select 1 from public.session_participants sp
        where sp.session_id = p_session_id and sp.user_id = v_uid) then
    v_side := 'learner';
  end if;

  if not public.call_flag_on_for(v_uid, case when v_side = 'partner' then 'mentor' else 'learner' end) then
    return json_build_object('enabled', false, 'side', v_side, 'eligible', false,
      'reason', 'feature_off', 'partnerAllowsCalls', null, 'targets', '[]'::json);
  end if;

  if v_side is null then
    return json_build_object('enabled', true, 'side', null, 'eligible', false,
      'reason', 'not_eligible', 'partnerAllowsCalls', null, 'targets', '[]'::json);
  end if;

  v_reason := public.in_app_call_class_reason(p_session_id);

  if v_side = 'learner' then
    v_reason := coalesce(v_reason, public.in_app_call_learner_reason(p_session_id, v_uid));
    if v_reason is null then
      for v_row in
        select x.partner_id, x.lead, pr.full_name
          from (select v_session.mentor_id as partner_id, true as lead
                union all
                select cm.mentor_id, false
                  from public.session_co_mentors cm
                 where cm.session_id = p_session_id
                   and cm.accepted_at is not null and cm.declined_at is null
                   and cm.mentor_id <> v_session.mentor_id) as x
          left join public.profiles pr on pr.id = x.partner_id
         order by x.lead desc, pr.full_name
      loop
        v_pr := public.in_app_call_partner_reason(p_session_id, v_row.partner_id);
        if v_pr is not null and v_pr <> 'partner_calls_off' then
          v_pr := 'unavailable';
        elsif v_pr is null and (public.in_app_call_pair_reason(v_uid, v_row.partner_id) is not null
              or not public.call_flag_on_for(v_row.partner_id, 'mentor')) then
          v_pr := 'unavailable';
        end if;
        v_items := v_items || json_build_object(
          'userId', v_row.partner_id,
          'name', case when v_row.full_name ~ '[0-9]{6,}' then null else v_row.full_name end,
          'side', 'partner',
          'lead', v_row.lead,
          'callable', v_pr is null,
          'reason', v_pr);
      end loop;
    end if;
    return json_build_object('enabled', true, 'side', 'learner',
      'eligible', v_reason is null and exists (
        select 1 from unnest(v_items) as t(item) where (t.item->>'callable')::boolean),
      'reason', v_reason,
      'partnerAllowsCalls', null,
      'targets', coalesce(to_json(v_items), '[]'::json));
  end if;

  -- Partner side.
  v_allow := coalesce((select pr.allow_learner_calls from public.partner_call_preferences pr
                        where pr.user_id = v_uid), false);
  v_pr := public.in_app_call_partner_reason(p_session_id, v_uid);
  v_reason := coalesce(v_reason, case when v_pr = 'partner_suspended' then 'caller_suspended' else v_pr end);

  if v_reason is null then
    for v_row in
      select sp.user_id, pr.full_name
        from public.session_participants sp
        left join public.profiles pr on pr.id = sp.user_id
       where sp.session_id = p_session_id
         and sp.seat_status = 'confirmed'
         and sp.user_id <> v_uid
       order by pr.full_name, sp.user_id
    loop
      if public.in_app_call_learner_reason(p_session_id, v_row.user_id) is null
         and public.in_app_call_pair_reason(v_row.user_id, v_uid) is null
         and public.call_flag_on_for(v_row.user_id, 'learner') then
        v_items := v_items || json_build_object(
          'userId', v_row.user_id,
          'name', case when v_row.full_name ~ '[0-9]{6,}' then null else v_row.full_name end,
          'side', 'learner',
          'lead', false,
          'callable', true,
          'reason', null);
      end if;
    end loop;
  end if;

  return json_build_object('enabled', true, 'side', 'partner',
    'eligible', v_reason is null and coalesce(array_length(v_items, 1), 0) > 0,
    'reason', v_reason,
    'partnerAllowsCalls', v_allow,
    'targets', coalesce(to_json(v_items), '[]'::json));
end;
$$;

-- Ring somebody. Idempotent for the pair: a second tap returns the live
-- call instead of starting another one.
create or replace function public.start_in_app_call(p_session_id uuid, p_callee_id uuid default null)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid       uuid := auth.uid();
  v_cfg       public.call_settings%rowtype;
  v_session   public.sessions%rowtype;
  v_side      text;
  v_learner   uuid;
  v_partner   uuid;
  v_callee    uuid;
  v_reason    text;
  v_existing  uuid;
  v_id        uuid;
  v_count     int;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED';
  end if;
  if p_session_id is null then
    raise exception 'VALIDATION_FAILED: in_app_call=session_required';
  end if;

  select * into v_cfg from public.call_settings cs where cs.id = 1;
  select * into v_session from public.sessions s where s.id = p_session_id;

  -- The caller's side comes from the class, never from the request.
  if v_session.id is not null and (
       v_session.mentor_id = v_uid
       or exists (select 1 from public.session_co_mentors cm
                   where cm.session_id = p_session_id and cm.mentor_id = v_uid
                     and cm.accepted_at is not null and cm.declined_at is null)) then
    v_side := 'partner';
    v_partner := v_uid;
    v_learner := p_callee_id;
    v_callee := p_callee_id;
  else
    v_side := 'learner';
    v_learner := v_uid;
    v_partner := coalesce(p_callee_id, v_session.mentor_id);
    v_callee := v_partner;
  end if;

  -- The caller's own switch, before anything about anybody is looked up.
  if not public.call_flag_on_for(v_uid, case when v_side = 'partner' then 'mentor' else 'learner' end) then
    raise exception 'FEATURE_DISABLED';
  end if;

  -- Somebody with no connection to the class learns nothing - not even
  -- whether the class exists.
  if v_session.id is null or (v_side = 'learner' and not exists (
       select 1 from public.session_participants sp
        where sp.session_id = p_session_id and sp.user_id = v_uid)) then
    raise exception 'FORBIDDEN: in_app_call=not_eligible';
  end if;

  v_reason := public.in_app_call_class_reason(p_session_id);
  if v_reason is not null then
    raise exception 'FORBIDDEN: in_app_call=%', v_reason;
  end if;

  if v_side = 'learner' then
    -- About the caller's own seat, so it is theirs to be told.
    v_reason := public.in_app_call_learner_reason(p_session_id, v_uid);
    if v_reason is not null then
      raise exception 'FORBIDDEN: in_app_call=%', v_reason;
    end if;
    v_reason := public.in_app_call_partner_reason(p_session_id, v_partner);
    if v_reason = 'not_eligible' then
      -- An explicit target that is not one of this class's partners.
      raise exception 'FORBIDDEN: in_app_call=not_eligible';
    elsif v_reason = 'partner_calls_off' then
      raise exception 'FORBIDDEN: in_app_call=partner_calls_off';
    elsif v_reason is not null then
      raise exception 'FORBIDDEN: in_app_call=unavailable';
    end if;
  else
    if v_callee is null then
      raise exception 'VALIDATION_FAILED: in_app_call=callee_required';
    end if;
    v_reason := public.in_app_call_partner_reason(p_session_id, v_uid);
    if v_reason = 'partner_suspended' then
      raise exception 'FORBIDDEN: in_app_call=caller_suspended';
    elsif v_reason is not null then
      raise exception 'FORBIDDEN: in_app_call=%', v_reason;
    end if;
    -- Anybody who is not a confirmed, unrefunded learner of THIS class is
    -- the same answer, so the partner side cannot probe other people.
    if public.in_app_call_learner_reason(p_session_id, v_learner) is not null then
      raise exception 'FORBIDDEN: in_app_call=not_eligible';
    end if;
  end if;

  if v_learner = v_partner then
    raise exception 'FORBIDDEN: in_app_call=not_eligible';
  end if;
  if public.in_app_call_pair_reason(v_learner, v_partner) is not null then
    raise exception 'FORBIDDEN: in_app_call=unavailable';
  end if;
  if not public.call_flag_on_for(v_callee, case when v_side = 'partner' then 'learner' else 'mentor' end) then
    raise exception 'FORBIDDEN: in_app_call=unavailable';
  end if;

  -- Serialise everything touching either person, in a fixed order so two
  -- crossing calls cannot deadlock.
  perform pg_advisory_xact_lock(hashtextextended('in_app_call:' || least(v_uid, v_callee)::text, 0));
  perform pg_advisory_xact_lock(hashtextextended('in_app_call:' || greatest(v_uid, v_callee)::text, 0));

  perform public.in_app_calls_settle_for(v_uid);
  perform public.in_app_calls_settle_for(v_callee);

  -- The pair already has a live call, whoever started it: that is the call.
  select c.id into v_existing
    from public.call_sessions c
   where least(c.caller_id, c.callee_id) = least(v_uid, v_callee)
     and greatest(c.caller_id, c.callee_id) = greatest(v_uid, v_callee)
     and c.status in ('requested','ringing','accepted','connected')
   order by c.created_at desc
   limit 1;
  if v_existing is not null then
    update public.call_sessions c
       set caller_seen_at = case when c.caller_id = v_uid then now() else c.caller_seen_at end,
           callee_seen_at = case when c.callee_id = v_uid then now() else c.callee_seen_at end
     where c.id = v_existing;
    return json_build_object('call', public.in_app_call_view(v_existing, v_uid), 'existing', true);
  end if;

  if exists (select 1 from public.call_sessions c
              where c.status in ('requested','ringing','accepted','connected')
                and (c.caller_id in (v_uid, v_callee) or c.callee_id in (v_uid, v_callee))) then
    raise exception 'CONFLICT: in_app_call=busy';
  end if;

  select count(*) into v_count from public.call_sessions c
   where c.caller_id = v_uid and c.created_at > now() - interval '1 day';
  if v_count >= coalesce(v_cfg.caller_daily_limit, 30) then
    raise exception 'RATE_LIMITED: in_app_call=daily_limit';
  end if;

  select count(*) into v_count from public.call_sessions c
   where c.caller_id = v_uid and c.callee_id = v_callee
     and c.created_at > now() - interval '1 hour';
  if v_count >= coalesce(v_cfg.pair_hourly_limit, 6) then
    raise exception 'RATE_LIMITED: in_app_call=pair_limit';
  end if;

  insert into public.call_sessions
    (session_id, caller_id, callee_id, learner_id, partner_id, status,
     ring_expires_at, max_call_seconds)
  values
    (p_session_id, v_uid, v_callee, v_learner, v_partner, 'requested',
     now() + make_interval(secs => coalesce(v_cfg.ring_seconds, 45)),
     coalesce(v_cfg.max_call_seconds, 900))
  returning id into v_id;

  insert into public.call_events (call_id, actor_id, from_status, to_status, reason)
  values (v_id, v_uid, null, 'requested', null);

  -- Opportunistic, bounded tidy-up so abandoned calls do not wait for a
  -- scheduler to stop counting as live.
  perform public.in_app_calls_settle_stale(25);

  return json_build_object('call', public.in_app_call_view(v_id, v_uid), 'existing', false);
end;
$$;

-- The callee's watcher. Fetching a requested call IS the delivery receipt:
-- it moves to `ringing`, which is how the caller can say "it is ringing"
-- honestly instead of guessing whether anybody has the app open.
create or replace function public.in_app_call_incoming()
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_call  public.call_sessions%rowtype;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED';
  end if;

  perform public.in_app_calls_settle_for(v_uid);

  select * into v_call
    from public.call_sessions c
   where c.callee_id = v_uid and c.status in ('requested','ringing')
   order by c.created_at desc
   limit 1
   for update;

  if v_call.id is null then
    return json_build_object('call', null);
  end if;
  if not public.call_flag_on_for(v_uid, case when v_call.learner_id = v_uid then 'learner' else 'mentor' end) then
    return json_build_object('call', null);
  end if;

  update public.call_sessions c
     set status = 'ringing',
         ringing_at = coalesce(c.ringing_at, now()),
         callee_seen_at = now()
   where c.id = v_call.id;

  if v_call.status = 'requested' then
    insert into public.call_events (call_id, actor_id, from_status, to_status, reason)
    values (v_call.id, v_uid, 'requested', 'ringing', null);
  end if;

  return json_build_object('call', public.in_app_call_view(v_call.id, v_uid));
end;
$$;

-- One participant's view of a call, the other side's signals since the
-- last one they saw, and the call's transitions. Doubles as the heartbeat.
-- Deliberately NOT gated on the flag: switching calls off must never strand
-- somebody who is already on one - `featureOn` tells the client instead.
create or replace function public.poll_in_app_call(p_call_id uuid, p_since bigint default 0)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid      uuid := auth.uid();
  v_call     public.call_sessions%rowtype;
  v_signals  json;
  v_events   json;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED';
  end if;

  select * into v_call from public.call_sessions c where c.id = p_call_id for update;
  if v_call.id is null or v_uid not in (v_call.caller_id, v_call.callee_id) then
    raise exception 'NOT_FOUND: in_app_call=no_such_call';
  end if;

  perform public.in_app_call_settle(p_call_id);

  update public.call_sessions c
     set caller_seen_at = case when c.caller_id = v_uid then now() else c.caller_seen_at end,
         callee_seen_at = case when c.callee_id = v_uid then now() else c.callee_seen_at end
   where c.id = p_call_id
     and c.status in ('requested','ringing','accepted','connected');

  select coalesce(json_agg(json_build_object(
           'id', x.id, 'kind', x.kind, 'payload', x.payload, 'createdAt', x.created_at)
           order by x.id), '[]'::json)
    into v_signals
    from (select s.id, s.kind, s.payload, s.created_at
            from public.call_signals s
           where s.call_id = p_call_id
             and s.sender_id <> v_uid
             and s.id > coalesce(p_since, 0)
           order by s.id
           limit 200) as x;

  select coalesce(json_agg(json_build_object(
           'from', e.from_status, 'to', e.to_status, 'reason', e.reason,
           'byMe', e.actor_id = v_uid, 'at', e.created_at)
           order by e.id), '[]'::json)
    into v_events
    from public.call_events e
   where e.call_id = p_call_id;

  return json_build_object(
    'call', public.in_app_call_view(p_call_id, v_uid),
    'signals', v_signals,
    'events', v_events,
    'featureOn', public.call_flag_on_for(
      v_uid, case when v_call.learner_id = v_uid then 'learner' else 'mentor' end));
end;
$$;

-- One offer, answer or ICE candidate. Participants only, size-capped,
-- count-capped, and only while the call is live. `hangup` ends the call.
create or replace function public.post_in_app_call_signal(p_call_id uuid, p_kind text, p_payload jsonb)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_call    public.call_sessions%rowtype;
  v_cfg     public.call_settings%rowtype;
  v_status  text;
  v_count   int;
  v_id      bigint;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED';
  end if;
  if p_kind is null or p_kind not in ('offer','answer','ice','hangup') then
    raise exception 'VALIDATION_FAILED: in_app_call=bad_signal_kind';
  end if;

  select * into v_call from public.call_sessions c where c.id = p_call_id for update;
  if v_call.id is null or v_uid not in (v_call.caller_id, v_call.callee_id) then
    raise exception 'NOT_FOUND: in_app_call=no_such_call';
  end if;

  if p_kind = 'hangup' then
    return json_build_object('id', null,
      'call', (public.end_in_app_call(p_call_id, 'hangup'))->'call');
  end if;

  if not public.call_flag_on_for(v_uid, case when v_call.learner_id = v_uid then 'learner' else 'mentor' end) then
    raise exception 'FEATURE_DISABLED';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'VALIDATION_FAILED: in_app_call=bad_signal_payload';
  end if;
  if octet_length(p_payload::text) > 16384 then
    raise exception 'VALIDATION_FAILED: in_app_call=signal_too_large';
  end if;

  v_status := public.in_app_call_settle(p_call_id);
  if v_status not in ('requested','ringing','accepted','connected') then
    raise exception 'CONFLICT: in_app_call=call_over';
  end if;
  if p_kind = 'offer' and v_uid <> v_call.caller_id then
    raise exception 'FORBIDDEN: in_app_call=offer_from_callee';
  end if;
  if p_kind = 'answer' and (v_uid <> v_call.callee_id or v_status not in ('accepted','connected')) then
    raise exception 'CONFLICT: in_app_call=answer_before_accept';
  end if;

  select * into v_cfg from public.call_settings cs where cs.id = 1;
  select count(*) into v_count from public.call_signals s where s.call_id = p_call_id;
  if v_count >= coalesce(v_cfg.max_signals_per_call, 300) then
    raise exception 'RATE_LIMITED: in_app_call=signal_limit';
  end if;

  insert into public.call_signals (call_id, sender_id, kind, payload)
  values (p_call_id, v_uid, p_kind, p_payload)
  returning id into v_id;

  update public.call_sessions c
     set caller_seen_at = case when c.caller_id = v_uid then now() else c.caller_seen_at end,
         callee_seen_at = case when c.callee_id = v_uid then now() else c.callee_seen_at end
   where c.id = p_call_id;

  return json_build_object('id', v_id);
end;
$$;

-- The callee answers. Accept re-checks the whole relationship, because a
-- refund, a block or a switched-off preference can land while it rings.
create or replace function public.respond_in_app_call(p_call_id uuid, p_action text, p_device text default null)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_call    public.call_sessions%rowtype;
  v_status  text;
  v_device  text := coalesce(nullif(btrim(coalesce(p_device, '')), ''), 'unspecified');
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED';
  end if;
  if p_action is null or p_action not in ('accept','decline') then
    raise exception 'VALIDATION_FAILED: in_app_call=bad_action';
  end if;
  if v_device !~ '^[A-Za-z0-9_-]{8,64}$' then
    raise exception 'VALIDATION_FAILED: in_app_call=bad_device';
  end if;

  select * into v_call from public.call_sessions c where c.id = p_call_id for update;
  if v_call.id is null or v_uid not in (v_call.caller_id, v_call.callee_id) then
    raise exception 'NOT_FOUND: in_app_call=no_such_call';
  end if;
  if v_uid <> v_call.callee_id then
    raise exception 'FORBIDDEN: in_app_call=not_callee';
  end if;

  v_status := public.in_app_call_settle(p_call_id);

  if p_action = 'decline' then
    if v_status in ('requested','ringing') then
      perform public.in_app_call_finish(p_call_id, 'declined', 'declined', v_uid, now());
    end if;
    return json_build_object('call', public.in_app_call_view(p_call_id, v_uid), 'claimed', false);
  end if;

  if v_status in ('accepted','connected') then
    -- Idempotent for the tab that answered; "answered elsewhere" for any other.
    return json_build_object('call', public.in_app_call_view(p_call_id, v_uid),
      'claimed', v_call.answer_device is not distinct from v_device);
  end if;
  if v_status not in ('requested','ringing') then
    return json_build_object('call', public.in_app_call_view(p_call_id, v_uid), 'claimed', false);
  end if;

  if not public.call_flag_on_for(v_uid, case when v_call.learner_id = v_uid then 'learner' else 'mentor' end) then
    perform public.in_app_call_finish(p_call_id, 'failed', 'switched_off', v_uid, now());
    return json_build_object('call', public.in_app_call_view(p_call_id, v_uid), 'claimed', false);
  end if;
  if public.in_app_call_reason(v_call.session_id, v_call.learner_id, v_call.partner_id) is not null then
    perform public.in_app_call_finish(p_call_id, 'failed', 'ineligible', v_uid, now());
    return json_build_object('call', public.in_app_call_view(p_call_id, v_uid), 'claimed', false);
  end if;

  update public.call_sessions c
     set status = 'accepted',
         answered_at = now(),
         answer_device = v_device,
         ringing_at = coalesce(c.ringing_at, now()),
         callee_seen_at = now()
   where c.id = p_call_id;

  insert into public.call_events (call_id, actor_id, from_status, to_status, reason)
  values (p_call_id, v_uid, v_status, 'accepted', null);

  return json_build_object('call', public.in_app_call_view(p_call_id, v_uid), 'claimed', true);
end;
$$;

-- A browser reports its peer connection reached `connected`. Either side
-- may report it; the second report changes nothing.
create or replace function public.mark_in_app_call_connected(p_call_id uuid)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_call    public.call_sessions%rowtype;
  v_status  text;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED';
  end if;

  select * into v_call from public.call_sessions c where c.id = p_call_id for update;
  if v_call.id is null or v_uid not in (v_call.caller_id, v_call.callee_id) then
    raise exception 'NOT_FOUND: in_app_call=no_such_call';
  end if;

  v_status := public.in_app_call_settle(p_call_id);
  if v_status = 'accepted' then
    update public.call_sessions c
       set status = 'connected',
           connected_at = now(),
           caller_seen_at = case when c.caller_id = v_uid then now() else c.caller_seen_at end,
           callee_seen_at = case when c.callee_id = v_uid then now() else coalesce(c.callee_seen_at, now()) end
     where c.id = p_call_id;
    insert into public.call_events (call_id, actor_id, from_status, to_status, reason)
    values (p_call_id, v_uid, 'accepted', 'connected', null);
  end if;

  return json_build_object('call', public.in_app_call_view(p_call_id, v_uid));
end;
$$;

-- Hang up, cancel, or report a failure. Never gated on the flag - ending a
-- call must always work - and idempotent, so a second hang-up is harmless.
create or replace function public.end_in_app_call(p_call_id uuid, p_reason text default 'hangup')
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid         uuid := auth.uid();
  v_call        public.call_sessions%rowtype;
  v_status      text;
  v_reason      text := coalesce(nullif(btrim(coalesce(p_reason, '')), ''), 'hangup');
  v_to          text;
  v_end_reason  text;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED';
  end if;
  if v_reason not in ('hangup','connect_failed','max_duration','switched_off','lost') then
    raise exception 'VALIDATION_FAILED: in_app_call=bad_end_reason';
  end if;

  select * into v_call from public.call_sessions c where c.id = p_call_id for update;
  if v_call.id is null or v_uid not in (v_call.caller_id, v_call.callee_id) then
    raise exception 'NOT_FOUND: in_app_call=no_such_call';
  end if;

  v_status := public.in_app_call_settle(p_call_id);
  if v_status in ('ended','missed','declined','failed','expired') then
    return json_build_object('call', public.in_app_call_view(p_call_id, v_uid), 'alreadyEnded', true);
  end if;

  if v_status in ('requested','ringing') then
    if v_uid = v_call.caller_id then
      v_to := 'ended';
      v_end_reason := 'cancelled';
    else
      v_to := 'declined';
      v_end_reason := 'declined';
    end if;
  elsif v_status = 'accepted' then
    if v_reason in ('connect_failed','switched_off') then
      v_to := 'failed';
    else
      v_to := 'ended';
    end if;
    v_end_reason := v_reason;
  else
    v_to := 'ended';
    v_end_reason := case when v_reason = 'connect_failed' then 'connection_lost' else v_reason end;
  end if;

  perform public.in_app_call_finish(p_call_id, v_to, v_end_reason, v_uid, now());
  return json_build_object('call', public.in_app_call_view(p_call_id, v_uid), 'alreadyEnded', false);
end;
$$;

-- The partner's switch. Turning it ON needs the feature on; turning it OFF
-- never does, because switching yourself off is always the safe direction.
create or replace function public.set_partner_call_preference(p_allow boolean)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED';
  end if;
  if p_allow is null then
    raise exception 'VALIDATION_FAILED: in_app_call=preference_required';
  end if;
  if not exists (select 1 from public.role_memberships m
                  where m.user_id = v_uid and m.role = 'mentor' and m.status = 'active') then
    raise exception 'ROLE_NOT_HELD';
  end if;
  if p_allow and not public.call_flag_on_for(v_uid, 'mentor') then
    raise exception 'FEATURE_DISABLED';
  end if;

  insert into public.partner_call_preferences (user_id, allow_learner_calls)
  values (v_uid, p_allow)
  on conflict (user_id) do update
     set allow_learner_calls = excluded.allow_learner_calls,
         updated_at = now();

  return json_build_object('isPartner', true, 'allowLearnerCalls', p_allow);
end;
$$;

create or replace function public.my_partner_call_preference()
returns json
language sql stable security definer set search_path = public
as $$
  select json_build_object(
    'isPartner', exists (select 1 from public.role_memberships m
                          where m.user_id = auth.uid() and m.role = 'mentor' and m.status = 'active'),
    'allowLearnerCalls', coalesce((select p.allow_learner_calls from public.partner_call_preferences p
                                    where p.user_id = auth.uid()), false));
$$;

-- For a scheduler, if the owner chooses to run one: settle what the clock
-- has decided and purge any signals a finished call still holds. NEW and
-- unwired - no existing sweep calls it. Lazy settling already keeps every
-- answer correct; this only bounds how long leftovers sit.
create or replace function public.sweep_in_app_calls()
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_settled  int;
  v_purged   int;
begin
  if auth.uid() is not null and not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;

  v_settled := public.in_app_calls_settle_stale(500);

  with gone as (
    delete from public.call_signals s
     using public.call_sessions c
     where c.id = s.call_id
       and c.status in ('ended','missed','declined','failed','expired')
    returning 1
  )
  select count(*) into v_purged from gone;

  return json_build_object('settled', v_settled, 'purgedSignals', v_purged);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  GRANTS — named roles, not just PUBLIC (225).
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  sig text;
begin
  foreach sig in array array[
    'call_flag_on_for(uuid,text)',
    'in_app_call_class_reason(uuid)',
    'in_app_call_learner_reason(uuid,uuid)',
    'in_app_call_partner_reason(uuid,uuid)',
    'in_app_call_pair_reason(uuid,uuid)',
    'in_app_call_reason(uuid,uuid,uuid)',
    'in_app_call_view(uuid,uuid)',
    'in_app_call_finish(uuid,text,text,uuid,timestamptz)',
    'in_app_call_settle(uuid)',
    'in_app_calls_settle_for(uuid)',
    'in_app_calls_settle_stale(integer)',
    'sweep_in_app_calls()'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', sig);
    execute format('grant execute on function public.%s to service_role', sig);
  end loop;

  foreach sig in array array[
    'in_app_call_targets(uuid)',
    'start_in_app_call(uuid,uuid)',
    'in_app_call_incoming()',
    'poll_in_app_call(uuid,bigint)',
    'post_in_app_call_signal(uuid,text,jsonb)',
    'respond_in_app_call(uuid,text,text)',
    'mark_in_app_call_connected(uuid)',
    'end_in_app_call(uuid,text)',
    'set_partner_call_preference(boolean)',
    'my_partner_call_preference()'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', sig);
    execute format('grant execute on function public.%s to authenticated, service_role', sig);
  end loop;
end $$;

-- ═══════════════════════════════════════════════════════════════════════
--  THE FLAG — ships OFF.
--
--  `rollout = 'none'` is the off switch; `enabled` is derived from it by
--  sync_flag_rollout (125) and anything written to it is discarded (177).
--  The audiences are explicit and PRE-STAGED: learners and partners the
--  moment an admin turns the master on, signed-out visitors never. That is
--  what makes it the one on/off switch the owner asked for, and rollout
--  'none' still resolves OFF for every audience (flagSeedConsistency).
-- ═══════════════════════════════════════════════════════════════════════
insert into public.feature_flags (
  key, label, description, category, risk_level, lifecycle,
  rollout, learner_enabled, mentor_enabled, anonymous_enabled,
  is_guardrail, is_connected, parent_key
) values (
  'enableInAppCalls',
  'In-app voice calls',
  'Let a learner and the partner of a class they share call each other inside the app, so neither phone number is ever shown. Free peer-to-peer audio with public STUN. A TURN relay is optional and absent by default, so some network pairs cannot connect. The other person must have the app open - there is no push. Calls are never recorded. Partners must also switch calls on for themselves.',
  'delivery', 'high', 'beta',
  'none', true, true, false,
  false, true, null
)
on conflict (key) do update set
  label = excluded.label,
  description = excluded.description,
  category = excluded.category,
  risk_level = excluded.risk_level,
  lifecycle = excluded.lifecycle,
  learner_enabled = true,
  mentor_enabled = true,
  anonymous_enabled = false,
  is_guardrail = false,
  is_connected = true,
  parent_key = null,
  rollout = 'none';

-- ═══════════════════════════════════════════════════════════════════════
--  PROVE IT — structure, grants and isolation. Applying is not running.
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_flag  public.feature_flags%rowtype;
  v_fn    record;
  v_mine  text[] := array[
    'call_flag_on_for','in_app_call_class_reason','in_app_call_learner_reason',
    'in_app_call_partner_reason','in_app_call_pair_reason','in_app_call_reason',
    'in_app_call_view','in_app_call_finish','in_app_call_settle',
    'in_app_calls_settle_for','in_app_calls_settle_stale','in_app_call_targets',
    'start_in_app_call','in_app_call_incoming','poll_in_app_call',
    'post_in_app_call_signal','respond_in_app_call','mark_in_app_call_connected',
    'end_in_app_call','set_partner_call_preference','my_partner_call_preference',
    'sweep_in_app_calls'];
  v_public text[] := array[
    'in_app_call_targets','start_in_app_call','in_app_call_incoming','poll_in_app_call',
    'post_in_app_call_signal','respond_in_app_call','mark_in_app_call_connected',
    'end_in_app_call','set_partner_call_preference','my_partner_call_preference'];
  v_def   text;
begin
  -- The flag ships off, with the audiences stated.
  select * into v_flag from public.feature_flags where key = 'enableInAppCalls';
  if v_flag.key is null then
    raise exception '229: enableInAppCalls was not created';
  end if;
  if v_flag.rollout <> 'none' or v_flag.enabled is not false then
    raise exception '229: enableInAppCalls must ship off (rollout=%, enabled=%)', v_flag.rollout, v_flag.enabled;
  end if;
  if v_flag.learner_enabled is not true or v_flag.mentor_enabled is not true
     or v_flag.anonymous_enabled is not false or v_flag.is_connected is not true
     or v_flag.parent_key is not null then
    raise exception '229: enableInAppCalls audiences/connection are not as declared';
  end if;

  -- RLS on every table, and a policy on each.
  if exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
              where n.nspname = 'public'
                and c.relname in ('call_settings','partner_call_preferences','call_sessions','call_signals','call_events')
                and not c.relrowsecurity) then
    raise exception '229: a call table is missing row level security';
  end if;
  if (select count(distinct tablename) from pg_policies
       where schemaname = 'public'
         and tablename in ('call_settings','partner_call_preferences','call_sessions','call_signals','call_events')) <> 5 then
    raise exception '229: a call table has no policy';
  end if;
  if exists (select 1 from pg_policies
              where schemaname = 'public'
                and tablename in ('call_settings','partner_call_preferences','call_sessions','call_signals','call_events')
                and cmd <> 'SELECT') then
    raise exception '229: a call table has a write policy - every write must be an RPC';
  end if;

  -- Grants. Checked here because the PGlite harness re-grants EXECUTE on
  -- everything AFTER the chain, so no test there can see a revoke.
  for v_fn in
    select p.oid, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = any (v_mine)
  loop
    if has_function_privilege('anon', v_fn.oid, 'execute') then
      raise exception '229: % is executable by anon', v_fn.proname;
    end if;
    if not (v_fn.proname = any (v_public)) and has_function_privilege('authenticated', v_fn.oid, 'execute') then
      raise exception '229: internal helper % is executable by authenticated', v_fn.proname;
    end if;
    if v_fn.proname = any (v_public) and not has_function_privilege('authenticated', v_fn.oid, 'execute') then
      raise exception '229: % is not executable by authenticated - the feature could not run', v_fn.proname;
    end if;
  end loop;
  if has_table_privilege('anon', 'public.call_sessions', 'select')
     or has_table_privilege('anon', 'public.call_signals', 'select')
     or has_table_privilege('authenticated', 'public.call_sessions', 'insert')
     or has_table_privilege('authenticated', 'public.call_signals', 'update') then
    raise exception '229: call tables carry a table grant they must not';
  end if;

  -- Isolation, direction 1: nothing in this file writes payment tables or
  -- touches recommendations, search or LeadOps.
  for v_fn in
    select p.oid, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = any (v_mine)
  loop
    v_def := lower(pg_get_functiondef(v_fn.oid));
    if v_def ~ '(insert\s+into|update|delete\s+from)\s+public\.(payment|refund|payout|invoice|credit|order_|ledger)'
       or v_def ~ 'public\.(recommend|search_|learner_search|product_events|lead_|crm_)' then
      raise exception '229: % reaches a payments, recommendations, search or LeadOps table', v_fn.proname;
    end if;
  end loop;

  -- Isolation, direction 2: no function outside this file reads a call
  -- table, so calls cannot quietly become a ranking or sales signal.
  for v_fn in
    select p.oid, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prokind = 'f' and not (p.proname = any (v_mine))
       and not exists (select 1 from pg_depend d
                        where d.objid = p.oid and d.classid = 'pg_proc'::regclass and d.deptype = 'e')
  loop
    v_def := lower(pg_get_functiondef(v_fn.oid));
    if v_def ~ '\m(call_sessions|call_signals|call_events|partner_call_preferences|call_settings)\M' then
      raise exception '229: % reads a call table - calls must not feed other features', v_fn.proname;
    end if;
  end loop;
end $$;

-- ═══════════════════════════════════════════════════════════════════════
--  PROVE IT — behaviour. One block, one savepoint, one rollback (214's
--  lesson: two blocks commit the first half). It builds a disposable class
--  and four people, turns the flag on, and drives a whole call through
--  every user-facing function, then rolls everything back. A database
--  where the fixture cannot be arranged says so and skips; a function that
--  cannot run fails the migration.
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_partner   uuid := gen_random_uuid();
  v_learner   uuid := gen_random_uuid();
  v_unpaid    uuid := gen_random_uuid();
  v_stranger  uuid := gen_random_uuid();
  v_session   uuid := gen_random_uuid();
  v_track     text;
  v_stage     text := 'arrange';
  v_res       json;
  v_call      uuid;
  v_call2     uuid;
  v_n         int;
begin
  begin
    select v.key into v_track from public.verticals v
     where v.enabled and v.key <> 'general' order by v.key limit 1;
    if v_track is null then
      raise exception 'in-app-call-probe-skip: no enabled track';
    end if;

    insert into auth.users (id) values (v_partner), (v_learner), (v_unpaid), (v_stranger);
    insert into public.profiles (id, full_name) values
      (v_partner, '229 probe partner'), (v_learner, '229 probe learner'),
      (v_unpaid, '229 probe unpaid'), (v_stranger, '229 probe stranger')
      on conflict (id) do update set full_name = excluded.full_name;
    insert into public.role_memberships (user_id, role, status) values
      (v_partner, 'mentor', 'active'), (v_partner, 'learner', 'active'),
      (v_learner, 'learner', 'active'), (v_unpaid, 'learner', 'active'),
      (v_stranger, 'learner', 'active')
      on conflict (user_id, role) do update set status = 'active';
    insert into public.mentor_profiles (user_id, verified_title) values (v_partner, '229 probe qualifier');
    insert into public.mentor_credentials (user_id, domain, verified_title, evidence_class)
      values (v_partner, v_track, '229 probe qualifier', 'document');
    insert into public.sessions
      (id, mentor_id, title, vertical_key, price_paise, mode, language,
       scheduled_at, duration_minutes, timezone, floor_learners, capacity, status)
    values (v_session, v_partner, '229 probe class', v_track, 10000, 'video', 'en',
            now() + interval '3 days', 60, 'Asia/Kolkata', 1, 10, 'scheduled');
    insert into public.session_participants (session_id, user_id, seat_status)
      values (v_session, v_learner, 'confirmed'), (v_session, v_unpaid, 'reserved');
    insert into public.partner_call_preferences (user_id, allow_learner_calls) values (v_partner, true);

    update public.feature_flags
       set rollout = 'all', learner_enabled = true, mentor_enabled = true
     where key = 'enableInAppCalls';

    v_stage := 'act';

    -- The learner rings the partner.
    perform set_config('request.jwt.claim.sub', v_learner::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_learner::text, 'role', 'authenticated')::text, true);
    v_res := public.start_in_app_call(v_session, null);
    v_call := (v_res->'call'->>'id')::uuid;
    if v_res->'call'->>'status' <> 'requested' or v_res->'call'->>'myRole' <> 'caller' then
      raise exception '229: a new call should be requested, as the caller - got %', v_res;
    end if;
    if (public.in_app_call_targets(v_session)->>'eligible')::boolean is not true then
      raise exception '229: a confirmed learner should be offered the partner';
    end if;

    -- A second tap is the same call.
    v_res := public.start_in_app_call(v_session, v_partner);
    if (v_res->'call'->>'id')::uuid <> v_call or (v_res->>'existing')::boolean is not true then
      raise exception '229: a double tap started a second call';
    end if;

    -- IDOR: an explicit target who is not this class's partner.
    begin
      perform public.start_in_app_call(v_session, v_stranger);
      raise exception '229: a learner rang somebody who is not the partner';
    exception when others then
      if sqlerrm not like '%in_app_call=not_eligible%' then raise; end if;
    end;

    -- An unpaid seat is not a seat.
    perform set_config('request.jwt.claim.sub', v_unpaid::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_unpaid::text, 'role', 'authenticated')::text, true);
    begin
      perform public.start_in_app_call(v_session, null);
      raise exception '229: a reserved, unpaid seat was allowed to call';
    exception when others then
      if sqlerrm not like '%in_app_call=seat_not_confirmed%' then raise; end if;
    end;

    -- A stranger learns nothing.
    perform set_config('request.jwt.claim.sub', v_stranger::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_stranger::text, 'role', 'authenticated')::text, true);
    begin
      perform public.start_in_app_call(v_session, v_partner);
      raise exception '229: an unrelated person was allowed to call';
    exception when others then
      if sqlerrm not like '%in_app_call=not_eligible%' then raise; end if;
    end;
    begin
      perform public.poll_in_app_call(v_call, 0);
      raise exception '229: a third person could read the call';
    exception when others then
      if sqlerrm not like 'NOT_FOUND%' then raise; end if;
    end;

    -- The partner's open app picks it up: requested -> ringing.
    perform set_config('request.jwt.claim.sub', v_partner::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_partner::text, 'role', 'authenticated')::text, true);
    v_res := public.in_app_call_incoming();
    if (v_res->'call'->>'id')::uuid is distinct from v_call or v_res->'call'->>'status' <> 'ringing' then
      raise exception '229: the callee did not see the call ringing - got %', v_res;
    end if;

    -- Offer from the caller.
    perform set_config('request.jwt.claim.sub', v_learner::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_learner::text, 'role', 'authenticated')::text, true);
    perform public.post_in_app_call_signal(v_call, 'offer', jsonb_build_object('type', 'offer', 'sdp', 'v=0 probe'));
    begin
      perform public.post_in_app_call_signal(v_call, 'ice',
        jsonb_build_object('candidate', repeat('x', 17000)));
      raise exception '229: an oversized signal was stored';
    exception when others then
      if sqlerrm not like '%signal_too_large%' then raise; end if;
    end;

    -- The partner accepts, reads the offer, answers.
    perform set_config('request.jwt.claim.sub', v_partner::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_partner::text, 'role', 'authenticated')::text, true);
    v_res := public.respond_in_app_call(v_call, 'accept', 'probe-device-1');
    if v_res->'call'->>'status' <> 'accepted' or (v_res->>'claimed')::boolean is not true then
      raise exception '229: accept did not take - got %', v_res;
    end if;
    v_res := public.respond_in_app_call(v_call, 'accept', 'probe-device-2');
    if (v_res->>'claimed')::boolean is not false then
      raise exception '229: a second tab could claim an answered call';
    end if;
    v_res := public.poll_in_app_call(v_call, 0);
    if json_array_length(v_res->'signals') <> 1 or v_res->'signals'->0->>'kind' <> 'offer' then
      raise exception '229: the callee did not receive the offer - got %', v_res->'signals';
    end if;
    perform public.post_in_app_call_signal(v_call, 'answer', jsonb_build_object('type', 'answer', 'sdp', 'v=0 probe'));
    v_res := public.mark_in_app_call_connected(v_call);
    if v_res->'call'->>'status' <> 'connected' then
      raise exception '229: the call did not connect - got %', v_res;
    end if;

    -- The caller hangs up; a second hang-up is harmless.
    perform set_config('request.jwt.claim.sub', v_learner::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_learner::text, 'role', 'authenticated')::text, true);
    v_res := public.end_in_app_call(v_call, 'hangup');
    if v_res->'call'->>'status' <> 'ended' or (v_res->'call'->>'durationSeconds') is null then
      raise exception '229: hang-up did not end the call with a duration - got %', v_res;
    end if;
    v_res := public.end_in_app_call(v_call, 'hangup');
    if (v_res->>'alreadyEnded')::boolean is not true then
      raise exception '229: a duplicate hang-up was not idempotent';
    end if;
    select count(*) into v_n from public.call_signals s where s.call_id = v_call;
    if v_n <> 0 then
      raise exception '229: signals outlived the call (% left)', v_n;
    end if;
    select count(*) into v_n from public.call_events e where e.call_id = v_call;
    if v_n < 5 then
      raise exception '229: expected at least 5 transitions, found %', v_n;
    end if;

    -- Unanswered: the ring window passes -> missed.
    v_res := public.start_in_app_call(v_session, null);
    v_call2 := (v_res->'call'->>'id')::uuid;
    perform set_config('request.jwt.claim.sub', v_partner::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_partner::text, 'role', 'authenticated')::text, true);
    perform public.in_app_call_incoming();
    update public.call_sessions set ring_expires_at = now() - interval '1 second' where id = v_call2;
    v_res := public.poll_in_app_call(v_call2, 0);
    if v_res->'call'->>'status' <> 'missed' then
      raise exception '229: an unanswered ring should be missed - got %', v_res->'call'->>'status';
    end if;

    -- Rate limit: two calls this hour against a limit of two.
    update public.call_settings set pair_hourly_limit = 2 where id = 1;
    perform set_config('request.jwt.claim.sub', v_learner::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_learner::text, 'role', 'authenticated')::text, true);
    begin
      perform public.start_in_app_call(v_session, null);
      raise exception '229: the pair rate limit did not hold';
    exception when others then
      if sqlerrm not like 'RATE_LIMITED%' then raise; end if;
    end;

    -- Only a partner may set the partner switch.
    begin
      perform public.set_partner_call_preference(true);
      raise exception '229: a learner set the partner call switch';
    exception when others then
      if sqlerrm not like 'ROLE_NOT_HELD%' then raise; end if;
    end;

    -- The bulk sweep runs (as the service role it is meant for).
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
    perform public.sweep_in_app_calls();

    raise exception 'in-app-call-probe-rollback';
  exception when others then
    if sqlerrm like 'in-app-call-probe-rollback%' then
      raise notice '229: an in-app call ran end to end - start, ring, signal, accept, connect, hang up, miss, rate limit - and was rolled back';
    elsif sqlerrm like 'in-app-call-probe-skip%' then
      raise notice '229: in-app call probe SKIPPED - %', sqlerrm;
    elsif v_stage = 'arrange' then
      raise notice '229: in-app call probe SKIPPED - could not arrange a fixture (%)', sqlerrm;
    elsif sqlerrm like '229:%' then
      raise;
    else
      raise exception '229: the in-app call functions are not callable: % (%)', sqlerrm, sqlstate;
    end if;
  end;
end $$;

do $$
declare
  v_flag public.feature_flags%rowtype;
begin
  select * into v_flag from public.feature_flags where key = 'enableInAppCalls';
  if v_flag.rollout <> 'none' or v_flag.enabled is not false then
    raise exception '229: the probe did not roll back - enableInAppCalls is on (rollout=%)', v_flag.rollout;
  end if;
  if exists (select 1 from public.call_sessions) or exists (select 1 from public.partner_call_preferences) then
    raise exception '229: the probe left call rows behind - the rollback did not take';
  end if;
  if (select pair_hourly_limit from public.call_settings where id = 1) <> 6 then
    raise exception '229: the probe left call_settings changed';
  end if;
end $$;
