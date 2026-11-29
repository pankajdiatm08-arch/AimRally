-- ═══════════════════════════════════════════════════════════════════════
--  015 — Scheduling: rescheduling, cancellation and no-show (S4.3–S4.5)
--
--  These ship together because they share ONE state machine. Built
--  separately they drift, and "completed then cancelled" becomes reachable.
--
--  Three decisions from the spec that are not negotiable, and why:
--
--  1. STATE TRANSITIONS ARE ENFORCED BY TRIGGER. There are now eight states.
--     Ad-hoc checks in eight route handlers will disagree with each other
--     eventually; a transition table cannot.
--
--  2. RESCHEDULE AND CANCEL SHARE ONE PARTICIPANT-RESPONSE PATH. Accept or
--     withdraw, with a `refund_required` flag that is ALWAYS FALSE today
--     because every session is free. When payments arrive that flag becomes
--     the trigger — not a rewrite of the flow. Building a free-only path we
--     would have to unpick is the expensive mistake here.
--
--  3. NO-SHOW IS DETECTED BY THE SWEEP, NOT BY A PAGE VISIT. It fires on a
--     timer. And it distinguishes `mentor_no_show` (learners came, mentor
--     did not) from `not_held` (nobody came) — branding a mentor for an
--     empty room would be unjust and would make the flag meaningless.
-- ═══════════════════════════════════════════════════════════════════════

-- ── Extend the session lifecycle ──────────────────────────────────────
alter table public.sessions drop constraint if exists sessions_status_check;

alter table public.sessions
  add constraint sessions_status_check
  check (status in ('scheduled','confirmed','live','completed',
                    'cancelled','mentor_no_show','not_held'));

alter table public.sessions
  add column mentor_joined_at   timestamptz,
  add column reschedule_count   int not null default 0 check (reschedule_count >= 0),
  add column cancelled_at       timestamptz,
  add column cancelled_by       uuid references public.profiles(id),
  add column no_show_contest    text,
  add column no_show_contested_at timestamptz;

comment on column public.sessions.mentor_joined_at is
  'Set when the mentor joins. Its absence past the grace period is what distinguishes a no-show from a delivered session.';
comment on column public.sessions.reschedule_count is
  'Capped at 2 by enforce_reschedule_limit. A third change means the mentor should cancel instead - endless movement is worse for a learner than a clean cancellation.';

-- Repeated late reschedules affect ranking (F25 scenario 6).
alter table public.mentor_profiles
  add column late_reschedule_count int not null default 0
    check (late_reschedule_count >= 0);

-- ── Participant responses to a schedule change ────────────────────────
alter table public.session_participants
  add column response        text not null default 'pending'
                             check (response in ('pending','accepted','withdrawn')),
  add column responded_at    timestamptz,
  -- ALWAYS false today: every session is free. This is the hook payments
  -- will use, so the flow does not have to be rebuilt.
  add column refund_required boolean not null default false;

comment on column public.session_participants.refund_required is
  'Always false while all sessions are free. Payments will set this on withdrawal after a reschedule or cancellation, rather than replacing the response flow.';

-- ── The change log ────────────────────────────────────────────────────
create table public.session_schedule_changes (
  id             uuid primary key default gen_random_uuid(),
  session_id     uuid not null references public.sessions(id) on delete cascade,
  changed_by     uuid not null references public.profiles(id),

  kind           text not null check (kind in ('reschedule','cancel')),
  old_starts_at  timestamptz not null,
  new_starts_at  timestamptz,
  reason         text not null check (length(trim(reason)) >= 3),

  -- Recorded rather than derived, so the judgement about "adequate notice"
  -- is fixed at the moment it was made and cannot be recomputed later.
  notice_hours   numeric(8,2) not null,
  late           boolean not null default false,

  created_at     timestamptz not null default now()
);

comment on table public.session_schedule_changes is
  'Append-only history of every time a session moved or died. notice_hours is stored, not derived, so the fairness judgement is fixed at the time it was made.';

create index idx_schedule_changes_session on public.session_schedule_changes (session_id, created_at desc);
create index idx_schedule_changes_late on public.session_schedule_changes (changed_by)
  where late = true;

-- ═══════════════════════════════════════════════════════════════════════
--  THE STATE MACHINE, as a trigger.
--
--      scheduled ──► confirmed ──► live ──► completed
--          │             │           │
--          └─────────────┴───────────┴──► cancelled
--                        └───────────┴──► mentor_no_show / not_held
--
--  mentor_no_show is not terminal: an admin resolving a contest may move it
--  to completed. Everything else, once terminal, stays terminal.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.enforce_session_transition()
returns trigger
language plpgsql
as $$
declare
  v_allowed text[];
begin
  if new.status = old.status then
    return new;
  end if;

  v_allowed := case old.status
    when 'scheduled'      then array['confirmed','live','cancelled','not_held']
    when 'confirmed'      then array['live','cancelled','mentor_no_show','not_held']
    when 'live'           then array['completed','mentor_no_show','not_held','cancelled']
    -- Terminal, with one deliberate exception below.
    when 'completed'      then array[]::text[]
    when 'cancelled'      then array[]::text[]
    when 'not_held'       then array[]::text[]
    -- An admin upholding a mentor's contest can restore the session.
    when 'mentor_no_show' then array['completed','cancelled']
    else array[]::text[]
  end;

  if not (new.status = any(v_allowed)) then
    raise exception 'INVALID_TRANSITION: cannot move a session from % to %',
      old.status, new.status;
  end if;

  return new;
end;
$$;

create trigger trg_session_transition
  before update on public.sessions
  for each row execute function public.enforce_session_transition();

-- A completed or cancelled session must not have its start time edited
-- either — that would rewrite history rather than change a plan.
create or replace function public.enforce_schedule_immutable_when_done()
returns trigger
language plpgsql
as $$
begin
  if old.status in ('completed','cancelled','not_held')
     and new.scheduled_at is distinct from old.scheduled_at then
    raise exception 'SESSION_ALREADY_COMPLETED: the schedule of a finished session cannot change';
  end if;
  return new;
end;
$$;

create trigger trg_schedule_immutable_when_done
  before update on public.sessions
  for each row execute function public.enforce_schedule_immutable_when_done();

-- ── RLS ───────────────────────────────────────────────────────────────
alter table public.session_schedule_changes enable row level security;

-- Anyone in the session can see why it moved. Being told "it changed" without
-- being told why is what sends people to WhatsApp to ask.
create policy schedule_changes_party_read on public.session_schedule_changes
  for select using (public.is_session_party(session_id) or public.is_admin());

-- No insert policy: rows are written only by the security-definer RPCs
-- below, so a change can never be logged without the state change it
-- describes, nor the state change without the log.

-- ═══════════════════════════════════════════════════════════════════════
--  RESCHEDULE
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.reschedule_session(
  p_session_id  uuid,
  p_new_starts_at timestamptz,
  p_reason      text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_session public.sessions%rowtype;
  v_notice  numeric(8,2);
  v_late    boolean;
begin
  select * into v_session from public.sessions where id = p_session_id for update;
  if not found then
    raise exception 'NOT_FOUND: no such session';
  end if;

  if v_session.mentor_id <> v_uid and not public.is_admin() then
    raise exception 'FORBIDDEN: only the mentor may reschedule';
  end if;

  if v_session.status = 'completed' then
    raise exception 'SESSION_ALREADY_COMPLETED';
  end if;
  if v_session.status in ('cancelled','not_held') then
    raise exception 'SESSION_CANCELLED';
  end if;

  if p_new_starts_at <= now() then
    raise exception 'INVALID_SCHEDULE: the new time must be in the future';
  end if;

  if p_reason is null or length(trim(p_reason)) < 3 then
    raise exception 'REASON_REQUIRED';
  end if;

  if v_session.reschedule_count >= 2 then
    raise exception 'RESCHEDULE_LIMIT_REACHED: cancel instead of moving it again';
  end if;

  v_notice := extract(epoch from (v_session.scheduled_at - now())) / 3600.0;
  v_late   := v_notice < 24;

  insert into public.session_schedule_changes
    (session_id, changed_by, kind, old_starts_at, new_starts_at, reason, notice_hours, late)
  values
    (p_session_id, v_uid, 'reschedule', v_session.scheduled_at, p_new_starts_at,
     p_reason, greatest(v_notice, 0), v_late);

  update public.sessions
     set scheduled_at = p_new_starts_at,
         reschedule_count = reschedule_count + 1
   where id = p_session_id;

  -- Everyone must respond again: a time they agreed to is not a time they
  -- have agreed to.
  update public.session_participants
     set response = 'pending', responded_at = null
   where session_id = p_session_id and seat_status <> 'released';

  if v_late then
    update public.mentor_profiles
       set late_reschedule_count = late_reschedule_count + 1
     where user_id = v_session.mentor_id;
  end if;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (v_uid, 'mentor', 'session.rescheduled', 'session', p_session_id::text, p_reason,
     json_build_object('old', v_session.scheduled_at, 'new', p_new_starts_at,
                       'notice_hours', round(v_notice, 2), 'late', v_late)::jsonb);

  return json_build_object(
    'session_id', p_session_id,
    'old_starts_at', v_session.scheduled_at,
    'new_starts_at', p_new_starts_at,
    'notice_hours', round(v_notice, 2),
    'late', v_late
  );
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  CANCEL
--
--  An abandonment flag only applies once the session was CONFIRMED. Killing
--  a pool that never filled is housekeeping, not abandonment, and penalising
--  it would push mentors to leave dead sessions standing.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.cancel_session(
  p_session_id uuid,
  p_reason     text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid       uuid := auth.uid();
  v_session   public.sessions%rowtype;
  v_notice    numeric(8,2);
  v_penalised boolean;
begin
  select * into v_session from public.sessions where id = p_session_id for update;
  if not found then
    raise exception 'NOT_FOUND: no such session';
  end if;

  if v_session.mentor_id <> v_uid and not public.is_admin() then
    raise exception 'FORBIDDEN: only the mentor or an admin may cancel';
  end if;

  if v_session.status = 'completed' then
    raise exception 'SESSION_ALREADY_COMPLETED';
  end if;
  if v_session.status in ('cancelled','not_held') then
    raise exception 'SESSION_CANCELLED: already cancelled';
  end if;

  if p_reason is null or length(trim(p_reason)) < 3 then
    raise exception 'REASON_REQUIRED';
  end if;

  v_notice    := extract(epoch from (v_session.scheduled_at - now())) / 3600.0;
  v_penalised := v_session.status in ('confirmed','live');

  insert into public.session_schedule_changes
    (session_id, changed_by, kind, old_starts_at, new_starts_at, reason, notice_hours, late)
  values
    (p_session_id, v_uid, 'cancel', v_session.scheduled_at, null, p_reason,
     greatest(v_notice, 0), v_notice < 24);

  update public.sessions
     set status = 'cancelled', cancelled_at = now(),
         cancelled_by = v_uid, cancelled_reason = p_reason
   where id = p_session_id;

  update public.session_participants
     set seat_status = 'released'
   where session_id = p_session_id;

  if v_penalised then
    update public.mentor_profiles
       set abandonment_flags = abandonment_flags + 1
     where user_id = v_session.mentor_id;
  end if;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (v_uid,
     case when v_uid = v_session.mentor_id then 'mentor' else 'admin' end,
     'session.cancelled', 'session', p_session_id::text, p_reason,
     json_build_object('penalised', v_penalised,
                       'on_behalf_of_mentor', v_uid <> v_session.mentor_id,
                       'notice_hours', round(v_notice, 2))::jsonb);

  return json_build_object(
    'session_id', p_session_id,
    'abandonment_flagged', v_penalised
  );
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  PARTICIPANT RESPONSE — one path for both reschedule and cancellation.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.respond_to_schedule_change(
  p_session_id uuid,
  p_response   text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_session public.sessions%rowtype;
  v_refund  boolean;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED';
  end if;
  if p_response not in ('accepted','withdrawn') then
    raise exception 'VALIDATION_FAILED: response must be accepted or withdrawn';
  end if;

  select * into v_session from public.sessions where id = p_session_id;
  if not found then
    raise exception 'NOT_FOUND: no such session';
  end if;

  if not exists (
    select 1 from public.session_participants
    where session_id = p_session_id and user_id = v_uid and seat_status <> 'released'
  ) then
    raise exception 'NOT_A_PARTICIPANT';
  end if;

  -- False for every session today, because every session is free. Payments
  -- will make this meaningful without touching the flow around it.
  v_refund := (p_response = 'withdrawn') and v_session.price_paise > 0;

  update public.session_participants
     set response = p_response,
         responded_at = now(),
         refund_required = v_refund,
         seat_status = case when p_response = 'withdrawn' then 'released' else seat_status end
   where session_id = p_session_id and user_id = v_uid;

  return json_build_object(
    'session_id', p_session_id,
    'response', p_response,
    'refund_required', v_refund
  );
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  MENTOR PRESENCE + OUTCOME DETECTION
--
--  Called by the sweep, on a timer. Never by a page visit: an outcome that
--  depends on somebody happening to load a page is not an outcome.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.mark_mentor_joined(p_session_id uuid)
returns json
language plpgsql security definer set search_path = public
as $$
declare v_uid uuid := auth.uid();
begin
  update public.sessions
     set mentor_joined_at = coalesce(mentor_joined_at, now()),
         status = case when status in ('scheduled','confirmed') then 'live' else status end
   where id = p_session_id and mentor_id = v_uid;

  if not found then
    raise exception 'FORBIDDEN: only the mentor may join as host';
  end if;

  return json_build_object('session_id', p_session_id, 'joined', true);
end;
$$;

create or replace function public.detect_session_outcomes(p_grace_minutes int default 15)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_no_show int := 0;
  v_not_held int := 0;
  r record;
begin
  for r in
    select s.id, s.mentor_id,
           (select count(*) from public.session_participants p
             where p.session_id = s.id and p.attended = true) as attended
    from public.sessions s
    where s.status in ('scheduled','confirmed','live')
      and s.scheduled_at + make_interval(mins => p_grace_minutes) <= now()
      and s.mentor_joined_at is null
  loop
    if r.attended > 0 then
      -- Learners turned up and the mentor did not. This is the worst
      -- reputational event on the platform, so it is flagged, not ignored.
      update public.sessions set status = 'mentor_no_show' where id = r.id;
      update public.mentor_profiles
         set abandonment_flags = abandonment_flags + 1
       where user_id = r.mentor_id;

      insert into public.audit_log
        (actor_id, actor_role, action, entity_type, entity_id, metadata)
      values
        (null, 'system', 'session.mentor_no_show', 'session', r.id::text,
         json_build_object('attended', r.attended)::jsonb);

      v_no_show := v_no_show + 1;
    else
      -- Nobody came at all. Not the mentor's fault; no flag.
      update public.sessions set status = 'not_held' where id = r.id;

      insert into public.audit_log
        (actor_id, actor_role, action, entity_type, entity_id, metadata)
      values
        (null, 'system', 'session.not_held', 'session', r.id::text, '{}'::jsonb);

      v_not_held := v_not_held + 1;
    end if;
  end loop;

  return json_build_object('mentor_no_show', v_no_show, 'not_held', v_not_held);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  complete_session, redefined: a no-show cannot be completed.
--
--  014's version predated the no-show states. Without this a mentor who
--  failed to appear could mark the session delivered and bank the
--  reputation for it, which is the exact fraud the flag exists to prevent.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.complete_session(p_session_id uuid)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_session public.sessions%rowtype;
  v_present int;
begin
  select * into v_session from public.sessions where id = p_session_id for update;
  if not found then
    raise exception 'NOT_FOUND: no such session';
  end if;

  if v_session.mentor_id <> v_uid and not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;

  if v_session.status = 'completed' then
    raise exception 'CONFLICT: already completed';
  end if;
  if v_session.status = 'cancelled' then
    raise exception 'SESSION_CANCELLED';
  end if;

  -- Only an admin, resolving a contest, may complete a flagged no-show.
  if v_session.status = 'mentor_no_show' and not public.is_admin() then
    raise exception 'SESSION_NO_SHOW: this session is flagged as a mentor no-show';
  end if;
  if v_session.status = 'not_held' then
    raise exception 'SESSION_NO_SHOW: nobody attended this session';
  end if;

  if v_session.scheduled_at > now() then
    raise exception 'SESSION_NOT_STARTED';
  end if;

  update public.sessions
     set status = 'completed', completed_at = now()
   where id = p_session_id;

  select count(*) into v_present
  from public.session_participants
  where session_id = p_session_id and attended = true;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values
    (v_uid, 'mentor', 'session.completed', 'session', p_session_id::text,
     json_build_object('attended', v_present)::jsonb);

  return json_build_object('session_id', p_session_id, 'attended', v_present);
end;
$$;

-- A mentor may contest. The flag STAYS until an admin resolves it —
-- contesting is not undoing.
create or replace function public.contest_no_show(p_session_id uuid, p_explanation text)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_session public.sessions%rowtype;
begin
  select * into v_session from public.sessions where id = p_session_id for update;
  if not found then
    raise exception 'NOT_FOUND: no such session';
  end if;
  if v_session.mentor_id <> v_uid then
    raise exception 'FORBIDDEN';
  end if;
  if v_session.status <> 'mentor_no_show' then
    raise exception 'CONFLICT: this session is not flagged as a no-show';
  end if;
  if p_explanation is null or length(trim(p_explanation)) < 10 then
    raise exception 'REASON_REQUIRED';
  end if;

  update public.sessions
     set no_show_contest = p_explanation, no_show_contested_at = now()
   where id = p_session_id;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason)
  values
    (v_uid, 'mentor', 'session.no_show_contested', 'session',
     p_session_id::text, p_explanation);

  return json_build_object('session_id', p_session_id, 'contested', true);
end;
$$;
