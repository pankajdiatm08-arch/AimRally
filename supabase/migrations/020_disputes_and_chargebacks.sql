-- ═══════════════════════════════════════════════════════════════════════
--  020 — Disputes, chargebacks, recovery and payout failures
--        (F23, plus the two cases nobody plans for)
--
--  Migration 019 can take money, hold it and release it. It has no answer
--  to the three ways that goes wrong:
--
--    1. LEARNERS SAY THE MILESTONE WAS NOT DELIVERED. Without a dispute
--       workflow a contested tranche either releases wrongly or sits
--       forever, and "sits forever" is the one that ends with a mentor
--       posting screenshots.
--
--    2. A LEARNER DISPUTES WITH THEIR BANK, NOT WITH US, and the money is
--       clawed back AFTER we already released it to the mentor. Somebody
--       eats that loss. Deciding who at 11pm during the first incident is
--       how platforms end up absorbing every chargeback silently.
--
--    3. THE PAYOUT ITSELF FAILS at the aggregator — a closed account, a
--       KYC lapse. The money must stay attributable to that mentor. A
--       failed payout that quietly disappears is lost money.
--
--  Three rules shape everything below.
--
--  ⚠️  A DISPUTE HOLDS ONLY ITS OWN TRANCHE. Tranche 1, already released
--      for delivered work, is not clawed back because milestone 2 is
--      contested. Over-holding punishes a mentor for work they did.
--
--  ⚠️  THE WINDOW IS BOUNDED. An undisputed milestone auto-releases after
--      the configured window. An unbounded hold is a de-facto refusal to
--      pay, and it is the single fastest way to lose good mentors.
--
--  ⚠️  SEPARATION OF DUTIES. An admin who is a party to a session cannot
--      resolve its dispute. Enforced in the database, not in a code
--      review — the whole point is that it holds when someone is in a
--      hurry.
-- ═══════════════════════════════════════════════════════════════════════

-- ── Milestone completion. Deliverables already exist (018); what was ──
--    missing is WHEN one was claimed delivered, which is what starts the
--    dispute clock.
alter table public.session_deliverables
  add column if not exists tranche       int,
  add column if not exists completed_at  timestamptz,
  add column if not exists completed_by  uuid references public.profiles(id);

comment on column public.session_deliverables.completed_at is
  'When the mentor marked this milestone delivered. Starts the dispute window; the tranche auto-releases when it closes undisputed.';
comment on column public.session_deliverables.tranche is
  'Which payout tranche this milestone unlocks. Null means the deliverable is not tied to money.';

-- ── How long learners have to dispute, and what counts as a majority. ──
--    Configuration, not literals: these get tuned once real sessions run,
--    and a redeploy to change a number is a number nobody changes.
create table public.dispute_settings (
  id                      boolean primary key default true check (id),
  window_hours            int not null default 72 check (window_hours between 1 and 720),
  -- Basis points of paid learners who must dispute before a tranche is
  -- held. 5000 = a simple majority.
  majority_bps            int not null default 5000 check (majority_bps between 1 and 10000),
  escalate_after_hours    int not null default 168 check (escalate_after_hours >= 1),
  updated_at              timestamptz not null default now()
);

insert into public.dispute_settings (id) values (true) on conflict do nothing;

comment on table public.dispute_settings is
  'One row. The dispute window and majority threshold are configuration because they will be tuned after the first ten real sessions.';

-- ── Disputes ──────────────────────────────────────────────────────────
create table public.session_disputes (
  id             uuid primary key default gen_random_uuid(),
  session_id     uuid not null references public.sessions(id) on delete cascade,

  -- The tranche this dispute holds. NOTHING else is held.
  tranche        int not null check (tranche >= 1),
  deliverable_id uuid references public.session_deliverables(id) on delete set null,

  status         text not null default 'gathering'
                 check (status in ('gathering','open','upheld_mentor',
                                   'upheld_learners','withdrawn','expired')),

  -- Snapshot at the moment the dispute opened. Recomputing "majority"
  -- later against a changed roster would move the goalposts.
  paid_learners  int not null default 0 check (paid_learners >= 0),
  votes          int not null default 0 check (votes >= 0),

  opened_at      timestamptz,
  resolved_by    uuid references public.profiles(id),
  resolution     text,
  resolved_at    timestamptz,

  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

comment on table public.session_disputes is
  'One live dispute per (session, tranche). Holds that tranche and blocks later milestones; earlier released tranches are untouched.';

-- One live dispute per tranche. A resolved one may be followed by another
-- only if the tranche somehow reopens, which is why this is partial.
create unique index idx_one_live_dispute_per_tranche
  on public.session_disputes (session_id, tranche)
  where status in ('gathering','open');

create index idx_disputes_session on public.session_disputes (session_id, tranche);
create index idx_disputes_open on public.session_disputes (created_at)
  where status in ('gathering','open');

create trigger trg_touch_disputes before update on public.session_disputes
  for each row execute function public.touch_updated_at();

-- Who actually disputed. A majority is counted, not asserted by the first
-- person to complain.
create table public.dispute_votes (
  dispute_id  uuid not null references public.session_disputes(id) on delete cascade,
  user_id     uuid not null references public.profiles(id) on delete cascade,
  reason      text not null check (length(trim(reason)) >= 10),
  created_at  timestamptz not null default now(),
  primary key (dispute_id, user_id)
);

comment on table public.dispute_votes is
  'One vote per paid learner. The count against the snapshot of paid learners is what opens a dispute.';

-- ── Chargebacks: the bank claws money back, with or without our view ───
create table public.chargebacks (
  id                     uuid primary key default gen_random_uuid(),
  order_id               uuid not null references public.payment_orders(id) on delete restrict,

  -- The aggregator's id. UNIQUE, for the same reason payment_events is:
  -- a retried notification must not open two cases.
  gateway_chargeback_id  text not null unique,

  amount_paise           integer not null check (amount_paise > 0),
  reason                 text not null,

  status                 text not null default 'received'
                         check (status in ('received','representing','won','lost')),

  -- True when funds had already left for the mentor. This is the
  -- expensive case and it is worth being able to query directly.
  after_release          boolean not null default false,

  evidence               jsonb not null default '{}'::jsonb,
  evidence_submitted_at  timestamptz,

  received_at            timestamptz not null default now(),
  resolved_at            timestamptz,
  updated_at             timestamptz not null default now()
);

create index idx_chargebacks_order on public.chargebacks (order_id);
create index idx_chargebacks_open on public.chargebacks (received_at)
  where status in ('received','representing');

create trigger trg_touch_chargebacks before update on public.chargebacks
  for each row execute function public.touch_updated_at();

comment on column public.chargebacks.evidence is
  'Assembled automatically at intake: attendance, session state, materials delivered. Gathered while it still exists, not when an admin gets round to it.';

-- ── Recovery: money we already paid out and now have to get back ──────
create table public.recovery_cases (
  id             uuid primary key default gen_random_uuid(),
  mentor_id      uuid not null references public.profiles(id) on delete cascade,
  chargeback_id  uuid not null references public.chargebacks(id) on delete cascade,

  amount_paise   integer not null check (amount_paise > 0),
  status         text not null default 'open'
                 check (status in ('open','recovered','written_off','waived')),

  -- What the PLATFORM is exposed to right now. Recorded rather than
  -- derived so it survives the mentor's row changing later.
  exposure_paise integer not null check (exposure_paise >= 0),

  note           text,
  resolved_by    uuid references public.profiles(id),
  resolved_at    timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),

  unique (chargeback_id)
);

create index idx_recovery_mentor on public.recovery_cases (mentor_id, status);

create trigger trg_touch_recovery before update on public.recovery_cases
  for each row execute function public.touch_updated_at();

-- ── Holding a mentor's payouts while a recovery case is open ──────────
alter table public.payout_accounts
  add column if not exists payouts_held boolean not null default false,
  add column if not exists hold_reason  text;

comment on column public.payout_accounts.payouts_held is
  'Set while a recovery case is open. Releasing more money to someone who already owes it back is how exposure compounds.';

-- ── Repeated chargebacks flag a learner ───────────────────────────────
alter table public.learner_profiles
  add column if not exists upheld_chargebacks int not null default 0
    check (upheld_chargebacks >= 0),
  add column if not exists enrolment_requires_approval boolean not null default false;

comment on column public.learner_profiles.enrolment_requires_approval is
  'Set after repeated upheld chargebacks. Not a ban - an admin can still let them in, deliberately.';

-- ═══════════════════════════════════════════════════════════════════════
--  ⚠️  CORRECTNESS FIX TO 019: A PAYOUT BELONGS TO AN ORDER, NOT A SESSION
--
--  `release_payout` in 019 worked out what was already paid with
--
--      where session_id = ... and mentor_id = ...
--
--  which is wrong for the only product we are building. A pooled session
--  has ONE order PER LEARNER. Five learners at ₹600 means five orders of
--  ₹600 against one session. Releasing the first paid the mentor ₹600 and
--  then made `v_paid_out` ₹600 for every remaining order — so orders two
--  through five each computed `600 - 0 - 600 = 0` and raised
--  "nothing left to release on this order".
--
--  In other words the mentor could be paid for exactly one learner in any
--  group, and the failure looked like a conflict rather than a bug. Group
--  mentoring is the entire product, so this would have been hit by the
--  first paid pool.
--
--  The fix is to make the link explicit and sum against it.
-- ═══════════════════════════════════════════════════════════════════════
alter table public.payouts
  add column if not exists order_id uuid references public.payment_orders(id) on delete set null;

comment on column public.payouts.order_id is
  'The order this tranche is drawn from. A pooled session has one order per learner, so "already paid out" must be counted per ORDER - counting per session pays the mentor for one learner and refuses the rest.';

create index if not exists idx_payouts_order on public.payouts (order_id);

-- ── Payout failures: bounded retry, funds stay attributable ───────────
alter table public.payouts
  add column if not exists attempts        int not null default 0 check (attempts >= 0),
  add column if not exists max_attempts    int not null default 3 check (max_attempts >= 1),
  add column if not exists last_attempt_at timestamptz,
  add column if not exists next_retry_at   timestamptz;

comment on column public.payouts.next_retry_at is
  'Null when there is nothing to retry. A failed payout keeps status=failed and stays attributable to the mentor - it is picked up by the next batch, never written off silently.';

create index idx_payouts_retryable on public.payouts (next_retry_at)
  where status = 'failed' and next_retry_at is not null;

-- ═══════════════════════════════════════════════════════════════════════
--  RLS — default deny.
-- ═══════════════════════════════════════════════════════════════════════
alter table public.session_disputes  enable row level security;
alter table public.dispute_votes     enable row level security;
alter table public.chargebacks       enable row level security;
alter table public.recovery_cases    enable row level security;
alter table public.dispute_settings  enable row level security;

-- Parties to the session see the dispute. Nobody else needs to.
create policy disputes_party_read on public.session_disputes
  for select using (public.is_session_party(session_id) or public.is_admin());

-- A vote is between the voter and an admin. Showing learners who else
-- voted turns a payment dispute into a social one.
create policy dispute_votes_own on public.dispute_votes
  for select using (user_id = auth.uid() or public.is_admin());

-- Chargebacks and recovery carry bank-side detail: admin only, plus the
-- mentor who has to answer for their own recovery case.
create policy chargebacks_admin on public.chargebacks
  for select using (public.is_admin());

create policy recovery_own_or_admin on public.recovery_cases
  for select using (mentor_id = auth.uid() or public.is_admin());

create policy dispute_settings_read on public.dispute_settings
  for select using (auth.uid() is not null);

-- ═══════════════════════════════════════════════════════════════════════
--  MARK A MILESTONE DELIVERED. Starts the dispute clock.
-- ═══════════════════════════════════════════════════════════════════════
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
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED';
  end if;

  select * into v_del from public.session_deliverables where id = p_deliverable_id;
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

  select window_hours into v_window from public.dispute_settings where id;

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

-- ═══════════════════════════════════════════════════════════════════════
--  RAISE A DISPUTE.
--
--  One learner complaining is not a dispute — it is a complaint, and it
--  should not hold a mentor's money. A configured majority of the paid
--  learners is. The first vote creates the record in `gathering`; the
--  vote that crosses the threshold opens it and holds the tranche.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.raise_dispute(
  p_session_id uuid,
  p_tranche    int,
  p_reason     text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid      uuid := auth.uid();
  v_dispute  public.session_disputes%rowtype;
  v_del      public.session_deliverables%rowtype;
  v_paid     int;
  v_votes    int;
  v_needed   int;
  v_window   int;
  v_majority int;
  v_id       uuid;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED';
  end if;
  if p_reason is null or length(trim(p_reason)) < 10 then
    raise exception 'REASON_REQUIRED: say what was not delivered';
  end if;

  select window_hours, majority_bps into v_window, v_majority
  from public.dispute_settings where id;

  -- Only someone who actually paid for this session may dispute it.
  if not exists (
    select 1 from public.payment_orders o
    where o.session_id = p_session_id
      and o.learner_id = v_uid
      and o.status in ('paid_held','released','partially_refunded')
  ) then
    raise exception 'NOT_A_PAYER: only a learner who paid for this session can dispute it';
  end if;

  select * into v_del from public.session_deliverables
  where session_id = p_session_id and tranche = p_tranche;

  -- The window is bounded. After it closes the tranche has auto-released,
  -- and what is left is a recovery case, not a hold.
  if v_del.completed_at is not null
     and v_del.completed_at < now() - make_interval(hours => v_window) then
    raise exception 'WINDOW_CLOSED: the dispute window for this milestone has passed';
  end if;

  select * into v_dispute from public.session_disputes
  where session_id = p_session_id and tranche = p_tranche
    and status in ('gathering','open')
  for update;

  if not found then
    -- Snapshot the electorate now. Counting a moving roster later would
    -- let a single withdrawal turn a minority into a majority.
    select count(*) into v_paid from public.payment_orders
    where session_id = p_session_id
      and status in ('paid_held','released','partially_refunded');

    insert into public.session_disputes
      (session_id, tranche, deliverable_id, paid_learners, votes)
    values
      (p_session_id, p_tranche, v_del.id, greatest(v_paid, 1), 0)
    returning * into v_dispute;
  end if;

  insert into public.dispute_votes (dispute_id, user_id, reason)
  values (v_dispute.id, v_uid, p_reason)
  on conflict (dispute_id, user_id) do nothing;

  select count(*) into v_votes from public.dispute_votes where dispute_id = v_dispute.id;

  -- ceil(paid * bps / 10000) without floating point.
  v_needed := ((v_dispute.paid_learners * v_majority) + 9999) / 10000;

  update public.session_disputes
     set votes   = v_votes,
         status  = case when v_votes >= v_needed then 'open' else 'gathering' end,
         opened_at = case when v_votes >= v_needed then coalesce(opened_at, now()) else opened_at end
   where id = v_dispute.id
  returning id into v_id;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (v_uid, 'learner', 'dispute.vote', 'session_dispute', v_id::text, p_reason,
     json_build_object('session_id', p_session_id, 'tranche', p_tranche,
                       'votes', v_votes, 'needed', v_needed)::jsonb);

  return json_build_object('dispute_id', v_id, 'votes', v_votes, 'needed', v_needed,
                           'status', case when v_votes >= v_needed then 'open' else 'gathering' end,
                           'tranche_held', v_votes >= v_needed);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  RESOLVE A DISPUTE. Admin only, and NOT an admin who is a party.
--
--  Separation of duties is a database rule here because it is exactly the
--  kind of check that gets skipped by whoever is closest to the incident.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.resolve_dispute(
  p_dispute_id uuid,
  p_direction  text,     -- 'mentor' | 'learners'
  p_reason     text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_dispute public.session_disputes%rowtype;
  v_status  text;
  v_refunded integer := 0;
  v_order   record;
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;
  if p_direction not in ('mentor','learners') then
    raise exception 'VALIDATION_FAILED: direction must be mentor or learners';
  end if;
  if p_reason is null or length(trim(p_reason)) < 10 then
    raise exception 'REASON_REQUIRED: a resolution without a reason is not reviewable';
  end if;

  select * into v_dispute from public.session_disputes where id = p_dispute_id for update;
  if not found then
    raise exception 'NOT_FOUND: no such dispute';
  end if;
  if v_dispute.status not in ('gathering','open') then
    raise exception 'CONFLICT: this dispute is already resolved';
  end if;

  -- ⚠️  SEPARATION OF DUTIES. An admin who taught the session, paid for
  --     it, or sat in it cannot decide who keeps the money.
  if public.is_session_party(v_dispute.session_id) then
    raise exception 'SEPARATION_OF_DUTIES: you are a party to this session';
  end if;

  v_status := case when p_direction = 'mentor' then 'upheld_mentor' else 'upheld_learners' end;

  if p_direction = 'learners' then
    -- Refund the disputed tranche and everything still held, then cancel.
    -- Held funds are at the aggregator; this records the instruction.
    for v_order in
      select * from public.payment_orders
      where session_id = v_dispute.session_id
        and status in ('paid_held','partially_refunded')
      for update
    loop
      insert into public.refunds (order_id, amount_paise, reason, requested_by)
      values (v_order.id,
              v_order.amount_paise - v_order.refunded_paise,
              'dispute upheld: ' || p_reason,
              v_uid);
      v_refunded := v_refunded + (v_order.amount_paise - v_order.refunded_paise);
    end loop;

    update public.sessions
       set status = 'cancelled',
           cancelled_reason = 'dispute upheld for learners'
     where id = v_dispute.session_id
       and status not in ('cancelled','completed');
  end if;

  update public.session_disputes
     set status = v_status, resolved_by = v_uid,
         resolution = p_reason, resolved_at = now()
   where id = p_dispute_id;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (v_uid, 'admin', 'dispute.resolved', 'session_dispute', p_dispute_id::text, p_reason,
     json_build_object('direction', p_direction, 'tranche', v_dispute.tranche,
                       'refunded_paise', v_refunded)::jsonb);

  return json_build_object('dispute_id', p_dispute_id, 'status', v_status,
                           'refunded_paise', v_refunded);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  AUTO-RELEASE. The bounded window, enforced by a sweep rather than by
--  hoping someone presses a button.
--
--  Returns what it did. It releases only tranches whose window closed
--  with no open dispute — anything contested is left alone.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.auto_release_undisputed_tranches()
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_window   int;
  v_released int := 0;
  v_skipped  int := 0;
  v_del      record;
begin
  select window_hours into v_window from public.dispute_settings where id;

  for v_del in
    select d.*, s.mentor_id
      from public.session_deliverables d
      join public.sessions s on s.id = d.session_id
     where d.completed_at is not null
       and d.tranche is not null
       and d.completed_at < now() - make_interval(hours => v_window)
       and s.status = 'completed'
  loop
    if exists (
      select 1 from public.session_disputes x
      where x.session_id = v_del.session_id
        and x.tranche = v_del.tranche
        and x.status in ('gathering','open')
    ) then
      v_skipped := v_skipped + 1;
      continue;
    end if;

    -- Any order on this session with funds still held is now releasable.
    -- release_payout re-derives the amount; this never computes money.
    declare
      v_order record;
    begin
      for v_order in
        select id from public.payment_orders
        where session_id = v_del.session_id and status = 'paid_held'
      loop
        begin
          perform public.release_payout(v_order.id, v_del.tranche);
          v_released := v_released + 1;
        exception when others then
          -- KYC not done, payouts held, nothing left: all legitimate
          -- reasons to skip one order without failing the whole sweep.
          v_skipped := v_skipped + 1;
        end;
      end loop;
    end;
  end loop;

  return json_build_object('released', v_released, 'skipped', v_skipped);
end;
$$;

comment on function public.auto_release_undisputed_tranches is
  'The bounded end of the dispute window. An unbounded hold is a de-facto refusal to pay.';

-- ═══════════════════════════════════════════════════════════════════════
--  CHARGEBACKS.
--
--  Intake does three things at once, on purpose: records the case,
--  assembles the evidence WHILE IT STILL EXISTS, and decides whether this
--  is a seat release or a recovery case.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.record_chargeback(
  p_gateway_chargeback_id text,
  p_gateway_order_id      text,
  p_amount_paise          integer,
  p_reason                text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_order     public.payment_orders%rowtype;
  v_session   public.sessions%rowtype;
  v_id        uuid;
  v_after     boolean;
  v_evidence  jsonb;
  v_recovery  uuid;
  v_count     int;
begin
  select * into v_order from public.payment_orders
  where gateway_order_id = p_gateway_order_id for update;
  if not found then
    raise exception 'NOT_FOUND: no order for that gateway id';
  end if;

  -- Idempotent on the aggregator's id, like every other money event.
  select id into v_id from public.chargebacks
  where gateway_chargeback_id = p_gateway_chargeback_id;
  if v_id is not null then
    return json_build_object('chargeback_id', v_id, 'created', false);
  end if;

  select * into v_session from public.sessions where id = v_order.session_id;

  -- Did the money already leave? That is the whole difference between an
  -- annoyance and a loss.
  v_after := exists (
    select 1 from public.payouts
    where session_id = v_order.session_id
      and mentor_id = v_order.mentor_id
      and status in ('processing','paid')
  ) or v_order.status = 'released';

  -- Evidence, gathered now. Asked for weeks later, half of it is gone.
  select jsonb_build_object(
    'session_id',        v_order.session_id,
    'session_status',    coalesce(v_session.status, 'unknown'),
    'scheduled_at',      v_session.scheduled_at,
    'learner_attended',  coalesce((
        select p.attended from public.session_participants p
        where p.session_id = v_order.session_id and p.user_id = v_order.learner_id
      ), false),
    'attendance_count',  (select count(*) from public.session_participants p
                          where p.session_id = v_order.session_id and p.attended),
    'materials_delivered', (select count(*) from public.session_materials m
                            where m.session_id = v_order.session_id),
    'deliverables_declared', (select count(*) from public.session_deliverables d
                              where d.session_id = v_order.session_id),
    'deliverables_completed', (select count(*) from public.session_deliverables d
                               where d.session_id = v_order.session_id
                                 and d.completed_at is not null),
    'assembled_at', now()
  ) into v_evidence;

  insert into public.chargebacks
    (order_id, gateway_chargeback_id, amount_paise, reason, after_release, evidence)
  values
    (v_order.id, p_gateway_chargeback_id, p_amount_paise, p_reason, v_after, v_evidence)
  returning id into v_id;

  if v_after then
    -- The expensive case. Open a recovery case, hold their payouts, and
    -- record the exposure so it is a number on a screen rather than a
    -- surprise in a bank statement.
    insert into public.recovery_cases
      (mentor_id, chargeback_id, amount_paise, exposure_paise, note)
    values
      (v_order.mentor_id, v_id, p_amount_paise, p_amount_paise,
       'chargeback after release: ' || p_reason)
    returning id into v_recovery;

    update public.payout_accounts
       set payouts_held = true,
           hold_reason = 'open recovery case'
     where user_id = v_order.mentor_id;
  else
    -- Nothing has left yet. Mark the order and free the seat.
    update public.payment_orders
       set status = 'charged_back'
     where id = v_order.id;

    update public.session_participants
       set seat_status = 'released'
     where session_id = v_order.session_id and user_id = v_order.learner_id;
  end if;

  -- Repeated chargebacks flag a learner. Not a ban — an admin can still
  -- let them in, but they have to choose to.
  update public.learner_profiles
     set upheld_chargebacks = upheld_chargebacks + 1
   where user_id = v_order.learner_id
  returning upheld_chargebacks into v_count;

  if coalesce(v_count, 0) >= 2 then
    update public.learner_profiles
       set enrolment_requires_approval = true
     where user_id = v_order.learner_id;
  end if;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (null, 'system', 'chargeback.received', 'payment_order', v_order.id::text, p_reason,
     json_build_object('chargeback_id', v_id, 'amount_paise', p_amount_paise,
                       'after_release', v_after, 'recovery_case_id', v_recovery)::jsonb);

  return json_build_object('chargeback_id', v_id, 'created', true,
                           'after_release', v_after, 'recovery_case_id', v_recovery,
                           'learner_flagged', coalesce(v_count, 0) >= 2);
end;
$$;

-- The order status check gains one value. Forward-only: drop and re-add.
alter table public.payment_orders drop constraint if exists payment_orders_status_check;
alter table public.payment_orders add constraint payment_orders_status_check
  check (status in ('created','attempted','paid_held','released','refunded',
                    'partially_refunded','failed','cancelled','charged_back'));

-- ═══════════════════════════════════════════════════════════════════════
--  RESOLVE A RECOVERY CASE. Releases the payout hold when nothing else
--  is outstanding — holding a mentor's money for a case that closed is
--  the same failure as never holding it at all.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.resolve_recovery_case(
  p_case_id uuid,
  p_outcome text,     -- 'recovered' | 'written_off' | 'waived'
  p_note    text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  v_case public.recovery_cases%rowtype;
  v_open int;
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;
  if p_outcome not in ('recovered','written_off','waived') then
    raise exception 'VALIDATION_FAILED: unknown recovery outcome';
  end if;
  if p_note is null or length(trim(p_note)) < 5 then
    raise exception 'REASON_REQUIRED';
  end if;

  select * into v_case from public.recovery_cases where id = p_case_id for update;
  if not found then
    raise exception 'NOT_FOUND: no such recovery case';
  end if;
  if v_case.status <> 'open' then
    raise exception 'CONFLICT: this case is already closed';
  end if;

  update public.recovery_cases
     set status = p_outcome, note = p_note, resolved_by = v_uid,
         resolved_at = now(), exposure_paise = 0
   where id = p_case_id;

  select count(*) into v_open from public.recovery_cases
  where mentor_id = v_case.mentor_id and status = 'open';

  if v_open = 0 then
    update public.payout_accounts
       set payouts_held = false, hold_reason = null
     where user_id = v_case.mentor_id;
  end if;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (v_uid, 'admin', 'recovery.' || p_outcome, 'recovery_case', p_case_id::text, p_note,
     json_build_object('mentor_id', v_case.mentor_id,
                       'amount_paise', v_case.amount_paise,
                       'payouts_unheld', v_open = 0)::jsonb);

  return json_build_object('case_id', p_case_id, 'status', p_outcome,
                           'payouts_unheld', v_open = 0);
end;
$$;

-- Submitting representment evidence. The evidence itself was assembled at
-- intake; this records that a human sent it.
create or replace function public.submit_chargeback_evidence(p_chargeback_id uuid)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_cb  public.chargebacks%rowtype;
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;

  select * into v_cb from public.chargebacks where id = p_chargeback_id for update;
  if not found then
    raise exception 'NOT_FOUND: no such chargeback';
  end if;
  if v_cb.status <> 'received' then
    raise exception 'CONFLICT: evidence can only be submitted on a new chargeback';
  end if;

  update public.chargebacks
     set status = 'representing', evidence_submitted_at = now()
   where id = p_chargeback_id;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values
    (v_uid, 'admin', 'chargeback.represented', 'chargeback', p_chargeback_id::text,
     v_cb.evidence);

  return json_build_object('chargeback_id', p_chargeback_id, 'status', 'representing');
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  PAYOUT FAILURES.
--
--  ⚠️  A FAILED PAYOUT IS NOT A LOST PAYOUT. The row stays, the amount
--      stays attributable to that mentor, and it is picked up again. The
--      failure mode this guards against is a payout that fails, gets
--      marked failed, and is then invisible to everyone including the
--      mentor waiting for it.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.record_payout_failure(
  p_payout_id uuid,
  p_reason    text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_payout public.payouts%rowtype;
  v_next   timestamptz;
  v_final  boolean;
begin
  select * into v_payout from public.payouts where id = p_payout_id for update;
  if not found then
    raise exception 'NOT_FOUND: no such payout';
  end if;

  v_final := (v_payout.attempts + 1) >= v_payout.max_attempts;
  -- Bounded backoff: 1h, then 6h, then 24h. Null once we stop retrying,
  -- and that null is what puts it in the admin queue rather than a loop.
  v_next := case
    when v_final then null
    when v_payout.attempts = 0 then now() + interval '1 hour'
    when v_payout.attempts = 1 then now() + interval '6 hours'
    else now() + interval '24 hours'
  end;

  update public.payouts
     set status = 'failed',
         failure_reason = p_reason,
         attempts = attempts + 1,
         last_attempt_at = now(),
         next_retry_at = v_next
   where id = p_payout_id;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (null, 'system', 'payout.failed', 'payout', p_payout_id::text, p_reason,
     json_build_object('mentor_id', v_payout.mentor_id,
                       'amount_paise', v_payout.amount_paise,
                       'attempt', v_payout.attempts + 1,
                       'final', v_final)::jsonb);

  return json_build_object('payout_id', p_payout_id, 'attempt', v_payout.attempts + 1,
                           'final', v_final, 'next_retry_at', v_next);
end;
$$;

-- What the next batch should pick up. Includes both the scheduled retries
-- and everything that exhausted its attempts, because the second group is
-- exactly what must not be forgotten.
create or replace function public.payouts_due_for_retry()
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_rows json;
begin
  select coalesce(json_agg(row_to_json(t)), '[]'::json) into v_rows
  from (
    select p.id, p.mentor_id, p.session_id, p.amount_paise, p.attempts,
           p.max_attempts, p.failure_reason, p.next_retry_at,
           (p.attempts >= p.max_attempts) as exhausted
      from public.payouts p
      left join public.payout_accounts a on a.user_id = p.mentor_id
     where p.status = 'failed'
       and coalesce(a.payouts_held, false) = false
       and (p.next_retry_at is null or p.next_retry_at <= now())
     order by p.created_at
  ) t;

  return v_rows;
end;
$$;

comment on function public.payouts_due_for_retry is
  'Failed payouts stay attributable and reappear here. Exhausted ones are included and flagged - the admin queue is where they land, not oblivion.';

-- ── Release must respect a payout hold ────────────────────────────────
--  release_payout was defined in 019 before recovery cases existed.
--  Redefined here rather than patched: forward-only, and the whole body
--  stays readable in one place.
create or replace function public.release_payout(
  p_order_id uuid,
  p_tranche  int default 1
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_order    public.payment_orders%rowtype;
  v_session  public.sessions%rowtype;
  v_paid_out integer;
  v_available integer;
  v_id       uuid;
  v_held     boolean;
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;

  select * into v_order from public.payment_orders where id = p_order_id for update;
  if not found then
    raise exception 'NOT_FOUND: no such order';
  end if;
  if v_order.status <> 'paid_held' then
    raise exception 'CONFLICT: only held funds can be released';
  end if;

  select * into v_session from public.sessions where id = v_order.session_id;
  if v_session.status <> 'completed' then
    raise exception 'SESSION_NOT_COMPLETED: nothing is released before delivery';
  end if;

  -- A dispute holds ONLY its own tranche.
  if exists (
    select 1 from public.session_disputes d
    where d.session_id = v_order.session_id
      and d.tranche = p_tranche
      and d.status in ('gathering','open')
  ) then
    raise exception 'DISPUTE_OPEN: this tranche is disputed';
  end if;

  if not exists (
    select 1 from public.payout_accounts
    where user_id = v_order.mentor_id and kyc_status = 'verified'
  ) then
    raise exception 'KYC_REQUIRED';
  end if;

  select payouts_held into v_held
  from public.payout_accounts where user_id = v_order.mentor_id;

  if coalesce(v_held, false) then
    raise exception 'PAYOUTS_HELD: an open recovery case is against this mentor';
  end if;

  -- PER ORDER, not per session. See the note above the order_id column:
  -- counting per session pays a mentor for one learner in a pooled group
  -- and refuses every other order on it.
  select coalesce(sum(amount_paise), 0) into v_paid_out
  from public.payouts
  where order_id = v_order.id
    and status in ('pending','processing','paid','failed');

  v_available := v_order.mentor_amount_paise - v_order.refunded_paise - v_paid_out;
  if v_available <= 0 then
    raise exception 'CONFLICT: nothing left to release on this order';
  end if;

  insert into public.payouts (mentor_id, session_id, order_id, amount_paise, tranche)
  values (v_order.mentor_id, v_order.session_id, v_order.id, v_available, p_tranche)
  returning id into v_id;

  update public.payment_orders
     set status = 'released', released_at = now()
   where id = p_order_id;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values
    (auth.uid(), 'admin', 'payout.released', 'payout', v_id::text,
     json_build_object('order_id', p_order_id, 'amount_paise', v_available,
                       'tranche', p_tranche)::jsonb);

  return json_build_object('payout_id', v_id, 'amount_paise', v_available);
end;
$$;

-- ── Dispute rate, for admins only ─────────────────────────────────────
--  Visible internally, never on a public profile. A dispute rate on a
--  profile page would be read as an accusation, and most disputes resolve
--  for the mentor.
create or replace function public.mentor_dispute_rate(p_mentor_id uuid, p_last int default 10)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_total    int;
  v_disputed int;
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;

  with recent as (
    select id from public.sessions
    where mentor_id = p_mentor_id and status in ('completed','cancelled')
    order by coalesce(completed_at, updated_at) desc
    limit p_last
  )
  select count(*),
         count(*) filter (where exists (
           select 1 from public.session_disputes d where d.session_id = recent.id))
    into v_total, v_disputed
  from recent;

  return json_build_object('sessions', v_total, 'disputed', v_disputed,
                           'rate_bps', case when v_total = 0 then 0
                                            else (v_disputed * 10000) / v_total end);
end;
$$;

comment on function public.mentor_dispute_rate is
  'Admin-only. Never surfaced publicly - most disputes resolve for the mentor, and a public rate would read as an accusation.';

-- ── Flags ─────────────────────────────────────────────────────────────
insert into public.feature_flags (key, enabled, description) values
  ('enableDisputes',   false, 'Learners may dispute a milestone and hold its tranche.'),
  ('enableChargebacks', false, 'Process chargeback notifications from the aggregator.')
on conflict (key) do nothing;
