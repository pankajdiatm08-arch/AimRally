-- ═══════════════════════════════════════════════════════════════════════
--  161 — WITHDRAWING FROM A CLASS THAT HAS ALREADY BEGUN
-- ═══════════════════════════════════════════════════════════════════════
--  126 closed the hole where a learner could attend a whole class and then
--  withdraw for a refund. It keyed on `status = 'completed'`, which left one
--  window open: a class that is `live` — the room is open, the partner is
--  present, delivery is under way — is not yet 'completed', so a withdrawal
--  during it still fell through to the near band and paid out:
--
--      flexible  refund_bps_near = 5000  →  50% back, mid-class
--
--  This extends the rule to `('completed','live')`. Delivery has begun; a
--  learner leaving part-way through is not owed the tier.
--
--  ⚠️  STATUS, STILL NOT THE CLOCK — AND THIS IS THE WHOLE REASON 126 WAS
--      WRITTEN THE WAY IT WAS.
--
--      The intuitive version of this rule is "the scheduled time has passed,
--      so no refund", verified from the clock or a recording timestamp. That
--      is the far more expensive mistake, and 126's own comment says so: a
--      class whose start time has passed but which was never opened is a
--      NO-SHOW or a NOT-HELD, and both owe 100%. Keying on the clock would
--      convert every class a partner failed to run into a zero refund —
--      exactly inverting the protection.
--
--      `live` is only ever set by the partner opening the room, which is
--      evidence that delivery actually started rather than that it was
--      supposed to.
--
--  ⚠️  NOTHING ELSE IN THE FUNCTION MOVES. Generated from 127 by
--      scripts/build-161-migration.mjs, which fails if the branch is not
--      where it expects; the only edits are the status list and the sentence
--      shown to the learner ("already been taught" → "already begun").
--
--  WHAT DOES NOT CHANGE:
--
--    · Non-delivery is still 100%. mentor_cancelled, mentor_no_show,
--      not_held and pool_not_filled are decided BEFORE this branch.
--    · Partial delivery is still pro-rata on milestones, not on the tier.
--    · A learner who paid and never attended still has `learner_no_show`,
--      which consults refund_bps_no_show and is untouched.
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
  if p_situation = 'learner_withdrawal' and v_session.status in ('completed','live') then
    return json_build_object(
      'refund_paise', 0, 'refund_bps', 0,
      'reason_code', 'policy_withdrawal', 'tier_consulted', false,
      'basis', case when v_session.status = 'live'
        then 'this class is under way, so there is nothing to refund'
        else 'this class has already been taught, so there is nothing to refund' end);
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
