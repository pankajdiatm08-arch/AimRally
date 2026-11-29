-- ═══════════════════════════════════════════════════════════════════════
--  126 — A DELIVERED CLASS CANNOT BE WITHDRAWN FROM FOR A REFUND
-- ═══════════════════════════════════════════════════════════════════════
--
--  ⚠️  THIS CLOSES A HOLE THAT REFUNDS MONEY FOR WORK THAT WAS DONE.
--
--      `compute_refund` decides a learner-initiated withdrawal by looking
--      at how long until the class starts:
--
--          v_hours := extract(epoch from (scheduled_at - now())) / 3600.0;
--
--      After the class has happened that value is NEGATIVE. Nothing tested
--      for it, so it fell through every band into the LAST one — "under
--      near_hours before" — and paid out whatever that band allows:
--
--          flexible  refund_bps_near = 5000   → 50% back, after attending
--          standard  refund_bps_near = 0      → nothing
--          strict    refund_bps_near = 0      → nothing
--
--      Worse, `enableRefundPolicies` ships OFF, and with it off the service
--      layer replaces the quote with a FULL refund (refundPolicy.ts, the
--      "fail toward the learner" branch). So as shipped today:
--
--          attend the entire class → withdraw → 100% back, forever.
--
--      No time limit, no tier, and the mentor has already been credited for
--      a class they actually taught.
--
--  WHAT CHANGES: exactly one thing. A `learner_withdrawal` against a
--  session whose status is 'completed' returns zero.
--
--  WHAT DOES NOT CHANGE, and must not:
--
--    · NON-DELIVERY IS STILL 100%, ALWAYS. mentor_cancelled,
--      pool_not_filled, mentor_no_show, not_held, platform_cancelled are
--      decided before this branch is reached. Keeping money for a class
--      that did not happen is an unfair trade practice; that floor is a
--      CHECK constraint on non_delivery_bps and stays untouched.
--
--    · PARTIAL DELIVERY IS STILL PRO-RATA. A class abandoned half way is
--      not "delivered" — its status is not 'completed' — and it refunds on
--      milestones, not on the tier.
--
--    · 'completed' IS THE KEY, NOT THE CLOCK. A class whose end time has
--      passed but which was never marked completed is a no-show or a
--      not-held, and both are non-delivery at 100%. Testing the clock here
--      instead of the status would have converted every unrun class into a
--      zero refund — the exact inverse mistake, and a far more expensive
--      one.
--
--    · A LEARNER WHO PAID AND DID NOT ATTEND still has
--      `learner_no_show`, which consults refund_bps_no_show. That is a
--      separate situation and is not touched here.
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

  -- ── 1. NON-DELIVERY. 100%, always, whatever the tier. ──────────────
  if p_situation in ('mentor_cancelled','pool_not_filled','mentor_no_show',
                     'not_held','platform_cancelled') then
    return json_build_object(
      'refund_paise', v_refundable,
      'refund_bps', 10000,
      'reason_code', 'non_delivery',
      'tier_consulted', false,
      'basis', 'the session did not happen');
  end if;

  -- ── 2. PARTIAL DELIVERY. Pro-rata by milestone, never by tier. ─────
  if p_situation = 'partial_delivery' then
    select count(*), count(*) filter (where completed_at is not null)
      into v_total, v_done
    from public.session_deliverables where session_id = v_order.session_id;

    if coalesce(v_total, 0) = 0 then
      return json_build_object('refund_paise', v_refundable, 'refund_bps', 10000,
                               'reason_code', 'partial_delivery', 'tier_consulted', false,
                               'basis', 'no milestones were declared');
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

  select * into v_session from public.sessions where id = v_order.session_id;

  -- ── 2b. ALREADY DELIVERED. Nothing to withdraw from. ───────────────
  --
  -- Placed BEFORE the frozen-policy lookup on purpose. The "no policy was
  -- agreed, so the most generous terms apply" branch below returns a full
  -- refund, and that branch is reached by every order taken while
  -- `enableRefundPolicies` was off — which is all of them today. Putting
  -- this check after it would have left the hole exactly as it was for the
  -- orders most likely to hit it.
  if p_situation = 'learner_withdrawal' and v_session.status = 'completed' then
    return json_build_object(
      'refund_paise', 0,
      'refund_bps', 0,
      'reason_code', 'policy_withdrawal',
      'tier_consulted', false,
      -- Shown verbatim to the learner. States what happened, not which
      -- switch decided it.
      'basis', 'this class has already been taught, so there is nothing to refund');
  end if;

  -- ── 3. LEARNER-INITIATED, BEFORE DELIVERY. The tier applies. ───────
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

comment on function public.compute_refund(uuid, text) is
  'Refund due for an order in a given situation. Non-delivery is always 100%. '
  'Partial delivery is pro-rata on milestones. A withdrawal against a COMPLETED '
  'session is zero — see migration 126. Only a pre-delivery learner withdrawal '
  'or a no-show consults the mentor''s tier.';
