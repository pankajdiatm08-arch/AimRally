-- ═══════════════════════════════════════════════════════════════════════
-- 255 · A MILESTONE CANNOT BE DELIVERED BEFORE ITS CLASS RUNS, AND NOTHING
--       IS RELEASED BEFORE THE CLASS IS OVER
-- ═══════════════════════════════════════════════════════════════════════
--
-- An outside reviewer found seed class …0015 ("SSC foundation, 5 parts")
-- "not started yet", every part "still to come", and Parts 1-3 "Marked
-- delivered". The fixture was authored that way (seed-demo.ts: deliverables
-- at -6/-4/-2 days on a class at +2 days); the seed clock shifts uniformly,
-- so it preserved the contradiction rather than causing it. What made it
-- POSSIBLE is in the schema:
--
--   · `mark_milestone_complete` (020) checked only "caller is the mentor"
--     and "no earlier tranche disputed". No clock, no status, no presence.
--   · `deliverables_mentor_write` (018) is FOR ALL, so a partner could also
--     PATCH `session_deliverables.completed_at` through REST — any value,
--     backdated, with no audit row and no DISPUTE_OPEN check.
--
-- Why an early mark is money, even though release needs status 'completed':
--
--   · it starts the dispute clock early. Marked three days before the class,
--     the 72-hour window has closed by the time anyone could object, so
--     `raise_dispute` answers WINDOW_CLOSED (020) and the tranche counts as
--     undisputed the moment the class is completed;
--   · `compute_refund('partial_delivery')` (213) pro-rates by milestones
--     marked, and `respond_to_replacement` (139) uses that branch — so a
--     learner declining a replacement for a partner who walked out would get
--     back 2/5, not all, of a class nobody taught;
--   · status 'completed' is reachable early: `complete_session` (015) needs
--     only the START to have passed (one minute into Part 1 of five), and
--     `sessions_owner_update` (014) lets the partner write `status` directly;
--     the transition trigger (015) checks order, never the clock.
--
-- ── THE RULE, AND WHY IT IS PER CLASS RATHER THAN PER PART ─────────────
--
-- A deliverable may be marked delivered only when ALL of these hold:
--   1. the class is not cancelled, a mentor no-show or not held;
--   2. its scheduled start has passed;
--   3. it was opened (status live or completed); and
--   4. its partner — the lead or an ACCEPTED co-mentor — was in its live
--      room at or after the scheduled start: `live_attendance.last_seen_at`.
--
-- Why `live_attendance`: it is written only by security-definer RPCs (029
-- grants SELECT and nothing else), only while a room is open on a live class
-- (`live_heartbeat`, 047), and it is stamped by the server clock. Every
-- other candidate is weaker: `sessions.mentor_joined_at` is writable by the
-- partner through `sessions_owner_update` and is set by `mark_mentor_joined`
-- with no clock check; `session_participants.attended` is writable by the
-- partner through `participants_mentor_update`; `confirm_session_delivery`
-- (128) is a promise made BEFORE the class, not evidence of it.
--
-- There is NO sound link from a deliverable to a part. `session_deliverables`
-- has no chapter id and no time; `tranche` is a free integer; the product
-- deliberately keeps deliverables (018) and chapters (029) separate
-- (MilestonePanel.tsx). Matching tranche N to the Nth chapter would be a
-- guess. So the guard is per CLASS: once the class has begun and its partner
-- was in the room, any of its deliverables may be marked. The trade-off: a
-- partner can mark Part 5 during Part 1. That cannot pay them early — the
-- release guard below holds every tranche until the whole class's scheduled
-- end — but it does start Part 5's dispute window up to the length of the
-- class early.
--
-- ── WHERE IT IS ENFORCED ───────────────────────────────────────────────
--
-- In `mark_milestone_complete` (a clear code, after the existing checks so
-- every existing refusal keeps its order) AND in a trigger on
-- `session_deliverables`, so REST, service-role code and functions not yet
-- written are held to the same rule. The trigger also refuses a backdated or
-- future-dated `completed_at`, refuses moving a recorded one, and writes the
-- audit row a direct write never wrote.
--
-- RELEASE: every release path (019/020/023/031/036/040/127) inserts into
-- `payouts`, so one BEFORE INSERT trigger holds them all: the class must be
-- completed, its scheduled end (`session_ends_at`, 186) must have passed, and
-- a tranche whose milestone was marked before the class began is held. A
-- mentor_no_show / not_held / cancelled class is never 'completed', and
-- 'completed' is terminal (015), so a no-show finding always blocks release.
--
-- Seed loads (`seedCsv.ts`, `load-csv-into-supabase.mjs`) run with
-- `session_replication_role = replica`, so these triggers do not fire on
-- them. Existing rows are NOT re-checked: this is forward-only. The read-only
-- queries that find existing early marks are in the hand-off note.
-- ═══════════════════════════════════════════════════════════════════════

-- ── 1. The verdict, as a pure function so it can be proved below ────────
create or replace function public.milestone_delivery_verdict(
  p_status          text,
  p_starts_at       timestamptz,
  p_partner_seen_at timestamptz,
  p_at              timestamptz
) returns text
language sql stable
set search_path = public
as $$
  select case
    when p_status is null or p_starts_at is null
      then 'NOT_FOUND: no such class'
    when p_status in ('cancelled', 'mentor_no_show', 'not_held')
      then 'CLASS_DID_NOT_RUN: this class is recorded as '
           || case p_status
                when 'cancelled' then 'cancelled'
                when 'mentor_no_show' then 'a partner no-show'
                else 'not held'
              end
           || ', so nothing in it can be marked delivered'
    when p_at < p_starts_at
      then 'TOO_EARLY: this class starts at '
           || to_char(p_starts_at at time zone 'UTC', 'DD Mon YYYY HH24:MI')
           || ' UTC, and nothing in it can be marked delivered before then'
    when p_status not in ('live', 'completed')
      then 'NO_DELIVERY_EVIDENCE: this class was never opened, so there is no record that it was taught'
    when p_partner_seen_at is null or p_partner_seen_at < p_starts_at
      then 'NO_DELIVERY_EVIDENCE: no partner of this class was in its live room after it began'
    else null
  end;
$$;

comment on function public.milestone_delivery_verdict(text, timestamptz, timestamptz, timestamptz) is
  'Null when a milestone of a class in this state may be marked delivered at p_at; otherwise the refusal (CODE: reason). Pure, so 255 proves every branch.';

-- ── 2. The facts for one class, in ONE statement ─────────────────────────
--    One query on purpose: plpgsql resolves a statement only when it runs,
--    so a lookup split across branches can hide a broken identifier from
--    every test that takes the early return (CLAUDE.md, 164/065/117/060).
create or replace function public.milestone_delivery_refusal(p_session_id uuid)
returns text
language plpgsql stable security definer set search_path = public
as $$
declare
  v_status text;
  v_starts timestamptz;
  v_seen   timestamptz;
begin
  select s.status,
         s.scheduled_at,
         (select max(la.last_seen_at)
            from public.live_attendance la
           where la.session_id = s.id
             and (la.user_id = s.mentor_id
                  or exists (select 1
                               from public.session_co_mentors cm
                              where cm.session_id = s.id
                                and cm.mentor_id = la.user_id
                                and cm.accepted_at is not null
                                and cm.declined_at is null)))
    into v_status, v_starts, v_seen
    from public.sessions s
   where s.id = p_session_id;

  return public.milestone_delivery_verdict(v_status, v_starts, v_seen, now());
end;
$$;

comment on function public.milestone_delivery_refusal(uuid) is
  'Null when a deliverable of this class may be marked delivered now; otherwise the refusal. Evidence is the partner''s live_attendance after the scheduled start (255).';

-- Internal helpers. Whether a partner was in a room is not a stranger's
-- business, and nothing outside the definers below needs to ask.
revoke all on function public.milestone_delivery_verdict(text, timestamptz, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.milestone_delivery_verdict(text, timestamptz, timestamptz, timestamptz) to service_role;
revoke all on function public.milestone_delivery_refusal(uuid) from public, anon, authenticated;
grant execute on function public.milestone_delivery_refusal(uuid) to service_role;

-- ── 3. mark_milestone_complete — 020's body, plus the guard ──────────────
--    Unchanged: UNAUTHENTICATED, NOT_FOUND, FORBIDDEN, the idempotent
--    `changed: false`, DISPUTE_OPEN, the audit row and the return shape.
--    Added: `for update` (a second concurrent press now waits and answers
--    `changed: false` instead of colliding with the trigger), the guard, and
--    a transaction-local marker so the trigger does not write a second
--    audit row for a write this function already audits.
create or replace function public.mark_milestone_complete(
  p_deliverable_id uuid
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_del     public.session_deliverables%rowtype;
  v_session public.sessions%rowtype;
  v_window  int;
  v_refusal text;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED';
  end if;

  select * into v_del from public.session_deliverables
   where id = p_deliverable_id
     for update;
  if not found then
    raise exception 'NOT_FOUND: no such deliverable';
  end if;

  select * into v_session from public.sessions where id = v_del.session_id;
  if v_session.mentor_id <> v_uid then
    raise exception 'FORBIDDEN: only the mentor marks their own milestones';
  end if;

  if v_del.completed_at is not null then
    return json_build_object('deliverable_id', p_deliverable_id, 'changed', false);
  end if;

  -- An earlier tranche under dispute blocks later milestones. This is the
  -- "milestone 3 cannot begin until the dispute resolves" rule, and it
  -- belongs here rather than in the UI.
  if v_del.tranche is not null and exists (
    select 1 from public.session_disputes d
    where d.session_id = v_del.session_id
      and d.tranche < v_del.tranche
      and d.status in ('gathering','open')
  ) then
    raise exception 'DISPUTE_OPEN: an earlier milestone is disputed - resolve it first';
  end if;

  -- 255. Not before the class has begun, not for a class that did not run,
  -- and not without a record that its partner was in the room.
  v_refusal := public.milestone_delivery_refusal(v_del.session_id);
  if v_refusal is not null then
    raise exception '%', v_refusal;
  end if;

  select window_hours into v_window from public.dispute_settings where id;

  perform set_config('mentorpool.milestone_rpc', p_deliverable_id::text, true);

  update public.session_deliverables
     set completed_at = now(), completed_by = v_uid
   where id = p_deliverable_id;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values
    (v_uid, 'mentor', 'milestone.completed', 'session_deliverable',
     p_deliverable_id::text,
     json_build_object('session_id', v_del.session_id, 'tranche', v_del.tranche,
                       'dispute_window_hours', v_window)::jsonb);

  return json_build_object('deliverable_id', p_deliverable_id, 'changed', true,
                           'dispute_window_hours', v_window);
end;
$$;

-- ── 4. Every other write path: a trigger on session_deliverables ────────
create or replace function public.refuse_delivery_before_the_class_ran()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_refusal text;
  v_starts  timestamptz;
begin
  -- Nested rather than `tg_op = 'UPDATE' and old.…`: OLD is only safely
  -- readable on an UPDATE, and this does not lean on how AND is evaluated.
  if tg_op = 'UPDATE' then
    if old.completed_at is not null then
      -- `completed_at` starts the learners' dispute window (020), so moving
      -- it moves their window; and a delivered milestone carried to another
      -- class or tranche would be a delivery that class never had.
      if new.completed_at is not null
         and new.completed_at is distinct from old.completed_at then
        raise exception 'DELIVERY_TIME_INVALID: a recorded delivery time cannot be moved';
      end if;
      if new.session_id is distinct from old.session_id
         or new.tranche is distinct from old.tranche then
        raise exception 'CONFLICT: a delivered milestone cannot be moved to another class or tranche';
      end if;
      -- Un-marking (completed_at back to null) is the partner withdrawing
      -- their own claim, and is allowed; re-marking is checked afresh.
      return new;
    end if;
  end if;

  if new.completed_at is null then
    return new;   -- declaring a milestone is not claiming it
  end if;

  -- The claim is "delivered now". Earlier would start the learners' window
  -- before anyone knew; later would claim a delivery that has not happened.
  if new.completed_at < now() - interval '5 minutes'
     or new.completed_at > now() + interval '1 minute' then
    raise exception 'DELIVERY_TIME_INVALID: a delivery is recorded at the moment it is marked, never backdated or future-dated';
  end if;

  v_refusal := public.milestone_delivery_refusal(new.session_id);
  if v_refusal is not null then
    raise exception '%', v_refusal;
  end if;

  select s.scheduled_at into v_starts from public.sessions s where s.id = new.session_id;
  if new.completed_at < v_starts then
    raise exception 'TOO_EARLY: a delivery cannot be dated before its class began';
  end if;

  -- Rule 6. `mark_milestone_complete` audits its own write; anything else
  -- (REST, service role, a future function) is audited here.
  if coalesce(current_setting('mentorpool.milestone_rpc', true), '') <> new.id::text then
    insert into public.audit_log
      (actor_id, actor_role, action, entity_type, entity_id, metadata)
    values
      (v_uid,
       case when v_uid is null then 'system'
            when public.is_admin() then 'admin'
            else 'mentor' end,
       'milestone.completed_directly', 'session_deliverable', new.id::text,
       jsonb_build_object('session_id', new.session_id, 'tranche', new.tranche,
                          'completed_by', new.completed_by, 'op', lower(tg_op)));
  end if;

  return new;
end;
$$;

drop trigger if exists trg_delivered_only_after_the_class_ran on public.session_deliverables;
create trigger trg_delivered_only_after_the_class_ran
  before insert or update of completed_at, session_id, tranche on public.session_deliverables
  for each row execute function public.refuse_delivery_before_the_class_ran();

-- ── 5. Release: nothing before the class is over ────────────────────────
create or replace function public.class_release_verdict(
  p_status          text,
  p_ends_at         timestamptz,
  p_marked_too_soon boolean,
  p_at              timestamptz
) returns text
language sql stable
set search_path = public
as $$
  select case
    when p_status is null
      then null   -- no such class: the foreign key refuses it, not this
    when p_status <> 'completed'
      then 'SESSION_NOT_COMPLETED: nothing is released before delivery'
    when p_ends_at is null or p_at < p_ends_at
      then 'CLASS_NOT_OVER: this class is scheduled to finish at '
           || coalesce(to_char(p_ends_at at time zone 'UTC', 'DD Mon YYYY HH24:MI') || ' UTC', 'an unknown time')
           || ', and nothing is released before then'
    when p_marked_too_soon
      then 'DELIVERY_UNPROVEN: this milestone was marked delivered before its class began, so its tranche is held for review'
    else null
  end;
$$;

comment on function public.class_release_verdict(text, timestamptz, boolean, timestamptz) is
  'Null when a payout may be written for a class in this state at p_at; otherwise the refusal. Pure, so 255 proves every branch.';

revoke all on function public.class_release_verdict(text, timestamptz, boolean, timestamptz) from public, anon, authenticated;
grant execute on function public.class_release_verdict(text, timestamptz, boolean, timestamptz) to service_role;

create or replace function public.refuse_payout_before_the_class_ends()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_refusal text;
begin
  if new.session_id is null then
    return new;   -- not a class payout; nothing here applies
  end if;

  select public.class_release_verdict(
           s.status,
           public.session_ends_at(s.id),
           exists (select 1 from public.session_deliverables d
                    where d.session_id = s.id
                      and d.tranche = new.tranche
                      and d.completed_at is not null
                      and d.completed_at < s.scheduled_at),
           now())
    into v_refusal
    from public.sessions s
   where s.id = new.session_id;

  if v_refusal is not null then
    raise exception '%', v_refusal;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_payout_only_after_the_class_ends on public.payouts;
create trigger trg_payout_only_after_the_class_ends
  before insert on public.payouts
  for each row execute function public.refuse_payout_before_the_class_ends();

-- ── 6. Proof, inside the migration ──────────────────────────────────────
-- ⚠️  EVERY "refused" ASSERTION IS coalesce(…, '') not like 'CODE%'. A bare
--     `null not like 'X%'` is NULL, an IF treats NULL as false, and a verdict
--     that wrongly returned "allowed" would sail through its own proof.
do $$
declare
  t0      timestamptz := '2026-10-11 01:00:00+00';
  v_msg   text;
  v_state text;
begin
  -- The marking verdict, every branch.
  if coalesce(public.milestone_delivery_verdict(null, t0, null, t0), '') not like 'NOT_FOUND%' then
    raise exception '255: an unknown class was not refused';
  end if;
  if coalesce(public.milestone_delivery_verdict('cancelled', t0, t0, t0 + interval '1 hour'), '') not like 'CLASS_DID_NOT_RUN%'
     or coalesce(public.milestone_delivery_verdict('mentor_no_show', t0, t0, t0 + interval '1 hour'), '') not like 'CLASS_DID_NOT_RUN%'
     or coalesce(public.milestone_delivery_verdict('not_held', t0, t0, t0 + interval '1 hour'), '') not like 'CLASS_DID_NOT_RUN%' then
    raise exception '255: a class that did not run could have a milestone marked';
  end if;
  if coalesce(public.milestone_delivery_verdict('live', t0, t0 + interval '1 minute', t0 - interval '1 minute'), '') not like 'TOO_EARLY%'
     or coalesce(public.milestone_delivery_verdict('confirmed', t0, null, t0 - interval '2 days'), '') not like 'TOO_EARLY%' then
    raise exception '255: a class that has not started could have a milestone marked';
  end if;
  if coalesce(public.milestone_delivery_verdict('scheduled', t0, null, t0 + interval '1 hour'), '') not like 'NO_DELIVERY_EVIDENCE%'
     or coalesce(public.milestone_delivery_verdict('confirmed', t0, t0 + interval '5 minutes', t0 + interval '1 hour'), '') not like 'NO_DELIVERY_EVIDENCE%' then
    raise exception '255: a class that was never opened could have a milestone marked';
  end if;
  if coalesce(public.milestone_delivery_verdict('live', t0, null, t0 + interval '1 hour'), '') not like 'NO_DELIVERY_EVIDENCE%'
     or coalesce(public.milestone_delivery_verdict('completed', t0, t0 - interval '10 minutes', t0 + interval '1 day'), '') not like 'NO_DELIVERY_EVIDENCE%' then
    raise exception '255: a partner who was not in the room after the start could mark a milestone';
  end if;
  if public.milestone_delivery_verdict('live', t0, t0 + interval '20 minutes', t0 + interval '30 minutes') is not null
     or public.milestone_delivery_verdict('completed', t0, t0 + interval '50 minutes', t0 + interval '2 days') is not null then
    raise exception '255: a class that ran with its partner present was refused';
  end if;

  -- The release verdict, every branch.
  if public.class_release_verdict(null, null, false, t0) is not null then
    raise exception '255: a payout with no class row was refused here rather than by the foreign key';
  end if;
  if coalesce(public.class_release_verdict('live', t0, false, t0 + interval '1 day'), '') not like 'SESSION_NOT_COMPLETED%'
     or coalesce(public.class_release_verdict('mentor_no_show', t0, false, t0 + interval '1 day'), '') not like 'SESSION_NOT_COMPLETED%' then
    raise exception '255: a class that is not completed could be paid';
  end if;
  if coalesce(public.class_release_verdict('completed', t0, false, t0 - interval '1 minute'), '') not like 'CLASS_NOT_OVER%'
     or coalesce(public.class_release_verdict('completed', null, false, t0), '') not like 'CLASS_NOT_OVER%' then
    raise exception '255: a class could be paid before its scheduled end';
  end if;
  if coalesce(public.class_release_verdict('completed', t0, true, t0 + interval '1 day'), '') not like 'DELIVERY_UNPROVEN%' then
    raise exception '255: a tranche marked before its class began could be paid';
  end if;
  if public.class_release_verdict('completed', t0, false, t0 + interval '1 minute') is not null then
    raise exception '255: a completed class past its end was refused';
  end if;

  -- The facts query runs (it is one statement, so this resolves it).
  if coalesce(public.milestone_delivery_refusal(gen_random_uuid()), '') not like 'NOT_FOUND%' then
    raise exception '255: milestone_delivery_refusal did not refuse an unknown class';
  end if;

  -- Both triggers are installed and enabled.
  if not exists (select 1 from pg_trigger
                  where tgname = 'trg_delivered_only_after_the_class_ran'
                    and tgrelid = 'public.session_deliverables'::regclass
                    and tgenabled <> 'D') then
    raise exception '255: the delivery trigger is missing or disabled';
  end if;
  if not exists (select 1 from pg_trigger
                  where tgname = 'trg_payout_only_after_the_class_ends'
                    and tgrelid = 'public.payouts'::regclass
                    and tgenabled <> 'D') then
    raise exception '255: the release trigger is missing or disabled';
  end if;

  -- The delivery trigger runs BEFORE the row is accepted, on a direct write.
  -- A BEFORE trigger fires ahead of the foreign key, so a class that does not
  -- exist reaches the trigger's own refusal first.
  begin
    insert into public.session_deliverables (session_id, label, tranche, completed_at)
    values (gen_random_uuid(), 'proof 255', 1, now());
    raise exception '255: a delivered milestone was accepted for a class that does not exist';
  exception when others then
    get stacked diagnostics v_msg = message_text, v_state = returned_sqlstate;
    if v_msg not like 'NOT_FOUND%' then
      raise exception '255: the delivery trigger did not refuse first (% %)', v_state, v_msg;
    end if;
  end;

  begin
    insert into public.session_deliverables (session_id, label, tranche, completed_at)
    values (gen_random_uuid(), 'proof 255', 1, now() - interval '3 days');
    raise exception '255: a backdated delivery was accepted';
  exception when others then
    get stacked diagnostics v_msg = message_text, v_state = returned_sqlstate;
    if v_msg not like 'DELIVERY_TIME_INVALID%' then
      raise exception '255: a backdated delivery was not refused as such (% %)', v_state, v_msg;
    end if;
  end;

  -- Declaring a milestone (no completed_at) passes the trigger and is then
  -- refused only by the foreign key — the trigger blocks claims, not plans.
  begin
    insert into public.session_deliverables (session_id, label, tranche)
    values (gen_random_uuid(), 'proof 255', 1);
    raise exception '255: an orphan deliverable was accepted';
  exception when others then
    get stacked diagnostics v_msg = message_text, v_state = returned_sqlstate;
    if v_state <> '23503' then
      raise exception '255: declaring a milestone was refused by something other than the foreign key (% %)', v_state, v_msg;
    end if;
  end;
end $$;
