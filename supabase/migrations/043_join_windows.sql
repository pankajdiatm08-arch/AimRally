-- ═══════════════════════════════════════════════════════════════════════
--  043 — LATE JOIN WINDOWS AND JOIN REQUESTS
--
--  Every enrolment path in this codebase — `enrol()`, and the campaign
--  invite/pool flows before it — refuses a session once its `scheduled_at`
--  has passed (`src/lib/sessions/service.ts`: "This session has already
--  started"). That is correct by default: fail closed, per CLAUDE.md.
--
--  But a class taught as a sequence of independently-scheduled sessions
--  (F45 co-teaching's `session_deliverables`, or a `session_series` under
--  `enableSeries`) has real cases where "already started" should not be
--  final — a learner who missed Polity may still want History onwards, or
--  wants to join Polity itself a few minutes late. This migration gives a
--  MENTOR, not the platform, the authority to reopen that door, and only
--  for exactly the session and time range they choose.
--
--  ⚠️  NO NEW PRICING LOGIC. A late joiner pays the session's existing
--      `price_paise` — the same amount as everyone else — because that is
--      the ONLY choice that adds zero new integer-paise math to a payment
--      path (rule 1). `create_payment_order` (019) already has no time
--      check of its own, only `status in ('scheduled','confirmed')` and a
--      `session_participants` row — so the ENTIRE fix is admitting the
--      late joiner into `session_participants`. Everything downstream
--      (payment, tranches, refunds) is the existing, unmodified machinery.
--
--  ⚠️  TWO ADMISSION MODES, NOT ONE. 'auto': the mentor pre-authorises the
--      whole window in advance, so a learner who requests inside it is
--      admitted immediately, no mentor action required. 'manual': every
--      request is queued `pending` until the mentor decides — the mode a
--      mentor picks when they want to see who is asking before letting
--      them in. This is the actual reason both modes exist rather than
--      always requiring approval or never requiring it.
--
--  ⚠️  `admit_to_session` IS SECURITY DEFINER AND TAKES AN ARBITRARY
--      LEARNER ID — the same shape that would let anyone force-enrol
--      anyone else if it were reachable directly. Nothing in this codebase
--      revokes EXECUTE on a function (grep confirms it), so the guard has
--      to live INSIDE the function, not in a grant: it only proceeds when
--      the caller IS that learner (self-admission) or IS the session's
--      mentor deciding a request that learner already filed.
-- ═══════════════════════════════════════════════════════════════════════

create table public.session_join_windows (
  id          uuid primary key default gen_random_uuid(),
  session_id  uuid not null unique references public.sessions(id) on delete cascade,
  mode        text not null check (mode in ('auto','manual')),
  opens_at    timestamptz not null,
  closes_at   timestamptz not null check (closes_at > opens_at),
  created_by  uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table public.session_join_requests (
  id              uuid primary key default gen_random_uuid(),
  session_id      uuid not null references public.sessions(id) on delete cascade,
  learner_id      uuid not null references public.profiles(id) on delete cascade,
  status          text not null default 'pending'
                  check (status in ('pending','approved','declined','auto_admitted','cancelled')),
  requested_at    timestamptz not null default now(),
  decided_at      timestamptz,
  decided_by      uuid references public.profiles(id) on delete set null,
  decline_reason  text,
  created_at      timestamptz not null default now()
);

-- One live ask at a time per learner per session — a second attempt while
-- one is pending is a duplicate click, not a new request.
create unique index idx_join_requests_one_pending
  on public.session_join_requests (session_id, learner_id)
  where status = 'pending';

create index idx_join_requests_session on public.session_join_requests (session_id);

alter table public.session_join_windows enable row level security;
alter table public.session_join_requests enable row level security;

-- Readable wherever the session itself is (mirrors `sessions_public_read`,
-- 014) — a join window is scheduling metadata, not sensitive. No write
-- policy: reached only through `set_join_window` below.
create policy join_windows_read on public.session_join_windows
  for select using (
    exists (
      select 1 from public.sessions s
       where s.id = session_join_windows.session_id
         and (s.status in ('scheduled','live','completed') or s.mentor_id = auth.uid())
    )
    or public.is_admin()
  );

-- The requester sees their own ask; the mentor sees every ask against
-- their session; nobody else. No write policy: reached only through
-- `submit_join_request` / `decide_join_request` below.
create policy join_requests_read on public.session_join_requests
  for select using (
    learner_id = auth.uid()
    or exists (
      select 1 from public.sessions s
       where s.id = session_join_requests.session_id and s.mentor_id = auth.uid()
    )
    or public.is_admin()
  );

/**
 * Admit a learner into a session outside the normal pre-start `enrol()`
 * path. Idempotent and capacity-checked, exactly like `enrol()` — this IS
 * that same seat-reservation, just reachable after `scheduled_at`.
 *
 * ⚠️  SELF-ADMISSION OR MENTOR-ON-BEHALF-OF-A-FILED-REQUEST ONLY. See the
 *     migration header — this is the one check standing between this
 *     function and letting any caller enrol any stranger.
 */
create or replace function public.admit_to_session(p_session_id uuid, p_learner_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_uid     uuid := auth.uid();
  v_session public.sessions%rowtype;
  v_count   int;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select * into v_session from public.sessions where id = p_session_id;
  if not found then raise exception 'NOT_FOUND: no such session'; end if;

  if v_uid <> p_learner_id
     and not (
       v_session.mentor_id = v_uid
       and exists (
         select 1 from public.session_join_requests
          where session_id = p_session_id and learner_id = p_learner_id
       )
     )
  then
    raise exception 'FORBIDDEN';
  end if;

  if exists (
    select 1 from public.session_participants
     where session_id = p_session_id and user_id = p_learner_id and seat_status <> 'released'
  ) then
    return; -- already in — idempotent no-op, same as enrol()
  end if;

  select count(*) into v_count from public.session_participants
   where session_id = p_session_id and seat_status <> 'released';
  if v_count >= v_session.capacity then
    raise exception 'SESSION_FULL';
  end if;

  insert into public.session_participants (session_id, user_id, seat_status, attended, enrolled_at)
  values (
    p_session_id, p_learner_id,
    case when v_session.price_paise = 0 then 'confirmed' else 'reserved' end,
    false, now()
  );
end;
$$;

/**
 * Mentor-only. Opens (or replaces) the late-join window for one session.
 *
 * 'auto' computes its own times — opens now, closes 30 minutes after the
 * session's `scheduled_at` — and refuses to create one that would already
 * be closed, rather than silently producing a window nobody can ever use.
 * 'manual' takes the mentor's own times outright, with no upper bound: a
 * mentor running a multi-day cohort may reasonably want "History onwards"
 * open for hours.
 */
create or replace function public.set_join_window(
  p_session_id uuid,
  p_mode       text,
  p_opens_at   timestamptz default null,
  p_closes_at  timestamptz default null
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid     uuid := auth.uid();
  v_session public.sessions%rowtype;
  v_opens   timestamptz;
  v_closes  timestamptz;
  v_id      uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  if not exists (
    select 1 from public.feature_flags where key = 'enableLateJoinRequests' and enabled
  ) then
    raise exception 'FEATURE_DISABLED';
  end if;

  if p_mode not in ('auto','manual') then
    raise exception 'VALIDATION_FAILED: mode must be auto or manual';
  end if;

  select * into v_session from public.sessions where id = p_session_id;
  if not found then raise exception 'NOT_FOUND: no such session'; end if;
  if v_session.mentor_id <> v_uid then raise exception 'FORBIDDEN'; end if;

  if p_mode = 'auto' then
    v_opens := now();
    v_closes := v_session.scheduled_at + interval '30 minutes';
    if v_closes <= now() then
      raise exception 'VALIDATION_FAILED: the automatic grace period for this class has already passed - set a manual window instead';
    end if;
  else
    if p_opens_at is null or p_closes_at is null then
      raise exception 'VALIDATION_FAILED: manual mode needs both an open and a close time';
    end if;
    if p_closes_at <= p_opens_at then
      raise exception 'VALIDATION_FAILED: the window must close after it opens';
    end if;
    v_opens := p_opens_at;
    v_closes := p_closes_at;
  end if;

  insert into public.session_join_windows (session_id, mode, opens_at, closes_at, created_by)
  values (p_session_id, p_mode, v_opens, v_closes, v_uid)
  on conflict (session_id) do update
    set mode = excluded.mode, opens_at = excluded.opens_at,
        closes_at = excluded.closes_at, updated_at = now()
  returning id into v_id;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (
    v_uid, 'mentor', 'session.join_window_set', 'session', p_session_id::text,
    json_build_object('mode', p_mode, 'opens_at', v_opens, 'closes_at', v_closes)
  );

  return json_build_object('id', v_id, 'mode', p_mode, 'opens_at', v_opens, 'closes_at', v_closes);
end;
$$;

/**
 * Learner-only. Asks to join a session whose ordinary window has passed.
 *
 * Inside an 'auto' window this admits immediately — the mentor already
 * authorised it by choosing that mode. Inside a 'manual' window it queues
 * `pending` for the mentor to decide. Outside any open window it fails
 * closed with `WINDOW_CLOSED`, the same code disputes already use for "the
 * window existed and the moment for it has passed."
 */
create or replace function public.submit_join_request(p_session_id uuid)
returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid     uuid := auth.uid();
  v_session public.sessions%rowtype;
  v_window  public.session_join_windows%rowtype;
  v_id      uuid;
  v_status  text;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  if not exists (
    select 1 from public.feature_flags where key = 'enableLateJoinRequests' and enabled
  ) then
    raise exception 'FEATURE_DISABLED';
  end if;

  select * into v_session from public.sessions where id = p_session_id;
  if not found then raise exception 'NOT_FOUND: no such session'; end if;
  if v_session.mentor_id = v_uid then
    raise exception 'FORBIDDEN: you are the mentor for this session';
  end if;

  if exists (
    select 1 from public.session_participants
     where session_id = p_session_id and user_id = v_uid and seat_status <> 'released'
  ) then
    raise exception 'ALREADY_JOINED';
  end if;

  if exists (
    select 1 from public.session_join_requests
     where session_id = p_session_id and learner_id = v_uid and status = 'pending'
  ) then
    raise exception 'JOIN_REQUEST_ALREADY_PENDING';
  end if;

  select * into v_window from public.session_join_windows where session_id = p_session_id;
  if not found or now() < v_window.opens_at or now() > v_window.closes_at then
    raise exception 'WINDOW_CLOSED';
  end if;

  if v_window.mode = 'auto' then
    perform public.admit_to_session(p_session_id, v_uid);
    v_status := 'auto_admitted';
  else
    v_status := 'pending';
  end if;

  insert into public.session_join_requests (session_id, learner_id, status, decided_at, decided_by)
  values (
    p_session_id, v_uid, v_status,
    case when v_status = 'auto_admitted' then now() else null end,
    case when v_status = 'auto_admitted' then v_uid else null end
  )
  returning id into v_id;

  return json_build_object('id', v_id, 'status', v_status);
end;
$$;

/**
 * Mentor-only. Approve or decline a pending request. Approval admits in
 * the same transaction — the learner does not take a second action.
 */
create or replace function public.decide_join_request(
  p_request_id uuid,
  p_decision   text,
  p_reason     text default null
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid     uuid := auth.uid();
  v_req     public.session_join_requests%rowtype;
  v_session public.sessions%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if p_decision not in ('approve','decline') then
    raise exception 'VALIDATION_FAILED: decision must be approve or decline';
  end if;

  select * into v_req from public.session_join_requests where id = p_request_id for update;
  if not found then raise exception 'NOT_FOUND: no such request'; end if;

  select * into v_session from public.sessions where id = v_req.session_id;
  if not found then raise exception 'NOT_FOUND: no such session'; end if;
  if v_session.mentor_id <> v_uid then raise exception 'FORBIDDEN'; end if;
  if v_req.status <> 'pending' then raise exception 'JOIN_REQUEST_ALREADY_DECIDED'; end if;

  if p_decision = 'approve' then
    perform public.admit_to_session(v_req.session_id, v_req.learner_id);
    update public.session_join_requests
       set status = 'approved', decided_at = now(), decided_by = v_uid
     where id = p_request_id;
  else
    update public.session_join_requests
       set status = 'declined', decided_at = now(), decided_by = v_uid, decline_reason = p_reason
     where id = p_request_id;
  end if;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (
    v_uid, 'mentor',
    case when p_decision = 'approve' then 'session.join_request_approved' else 'session.join_request_declined' end,
    'session_join_request', p_request_id::text,
    json_build_object('session_id', v_req.session_id, 'learner_id', v_req.learner_id, 'reason', p_reason)
  );

  return json_build_object(
    'id', p_request_id,
    'status', case when p_decision = 'approve' then 'approved' else 'declined' end
  );
end;
$$;

-- OFF by default: this bypasses the one guard that otherwise closes every
-- enrolment path the instant a session starts (rule 7 — fail closed).
insert into public.feature_flags (
  key, enabled, description, updated_by, updated_at,
  label, category, risk_level, lifecycle,
  learner_enabled, mentor_enabled, anonymous_enabled, is_guardrail
) values (
  'enableLateJoinRequests', false,
  'A mentor may open a join window so a learner can enter after a class has started, at the same price as everyone else.',
  null, now(),
  'Late join requests', 'money', 'high', 'beta',
  false, false, false, false
);
