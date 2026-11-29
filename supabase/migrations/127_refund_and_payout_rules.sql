-- ═══════════════════════════════════════════════════════════════════════
--  127 — THE REFUND RULE, AND WHEN A MENTOR ACTUALLY GETS PAID
-- ═══════════════════════════════════════════════════════════════════════
--
--  Four money changes. Each is separable but they share one principle,
--  which is the railway rule the product owner stated:
--
--      the provider fails      → your money back
--      the provider changes    → you may leave, with your money back
--      you change your mind    → the terms you agreed to
--      the service was given   → nothing
--
--  PART A  a class that WAS taught stops refunding in full
--  PART B  a postponement becomes a real exit right, not a dead boolean
--  PART C  one co-mentor without KYC stops blocking everybody's payout
--  PART D  payout eligibility: milestones, full duration, 30% acknowledged
--
--  NOT IN HERE: mentor substitution ("assign a new mentor and continue").
--  That needs learner CONSENT — a replacement nobody accepted is not
--  delivery — so it is a flow with a proposal, an accept/decline per
--  learner and an expiry, not a predicate. It gets its own migration.
--  Until it lands, a mentor walking out still refunds, which is the safe
--  direction to be wrong in.
-- ═══════════════════════════════════════════════════════════════════════


-- ═══════════════════════════════════════════════════════════════════════
--  PART A — "NO MILESTONES DECLARED" MUST NOT MEAN "NOTHING WAS TAUGHT"
-- ═══════════════════════════════════════════════════════════════════════
--
--  ⚠️  THE MOST EXPENSIVE HOLE FOUND IN THIS AUDIT.
--
--      `compute_refund` for partial_delivery counted rows in
--      session_deliverables. Milestones are NOT declared by default, so
--      for a typical class the count is zero — and the zero branch
--      returned:
--
--          refund_paise = the whole remaining amount   ("no milestones
--          were declared")
--
--      So: mentor teaches the full class → learner claims partial
--      delivery → no milestones exist → 100% back. If the payout had
--      already released, the platform has PAID THE MENTOR AND REFUNDED
--      THE LEARNER IN FULL, and the shortfall comes out of an account
--      that by rule 10 never holds our money in the first place.
--
--      Worse than the withdrawal hole 126 closed: that one needed the
--      learner to act before release. This one works afterwards.
--
--  THE FIX: with nothing declared, fall back to the only other evidence
--  of delivery we have — the session's own status. Completed means it was
--  taught. Anything else is genuine non-delivery and still pays in full.
-- ═══════════════════════════════════════════════════════════════════════

create or replace function public.compute_refund(
  p_order_id  uuid,
  p_situation text
)
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_order     public.payment_orders%rowtype;
  v_policy    public.refund_policies%rowtype;
  v_frozen    public.order_refund_policy%rowtype;
  v_session   public.sessions%rowtype;
  v_refundable integer;
  v_bps       int;
  v_hours     numeric;
  v_band      text;
  v_total     int;
  v_done      int;
begin
  select * into v_order from public.payment_orders where id = p_order_id;
  if not found then
    raise exception 'NOT_FOUND: no such order';
  end if;

  v_refundable := v_order.amount_paise - v_order.refunded_paise;
  if v_refundable <= 0 then
    return json_build_object('refund_paise', 0, 'reason_code', 'policy_withdrawal',
                             'basis', 'nothing left to refund');
  end if;

  select * into v_session from public.sessions where id = v_order.session_id;

  -- ── 1. NON-DELIVERY. 100%, always, whatever the tier. ──────────────
  -- The provider failed. This is the branch that must never be narrowed.
  if p_situation in ('mentor_cancelled','pool_not_filled','mentor_no_show',
                     'not_held','platform_cancelled') then
    return json_build_object(
      'refund_paise', v_refundable,
      'refund_bps', 10000,
      'reason_code', 'non_delivery',
      'tier_consulted', false,
      'basis', 'the session did not happen');
  end if;

  -- ── 1b. THE PROVIDER MOVED IT AND THE LEARNER IS LEAVING. 100%. ────
  -- Part B wires this to the reschedule flow. A learner who agreed to a
  -- date did not agree to a different one, so leaving costs them nothing
  -- — the tier is not consulted, exactly as for non-delivery.
  if p_situation = 'schedule_postponed' then
    return json_build_object(
      'refund_paise', v_refundable,
      'refund_bps', 10000,
      'reason_code', 'non_delivery',
      'tier_consulted', false,
      'basis', 'the class was moved after you booked, so you are refunded in full');
  end if;

  -- ── 2. PARTIAL DELIVERY. Pro-rata by milestone. ────────────────────
  if p_situation = 'partial_delivery' then
    select count(*), count(*) filter (where completed_at is not null)
      into v_total, v_done
    from public.session_deliverables where session_id = v_order.session_id;

    if coalesce(v_total, 0) = 0 then
      -- ⚠️  NOTHING DECLARED IS NOT EVIDENCE OF NOTHING TAUGHT. This
      --     returned the full amount, which is the hole described above.
      if v_session.status = 'completed' then
        return json_build_object('refund_paise', 0, 'refund_bps', 0,
                                 'reason_code', 'partial_delivery', 'tier_consulted', false,
                                 'milestones_total', 0, 'milestones_delivered', 0,
                                 'basis', 'this class was taught in full');
      end if;

      -- Not completed and nothing declared → genuinely undelivered.
      return json_build_object('refund_paise', v_refundable, 'refund_bps', 10000,
                               'reason_code', 'partial_delivery', 'tier_consulted', false,
                               'basis', 'this class was not delivered');
    end if;

    return json_build_object(
      'refund_paise', (v_refundable::bigint * (v_total - v_done)) / v_total,
      'refund_bps', ((v_total - v_done) * 10000) / v_total,
      'reason_code', 'partial_delivery',
      'tier_consulted', false,
      'milestones_total', v_total,
      'milestones_delivered', v_done,
      'basis', format('%s of %s milestones delivered', v_done, v_total));
  end if;

  if p_situation not in ('learner_withdrawal','learner_no_show') then
    raise exception 'VALIDATION_FAILED: unknown refund situation %', p_situation;
  end if;

  -- ── 2b. ALREADY DELIVERED (126). Before the frozen-policy lookup. ──
  if p_situation = 'learner_withdrawal' and v_session.status = 'completed' then
    return json_build_object(
      'refund_paise', 0, 'refund_bps', 0,
      'reason_code', 'policy_withdrawal', 'tier_consulted', false,
      'basis', 'this class has already been taught, so there is nothing to refund');
  end if;

  -- ── 3. LEARNER CHANGED THEIR MIND, BEFORE DELIVERY. Tier applies. ──
  select * into v_frozen from public.order_refund_policy where order_id = p_order_id;
  if found then
    select * into v_policy from public.refund_policies where id = v_frozen.policy_id;
  end if;

  if v_policy.id is null then
    return json_build_object('refund_paise', v_refundable, 'refund_bps', 10000,
                             'reason_code', 'policy_withdrawal', 'tier_consulted', false,
                             'basis', 'no policy was agreed, so the most generous terms apply');
  end if;

  if p_situation = 'learner_no_show' then
    v_bps := v_policy.refund_bps_no_show;
    v_band := 'no-show';
  else
    v_hours := extract(epoch from (v_session.scheduled_at - now())) / 3600.0;
    if v_hours >= v_policy.far_hours then
      v_bps := v_policy.refund_bps_far;
      v_band := format('%s+ hours before', v_policy.far_hours);
    elsif v_hours >= v_policy.near_hours then
      v_bps := v_policy.refund_bps_mid;
      v_band := format('%s-%s hours before', v_policy.near_hours, v_policy.far_hours);
    else
      v_bps := v_policy.refund_bps_near;
      v_band := format('under %s hours before', v_policy.near_hours);
    end if;
  end if;

  return json_build_object(
    'refund_paise', (v_refundable::bigint * v_bps / 10000)::int,
    'refund_bps', v_bps,
    'reason_code', 'policy_withdrawal',
    'tier_consulted', true,
    'tier', v_policy.tier,
    'band', v_band,
    'basis', format('%s policy, %s', v_policy.label, v_band));
end;
$$;


-- ═══════════════════════════════════════════════════════════════════════
--  PART B — A POSTPONEMENT BECOMES A REAL REFUND
-- ═══════════════════════════════════════════════════════════════════════
--
--  ⚠️  `session_participants.refund_required` HAS EXISTED SINCE 015 AND
--      NOTHING HAS EVER CONSUMED IT.
--
--      `respond_to_schedule_change` sets it when a learner withdraws
--      after a reschedule and the price is above zero. The repository
--      maps it, the route returns it, the type declares it — and no code
--      anywhere creates a refund from it. The 015 comment says
--      "payments will make this meaningful"; payments arrived four
--      sprints ago and did not.
--
--      So today: a mentor moves the date, the learner withdraws, their
--      seat is released, the flag is set true, and their money stays put.
--      That is the fifth capability found in this codebase with no
--      reachable path, and the only one that holds somebody's money.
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
  v_order   public.payment_orders%rowtype;
  v_quote   json;
  v_amount  int := 0;
  v_refund_id uuid;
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

  v_refund := (p_response = 'withdrawn') and v_session.price_paise > 0;

  update public.session_participants
     set response = p_response,
         responded_at = now(),
         refund_required = v_refund,
         seat_status = case when p_response = 'withdrawn' then 'released' else seat_status end
   where session_id = p_session_id and user_id = v_uid;

  -- Now actually give them their money back.
  if v_refund then
    -- The learner's own paid order for this session. `payer_user_id` may
    -- differ (somebody else paid the seat), and the refund follows the
    -- MONEY, not the seat — refunding a payer who did not pay is a second
    -- bug wearing the first one's clothes.
    -- ⚠️  LOCKED, NOT JUST SELECTED. Without `for update` two concurrent
    --     calls (a double-click, or a client retry after a timeout that
    --     actually succeeded server-side) both pass the "no refund exists
    --     yet" check below before either commits its insert, producing two
    --     refund rows and double-crediting `refunded_paise` — exactly the
    --     idempotency failure rule 2 exists to prevent. Locking the order
    --     row serialises the second caller behind the first, so it sees the
    --     refund the first one just created. Same pattern `release_split_payout`
    --     already uses for the same reason.
    select * into v_order
      from public.payment_orders
     where session_id = p_session_id
       and learner_id = v_uid
       and status in ('paid_held','released','partially_refunded')
     order by created_at desc
     limit 1
       for update;

    if found then
      v_quote  := public.compute_refund(v_order.id, 'schedule_postponed');
      v_amount := coalesce((v_quote->>'refund_paise')::int, 0);

      if v_amount > 0 then
        -- Idempotent on (order, reason_code): re-answering the same
        -- schedule change must not refund twice. There is no external
        -- event id here, so the situation itself is the key.
        select id into v_refund_id from public.refunds
         where order_id = v_order.id and reason_code = 'non_delivery'
           and reason like 'schedule change%'
         limit 1;

        if v_refund_id is null then
          insert into public.refunds
            (order_id, amount_paise, reason, status, requested_by, reason_code, payee_user_id)
          values
            (v_order.id, v_amount,
             format('schedule change: %s', coalesce(v_quote->>'basis', 'class was moved')),
             'pending', v_uid, 'non_delivery',
             coalesce(v_order.payer_user_id, v_order.learner_id))
          returning id into v_refund_id;

          update public.payment_orders
             set refunded_paise = refunded_paise + v_amount,
                 status = case
                   when refunded_paise + v_amount >= amount_paise then 'refunded'
                   else 'partially_refunded' end,
                 updated_at = now()
           where id = v_order.id;

          insert into public.audit_log
            (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
          values
            (v_uid, 'learner', 'refund.schedule_change', 'payment_order',
             v_order.id::text, 'learner withdrew after a schedule change',
             jsonb_build_object('session_id', p_session_id,
                                'amount_paise', v_amount,
                                'refund_id', v_refund_id));
        end if;
      end if;
    end if;
  end if;

  return json_build_object(
    'session_id', p_session_id,
    'response', p_response,
    'refund_required', v_refund,
    -- So the UI can state the figure instead of "a refund may apply".
    'refund_paise', v_amount,
    'refund_id', v_refund_id
  );
end;
$$;


-- ═══════════════════════════════════════════════════════════════════════
--  PART C — ONE MISSING KYC MUST NOT FREEZE EVERYONE ELSE'S MONEY
-- ═══════════════════════════════════════════════════════════════════════
--
--  ⚠️  `release_split_payout` raised KYC_REQUIRED from INSIDE the
--      per-co-mentor loop, so the whole transaction aborted. The lead
--      mentor — whose own KYC is fine and who taught the class — could
--      not be paid because an invited co-mentor had not finished
--      onboarding at the gateway. One unresponsive person froze the
--      entire class's payout, indefinitely, with no way for anybody else
--      to act.
--
--  Each recipient is now independent: verified recipients are paid, the
--  rest are reported as skipped and stay claimable on a later call
--  (payouts are summed per order, so a second release picks up exactly
--  what was left). The LEAD is the exception — if the lead cannot be
--  paid the remainder has nowhere to go, so that still raises.
-- ═══════════════════════════════════════════════════════════════════════

create or replace function public.release_split_payout(
  p_order_id uuid, p_tranche int default 1
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_order   public.payment_orders%rowtype;
  v_session public.sessions%rowtype;
  v_available int;
  v_paid_out  int;
  v_co_total  int;
  v_lead_bps  int;
  v_allocated int := 0;
  v_results json[] := '{}';
  v_skipped json[] := '{}';
  r record;
  v_share int;
  v_id uuid;
begin
  perform public.require_scope('finance');

  select * into v_order from public.payment_orders where id = p_order_id for update;
  if not found then raise exception 'NOT_FOUND: no such order'; end if;
  if v_order.status not in ('paid_held','released') then
    raise exception 'CONFLICT: only held funds can be released';
  end if;

  select * into v_session from public.sessions where id = v_order.session_id;
  if v_session.status <> 'completed' then
    raise exception 'SESSION_NOT_COMPLETED: nothing is released before delivery';
  end if;

  if exists (
    select 1 from public.session_disputes d
     where d.session_id = v_order.session_id
       and d.tranche = p_tranche
       and d.status in ('gathering', 'open')
  ) then
    raise exception 'DISPUTE_OPEN: this tranche is disputed';
  end if;

  select coalesce(sum(share_bps), 0) into v_co_total
    from public.session_co_mentors
   where session_id = v_order.session_id and declined_at is null;

  if v_co_total = 0 then
    return public.release_payout(p_order_id, p_tranche);
  end if;

  v_lead_bps := 10000 - v_co_total;
  if v_lead_bps <= 0 then raise exception 'SHARES_MUST_TOTAL_10000'; end if;

  select coalesce(sum(amount_paise), 0) into v_paid_out
    from public.payouts
   where order_id = v_order.id
     and status in ('pending', 'processing', 'paid', 'failed');

  v_available := v_order.mentor_amount_paise - v_order.refunded_paise - v_paid_out;
  if v_available <= 0 then
    raise exception 'CONFLICT: nothing left to release on this order';
  end if;

  for r in
    select mentor_id, share_bps
      from public.session_co_mentors
     where session_id = v_order.session_id and declined_at is null
     order by mentor_id
  loop
    -- Share of the ORIGINAL available, so skipping somebody does not
    -- silently enlarge the next person's cut.
    v_share := (v_available::bigint * r.share_bps / 10000)::int;

    if v_share > 0 then
      if not exists (
        select 1 from public.payout_accounts
         where user_id = r.mentor_id and kyc_status = 'verified'
      ) then
        -- Skipped, not fatal. Their share stays unallocated and a later
        -- call picks it up once KYC clears.
        v_skipped := v_skipped || json_build_object(
          'mentor_id', r.mentor_id, 'amount_paise', v_share, 'reason', 'KYC_REQUIRED');
        continue;
      end if;

      if exists (
        select 1 from public.payouts
         where order_id = v_order.id and mentor_id = r.mentor_id
           and tranche = p_tranche and status <> 'cancelled'
      ) then
        continue;   -- already released to this person for this tranche
      end if;

      insert into public.payouts (mentor_id, session_id, order_id, amount_paise, tranche)
      values (r.mentor_id, v_order.session_id, v_order.id, v_share, p_tranche)
      returning id into v_id;

      v_allocated := v_allocated + v_share;
      v_results := v_results || json_build_object(
        'mentor_id', r.mentor_id, 'payout_id', v_id, 'amount_paise', v_share);
    end if;
  end loop;

  -- The lead takes their share plus the rounding remainder — but only the
  -- remainder of what was actually distributable. A skipped co-mentor's
  -- share is NOT swept to the lead; it is still owed to that co-mentor.
  v_share := (v_available::bigint * v_lead_bps / 10000)::int
             + (v_available - (v_available::bigint * v_lead_bps / 10000)::int
                - (select coalesce(sum((s->>'amount_paise')::int), 0)
                     from unnest(v_skipped) s)
                - v_allocated);

  if v_share > 0 and not exists (
    select 1 from public.payouts
     where order_id = v_order.id and mentor_id = v_order.mentor_id
       and tranche = p_tranche and status <> 'cancelled'
  ) then
    -- The lead is NOT skippable: the remainder has nowhere else to go.
    if not exists (
      select 1 from public.payout_accounts
       where user_id = v_order.mentor_id and kyc_status = 'verified'
    ) then
      raise exception 'KYC_REQUIRED';
    end if;

    insert into public.payouts (mentor_id, session_id, order_id, amount_paise, tranche)
    values (v_order.mentor_id, v_order.session_id, v_order.id, v_share, p_tranche)
    returning id into v_id;

    v_allocated := v_allocated + v_share;
    v_results := v_results || json_build_object(
      'mentor_id', v_order.mentor_id, 'payout_id', v_id, 'amount_paise', v_share);
  end if;

  if v_allocated > v_available then
    raise exception 'CONFLICT: split exceeded the available amount';
  end if;

  -- Only fully released once nobody is still owed anything.
  update public.payment_orders
     set status = case when array_length(v_skipped, 1) is null
                       then 'released' else 'paid_held' end,
         updated_at = now()
   where id = v_order.id;

  return json_build_object(
    'released_paise', v_allocated,
    'splits', to_json(v_results),
    'skipped', to_json(v_skipped)
  );
end;
$$;


-- ═══════════════════════════════════════════════════════════════════════
--  PART D — WHEN IS A PAYOUT ACTUALLY DUE?
-- ═══════════════════════════════════════════════════════════════════════
--
--  `release_payout` only ever asked "is the session completed, and does
--  the mentor have KYC". It takes a p_tranche argument that NOTHING
--  computes. There was no notion of how much of the work was done, how
--  many learners turned up, or whether anybody confirmed it happened.
--
--  The rule, as specified:
--
--    · milestones declared → pay for what was delivered, per tranche
--    · single class, none declared → pay only if it ran its FULL
--      scheduled duration (a 5-minute call is not an hour's teaching)
--    · at least 30% of confirmed learners acknowledged it — attended, or
--      left feedback
--
--  ⚠️  THE 30% IS AN ACCELERATOR, NOT A GATE, AND THAT IS DELIBERATE.
--
--      Learners not clicking is not evidence of non-delivery. A gate a
--      mentor cannot satisfy through their own effort is a trap: their
--      money sits in the aggregator because other people were apathetic.
--      So below 30% the payout is HELD FOR A GRACE WINDOW and then
--      becomes due anyway. Real non-delivery has its own machinery —
--      disputes block the tranche, recovery cases block the mentor,
--      non-delivery refunds at 100%.
-- ═══════════════════════════════════════════════════════════════════════

-- Plain `create table`, not `if not exists`: migrations are forward-only so
-- the guard buys nothing, and the docs drift-checker counts the house form.
create table public.payout_eligibility_settings (
  id                      boolean primary key default true check (id),
  acknowledged_bps        int not null default 3000
    check (acknowledged_bps between 0 and 10000),
  grace_hours             int not null default 168   -- 7 days
    check (grace_hours between 0 and 8760),
  full_duration_bps       int not null default 9000  -- 90% of scheduled minutes
    check (full_duration_bps between 0 and 10000),
  updated_by              uuid references public.profiles(id),
  updated_at              timestamptz not null default now()
);

insert into public.payout_eligibility_settings (id) values (true)
on conflict (id) do nothing;

alter table public.payout_eligibility_settings enable row level security;

create policy payout_eligibility_settings_read
  on public.payout_eligibility_settings for select
  using (public.has_scope('finance'));

create policy payout_eligibility_settings_write
  on public.payout_eligibility_settings for update
  using (public.has_scope('finance')) with check (public.has_scope('finance'));

comment on table public.payout_eligibility_settings is
  'Thresholds for automatic payout release. acknowledged_bps is an ACCELERATOR: '
  'below it a payout waits grace_hours and then becomes due anyway, because learner '
  'apathy is not evidence of non-delivery.';


create or replace function public.payout_eligibility(p_order_id uuid)
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_order    public.payment_orders%rowtype;
  v_session  public.sessions%rowtype;
  v_set      public.payout_eligibility_settings%rowtype;
  v_total    int;
  v_done     int;
  v_seats    int;
  v_ack      int;
  v_ack_bps  int := 0;
  v_paid_out int;
  v_available int;
  v_eligible int;
  v_ran_minutes numeric;
  v_grace_over boolean;
  v_reasons  text[] := '{}';
begin
  select * into v_order from public.payment_orders where id = p_order_id;
  if not found then raise exception 'NOT_FOUND: no such order'; end if;

  select * into v_set from public.payout_eligibility_settings where id;
  select * into v_session from public.sessions where id = v_order.session_id;

  -- ── Hard blocks. Any one of these and nothing is due. ──────────────
  if v_session.status <> 'completed' then
    v_reasons := v_reasons || 'the class is not completed';
  end if;

  if exists (
    select 1 from public.session_disputes
     where session_id = v_order.session_id and status in ('gathering','open')
  ) then
    v_reasons := v_reasons || 'a dispute is open on this class';
  end if;

  -- `mentor_id`, not `subject_user_id` — recovery_cases (020) keys on the
  -- mentor whose chargeback created the exposure.
  if exists (
    select 1 from public.recovery_cases
     where mentor_id = v_order.mentor_id and status = 'open'
  ) then
    v_reasons := v_reasons || 'payouts are held while a recovery case is open';
  end if;

  -- ── How much of the work was delivered? ───────────────────────────
  select count(*), count(*) filter (where completed_at is not null)
    into v_total, v_done
  from public.session_deliverables where session_id = v_order.session_id;

  v_paid_out := coalesce((
    select sum(amount_paise) from public.payouts
     where order_id = v_order.id and status in ('pending','processing','paid','failed')
  ), 0);

  v_available := v_order.mentor_amount_paise - v_order.refunded_paise - v_paid_out;

  if coalesce(v_total, 0) > 0 then
    -- Milestone-based: only what was actually delivered.
    v_eligible := ((v_order.mentor_amount_paise - v_order.refunded_paise)::bigint
                   * v_done / v_total)::int - v_paid_out;
    if v_done = 0 then
      v_reasons := v_reasons || 'no milestone has been delivered yet';
    end if;
  else
    -- Single class: it must have run substantially its full length.
    -- completed_at is when it ended; scheduled_at when it began.
    v_ran_minutes := extract(epoch from (
      coalesce(v_session.completed_at, v_session.scheduled_at) - v_session.scheduled_at
    )) / 60.0;

    if v_session.duration_minutes is not null and v_session.duration_minutes > 0
       and (v_ran_minutes * 10000 / v_session.duration_minutes) < v_set.full_duration_bps
    then
      v_reasons := v_reasons || format(
        'the class ran %s of %s scheduled minutes',
        round(v_ran_minutes), v_session.duration_minutes);
    end if;
    v_eligible := v_available;
  end if;

  if v_eligible < 0 then v_eligible := 0; end if;

  -- ── Did anybody confirm it happened? ──────────────────────────────
  select count(*) into v_seats
    from public.session_participants
   where session_id = v_order.session_id and seat_status = 'confirmed';

  -- "Acknowledged" = turned up, OR said something about it afterwards.
  -- The table is `session_ratings` (014), keyed on rater_id — there is no
  -- `reviews` table, and assuming there was would have been a runtime
  -- failure inside a money path.
  select count(*) into v_ack
    from public.session_participants p
   where p.session_id = v_order.session_id
     and p.seat_status = 'confirmed'
     and (p.attended = true
          or exists (select 1 from public.session_ratings r
                      where r.session_id = p.session_id and r.rater_id = p.user_id));

  if coalesce(v_seats, 0) > 0 then
    v_ack_bps := (v_ack * 10000) / v_seats;
  end if;

  v_grace_over := v_session.completed_at is not null
    and now() >= v_session.completed_at + make_interval(hours => v_set.grace_hours);

  -- The accelerator. Below the threshold this is a WAIT, not a refusal —
  -- and it clears itself once the grace window passes.
  if v_ack_bps < v_set.acknowledged_bps and not v_grace_over then
    v_reasons := v_reasons || format(
      '%s%% of learners have confirmed it; waiting for %s%% or the %s-hour window',
      v_ack_bps / 100, v_set.acknowledged_bps / 100, v_set.grace_hours);
  end if;

  return json_build_object(
    'order_id',          p_order_id,
    'eligible',          array_length(v_reasons, 1) is null and v_eligible > 0,
    'eligible_paise',    v_eligible,
    'available_paise',   v_available,
    'milestones_total',  coalesce(v_total, 0),
    'milestones_done',   coalesce(v_done, 0),
    'confirmed_seats',   coalesce(v_seats, 0),
    'acknowledged',      coalesce(v_ack, 0),
    'acknowledged_bps',  v_ack_bps,
    'grace_elapsed',     v_grace_over,
    'blocked_by',        coalesce(to_jsonb(v_reasons), '[]'::jsonb)
  );
end;
$$;

comment on function public.payout_eligibility(uuid) is
  'Whether a payout is due on an order, how much, and every reason it is not. '
  'The acknowledgement threshold is an accelerator: below it the payout waits '
  'grace_hours and then becomes due anyway (migration 127 Part D).';


-- ── The auto-release sweep ────────────────────────────────────────────
--
-- Flag-gated and OFF. Automatic money movement is the last thing that
-- should switch itself on by being deployed.
create or replace function public.sweep_due_payouts(p_limit int default 50)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  r record;
  v_elig json;
  v_released int := 0;
  v_total    int := 0;
  v_results json[] := '{}';
begin
  perform public.require_scope('finance');

  if not public.flag_on_for_me('enableAutomaticPayoutRelease') then
    raise exception 'FEATURE_DISABLED';
  end if;

  for r in
    select o.id
      from public.payment_orders o
      join public.sessions s on s.id = o.session_id
     where o.status = 'paid_held'
       and s.status = 'completed'
     order by s.completed_at nulls last
     limit greatest(1, least(p_limit, 500))
  loop
    v_elig := public.payout_eligibility(r.id);
    if (v_elig->>'eligible')::boolean then
      begin
        perform public.release_split_payout(r.id, 1);
        v_released := v_released + 1;
        v_total := v_total + coalesce((v_elig->>'eligible_paise')::int, 0);
      exception when others then
        -- One order's problem must not abort the sweep. It stays
        -- paid_held and the next run tries again.
        v_results := v_results || json_build_object(
          'order_id', r.id, 'error', sqlerrm);
      end;
    end if;
  end loop;

  return json_build_object(
    'released', v_released, 'total_paise', v_total, 'errors', to_json(v_results));
end;
$$;

insert into public.feature_flags
  (key, enabled, description, label, category, risk_level, lifecycle,
   is_guardrail, is_connected, rollout)
values
  ('enableAutomaticPayoutRelease', false,
   'Release a mentor''s payout automatically once the class is delivered, undisputed and acknowledged. OFF by default: money moves on its own only after somebody decides it should.',
   'Automatic payout release', 'money', 'high', 'beta', false, true, 'none')
on conflict (key) do nothing;
