-- ═══════════════════════════════════════════════════════════════════════
--  213 — SEC-01: THE TWO ORDER QUOTE HELPERS NOW CHECK THE CALLER
-- ═══════════════════════════════════════════════════════════════════════
--
--  `compute_refund(uuid,text)` and `payout_eligibility(uuid)` are both
--  SECURITY DEFINER, both keep EXECUTE for `authenticated` (205 Tier 2),
--  and both read an order supplied BY ID without asking whether the caller
--  is anything to that order.
--
--  What they return is not trivia. `compute_refund` gives the remaining
--  refundable amount; `payout_eligibility` gives available and eligible
--  amounts, confirmed seat counts, acknowledgement percentages and the
--  operational reasons a payout is being held — including open disputes
--  and open recovery cases against a mentor.
--
--  ⚠️  AN UNGUESSABLE UUID IS NOT AN AUTHORIZATION RULE. That was the
--      implicit defence and it is not one: order ids travel in URLs, logs,
--      support threads, screenshots and webhook payloads.
--
--  ⚠️  AND THE FIX IS NOT `revoke`. `compute_refund` has a REQUEST-SCOPED
--      caller — `src/lib/db/repositories/refundPolicies.ts:145` runs it on
--      the passed client, which is `authenticated`. Revoking would repeat
--      exactly the defect 212 had to repair, where 205 removed a grant the
--      application depended on and the failure was swallowed at the call
--      site. The guard belongs in the body, next to the data it protects.
--
--  Both bodies below are reproduced from the live `pg_get_functiondef`
--  with ONE statement added after the order is resolved. Retyping a money
--  function from memory to change one line is how a second defect arrives
--  beside the fix.
--
--  `caller_may_touch_order` (212) is the test: the payer, the learner, the
--  mentor on the order, or staff holding `finance`/`support`. It returns
--  true when `auth.uid()` is NULL, so sweeps, webhook handlers and other
--  definers are unaffected — the same load-bearing null check 209 documents.

-- ── compute_refund ─────────────────────────────────────────────────────
create or replace function public.compute_refund(p_order_id uuid, p_situation text)
returns json
language plpgsql stable security definer set search_path = public as $$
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

  -- Added in 213. Everything below describes somebody's money.
  if not public.caller_may_touch_order(p_order_id) then
    raise exception 'FORBIDDEN: not your order';
  end if;

  v_refundable := v_order.amount_paise - v_order.refunded_paise;
  if v_refundable <= 0 then
    return json_build_object('refund_paise', 0, 'reason_code', 'policy_withdrawal',
                             'basis', 'nothing left to refund');
  end if;

  select * into v_session from public.sessions where id = v_order.session_id;

  -- 1. NON-DELIVERY. 100%, always, whatever the tier.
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

  -- 1b. THE PROVIDER MOVED IT AND THE LEARNER IS LEAVING. 100%.
  -- A learner who agreed to a date did not agree to a different one, so
  -- leaving costs them nothing - the tier is not consulted, exactly as for
  -- non-delivery.
  if p_situation = 'schedule_postponed' then
    return json_build_object(
      'refund_paise', v_refundable,
      'refund_bps', 10000,
      'reason_code', 'non_delivery',
      'tier_consulted', false,
      'basis', 'the class was moved after you booked, so you are refunded in full');
  end if;

  -- 2. PARTIAL DELIVERY. Pro-rata by milestone.
  if p_situation = 'partial_delivery' then
    select count(*), count(*) filter (where completed_at is not null)
      into v_total, v_done
    from public.session_deliverables where session_id = v_order.session_id;

    if coalesce(v_total, 0) = 0 then
      -- NOTHING DECLARED IS NOT EVIDENCE OF NOTHING TAUGHT. This returned
      -- the full amount, which was the hole.
      if v_session.status = 'completed' then
        return json_build_object('refund_paise', 0, 'refund_bps', 0,
                                 'reason_code', 'partial_delivery', 'tier_consulted', false,
                                 'milestones_total', 0, 'milestones_delivered', 0,
                                 'basis', 'this class was taught in full');
      end if;

      -- Not completed and nothing declared -> genuinely undelivered.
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

  -- 2b. ALREADY DELIVERED (126). Before the frozen-policy lookup.
  if p_situation = 'learner_withdrawal' and v_session.status in ('completed','live') then
    return json_build_object(
      'refund_paise', 0, 'refund_bps', 0,
      'reason_code', 'policy_withdrawal', 'tier_consulted', false,
      'basis', case when v_session.status = 'live'
        then 'this class is under way, so there is nothing to refund'
        else 'this class has already been taught, so there is nothing to refund' end);
  end if;

  -- 3. LEARNER CHANGED THEIR MIND, BEFORE DELIVERY. Tier applies.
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

-- ── payout_eligibility ─────────────────────────────────────────────────
create or replace function public.payout_eligibility(p_order_id uuid)
returns json
language plpgsql stable security definer set search_path = public as $$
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

  -- Added in 213. `blocked_by` names open disputes and open recovery cases
  -- against a mentor, which is not a stranger's business.
  if not public.caller_may_touch_order(p_order_id) then
    raise exception 'FORBIDDEN: not your order';
  end if;

  select * into v_set from public.payout_eligibility_settings where id;
  select * into v_session from public.sessions where id = v_order.session_id;

  -- Hard blocks. Any one of these and nothing is due.
  if v_session.status <> 'completed' then
    v_reasons := v_reasons || 'the class is not completed';
  end if;

  if exists (
    select 1 from public.session_disputes
     where session_id = v_order.session_id and status in ('gathering','open')
  ) then
    v_reasons := v_reasons || 'a dispute is open on this class';
  end if;

  -- `mentor_id`, not `subject_user_id` - recovery_cases (020) keys on the
  -- mentor whose chargeback created the exposure.
  if exists (
    select 1 from public.recovery_cases
     where mentor_id = v_order.mentor_id and status = 'open'
  ) then
    v_reasons := v_reasons || 'payouts are held while a recovery case is open';
  end if;

  -- How much of the work was delivered?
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

  -- Did anybody confirm it happened?
  select count(*) into v_seats
    from public.session_participants
   where session_id = v_order.session_id and seat_status = 'confirmed';

  -- "Acknowledged" = turned up, OR said something about it afterwards.
  -- The table is `session_ratings` (014), keyed on rater_id - there is no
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

  -- The accelerator. Below the threshold this is a WAIT, not a refusal -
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

-- Grants unchanged from 205 Tier 2: signed-in yes, anonymous no.
revoke all on function public.compute_refund(uuid, text) from public;
revoke all on function public.compute_refund(uuid, text) from anon;
grant execute on function public.compute_refund(uuid, text) to authenticated;
grant execute on function public.compute_refund(uuid, text) to service_role;

revoke all on function public.payout_eligibility(uuid) from public;
revoke all on function public.payout_eligibility(uuid) from anon;
grant execute on function public.payout_eligibility(uuid) to authenticated;
grant execute on function public.payout_eligibility(uuid) to service_role;

-- ── Prove both still run, in both directions ───────────────────────────
/*
 * 207 applied cleanly and could never run, so resolution is asserted by
 * CALLING. A random uuid reaches NOT_FOUND after the whole declaration
 * block has resolved, and writes nothing - these are STABLE functions, so
 * there is nothing here that could leave a row behind the way 211's probe
 * did.
 *
 * The guard itself is exercised the only way it can be from inside a
 * migration: with no JWT, where it MUST pass, or every sweep and webhook
 * in the product would start failing.
 */
do $$
declare
  v_missing uuid := gen_random_uuid();
begin
  if public.caller_may_touch_order(v_missing) is not true then
    raise exception '213: the guard must pass with no JWT, or backend paths break';
  end if;

  begin
    perform public.compute_refund(v_missing, 'learner_withdrawal');
    raise exception '213: compute_refund should have raised NOT_FOUND';
  exception when others then
    if sqlerrm not like 'NOT_FOUND%' then
      raise exception '213: compute_refund is not callable: % (%)', sqlerrm, sqlstate;
    end if;
  end;

  begin
    perform public.payout_eligibility(v_missing);
    raise exception '213: payout_eligibility should have raised NOT_FOUND';
  exception when others then
    if sqlerrm not like 'NOT_FOUND%' then
      raise exception '213: payout_eligibility is not callable: % (%)', sqlerrm, sqlstate;
    end if;
  end;
end $$;
