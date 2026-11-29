-- ═══════════════════════════════════════════════════════════════════════
--  040 — MILESTONE RELEASE WAS "ONE PAYOUT PER ORDER, EVER"
--
--  ⚠️  NOT A UI GAP. A MONEY BUG, FOUND BY AUDIT RATHER THAN BY A USER
--      REPORTING IT — WHICH IS THE WORSE WAY TO FIND ONE.
--
--      `release_payout` and `release_split_payout` both computed
--      `v_available := mentor_amount - refunded - already_paid` and paid out
--      the WHOLE thing in one call, then unconditionally set
--      `payment_orders.status = 'released'`. `admin_releasable_orders` (038)
--      lists only `status = 'paid_held'` rows — so the moment ANY milestone
--      was released, the order status flipped and the order vanished from
--      the release console forever. A mentor with three milestones got paid
--      once, for the full amount, on whichever milestone happened to be
--      released first — and every milestone after that had no route to
--      payment at all: the button simply was not there, and calling the RPC
--      directly raised `CONFLICT: only held funds can be released`.
--
--      `rpc.test.ts`'s own existing test for this function had to manually
--      reset `payment_orders.status` back to `paid_held` mid-test to reach
--      its "second release" assertion — silent proof that a real second
--      call never gets that far in the first place.
--
--  THE FIX: each call releases ONE FAIR SHARE — `mentor_amount / total
--  tranches`, floor-divided — and the order stays `paid_held` until every
--  tranche has been paid. The LAST unreleased tranche takes whatever
--  actually remains rather than the nominal share, so floor-rounding and any
--  refund that shrank the pot land on that final payment rather than being
--  silently lost or leaving a paise stranded in no account — the same
--  "remainder to whoever is last" rule already used for co-mentor splits.
--
--  Releasing the SAME tranche twice is refused outright
--  (`TRANCHE_ALREADY_RELEASED`) rather than silently re-paying it.
-- ═══════════════════════════════════════════════════════════════════════

/**
 * Read-only. Works out what THIS release call is worth, and whether it is
 * the last one — shared by `release_payout` and `release_split_payout` so
 * there is exactly one implementation of "how much is a tranche worth",
 * which is the property the per-session/per-order bug this codebase is
 * scarred by (019/020) was missing the first time.
 *
 * Caller already holds the `payment_orders` row lock (`for update`) before
 * calling this — the lock is a statement-level property of the transaction,
 * not of the function that acquired it, so it holds across this call.
 */
create or replace function public.plan_tranche_release(
  p_order_id uuid, p_session_id uuid, p_tranche int,
  p_mentor_amount_paise int, p_refunded_paise int
) returns table (share_paise int, is_final boolean)
language plpgsql stable security definer set search_path = public as $$
declare
  v_paid_out       bigint;
  v_available      bigint;
  v_total_tranches int;
  v_released_count int;
  v_nominal_share  bigint;
begin
  if exists (
    select 1 from public.payouts
     where order_id = p_order_id and tranche = p_tranche
       and status in ('pending', 'processing', 'paid', 'failed')
  ) then
    raise exception 'TRANCHE_ALREADY_RELEASED: milestone % has already been paid', p_tranche;
  end if;

  select coalesce(sum(amount_paise), 0) into v_paid_out
    from public.payouts
   where order_id = p_order_id
     and status in ('pending', 'processing', 'paid', 'failed');

  v_available := p_mentor_amount_paise - p_refunded_paise - v_paid_out;
  if v_available <= 0 then
    raise exception 'CONFLICT: nothing left to release on this order';
  end if;

  -- One tranche per declared milestone. A session with none tagged to money
  -- is a single-tranche session — the pre-036 behaviour, preserved exactly.
  select greatest(1, count(distinct tranche)) into v_total_tranches
    from public.session_deliverables
   where session_id = p_session_id and tranche is not null;

  select count(distinct tranche) into v_released_count
    from public.payouts
   where order_id = p_order_id and tranche is not null
     and status in ('pending', 'processing', 'paid', 'failed');

  -- This release makes it v_released_count + 1 tranches paid. If that is
  -- every tranche there is, this call takes what is actually left rather
  -- than the nominal share.
  if v_released_count + 1 >= v_total_tranches then
    return query select v_available::int, true;
  end if;

  v_nominal_share := p_mentor_amount_paise::bigint / v_total_tranches;
  -- A refund since the last release can shrink what is left below the
  -- nominal share; never allocate more than actually remains.
  if v_nominal_share > v_available then v_nominal_share := v_available; end if;

  return query select v_nominal_share::int, false;
end;
$$;

create or replace function public.release_payout(
  p_order_id uuid, p_tranche int default 1
) returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_order   public.payment_orders%rowtype;
  v_session public.sessions%rowtype;
  v_held    boolean;
  v_share   int;
  v_final   boolean;
  v_id      uuid;
begin
  perform public.require_scope('finance');

  select * into v_order from public.payment_orders where id = p_order_id for update;
  if not found then raise exception 'NOT_FOUND: no such order'; end if;
  if v_order.status <> 'paid_held' then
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
      and d.status in ('gathering','open')
  ) then
    raise exception 'DISPUTE_OPEN: this tranche is disputed';
  end if;

  -- ⚠️  036's trigger sits on `payouts`, so it fires here too.
  if exists (
    select 1 from public.session_co_mentors
     where session_id = v_order.session_id
       and accepted_at is null and declined_at is null
  ) then
    raise exception 'CO_MENTOR_PENDING: a co-mentor invitation is unanswered';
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

  select share_paise, is_final into v_share, v_final from public.plan_tranche_release(
    v_order.id, v_order.session_id, p_tranche,
    v_order.mentor_amount_paise, v_order.refunded_paise
  );

  insert into public.payouts (mentor_id, session_id, order_id, amount_paise, tranche)
  values (v_order.mentor_id, v_order.session_id, v_order.id, v_share, p_tranche)
  returning id into v_id;

  -- ⚠️  THE FIX. Only the FINAL tranche flips the order — every earlier one
  --     leaves it `paid_held` so it stays in the release console for the
  --     next milestone instead of vanishing after the first payment.
  if v_final then
    update public.payment_orders
       set status = 'released', released_at = now()
     where id = p_order_id;
  end if;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values
    (auth.uid(), 'admin', 'payout.released', 'payout', v_id::text,
     json_build_object('order_id', p_order_id, 'amount_paise', v_share,
                       'tranche', p_tranche, 'final_tranche', v_final)::jsonb);

  return json_build_object('payout_id', v_id, 'amount_paise', v_share);
end;
$$;

create or replace function public.release_split_payout(
  p_order_id uuid, p_tranche int default 1
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_order   public.payment_orders%rowtype;
  v_session public.sessions%rowtype;
  v_share_total int;
  v_final   boolean;
  v_co_total  int;
  v_lead_bps  int;
  v_allocated int := 0;
  v_results json[] := '{}';
  r record;
  v_share int;
  v_id uuid;
begin
  perform public.require_scope('finance');

  select * into v_order from public.payment_orders where id = p_order_id for update;
  if not found then raise exception 'NOT_FOUND: no such order'; end if;
  if v_order.status <> 'paid_held' then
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
   where session_id = v_order.session_id and accepted_at is not null;

  -- No co-mentors: this is an ordinary release, and there is exactly one
  -- implementation of that — which now also carries the tranche fix.
  if v_co_total = 0 then
    return public.release_payout(p_order_id, p_tranche);
  end if;

  v_lead_bps := 10000 - v_co_total;
  if v_lead_bps <= 0 then raise exception 'SHARES_MUST_TOTAL_10000'; end if;

  -- ⚠️  THE FIX, applied here too. `v_share_total` is THIS TRANCHE's worth,
  --     not the whole remaining balance — the split below divides that
  --     share among co-mentors and the lead, not the full pot.
  select share_paise, is_final into v_share_total, v_final from public.plan_tranche_release(
    v_order.id, v_order.session_id, p_tranche,
    v_order.mentor_amount_paise, v_order.refunded_paise
  );

  for r in
    select mentor_id, share_bps
      from public.session_co_mentors
     where session_id = v_order.session_id and accepted_at is not null
     order by mentor_id
  loop
    v_share := (v_share_total::bigint * r.share_bps / 10000)::int;
    if v_share > 0 then
      if not exists (
        select 1 from public.payout_accounts
         where user_id = r.mentor_id and kyc_status = 'verified'
      ) then
        raise exception 'KYC_REQUIRED';
      end if;

      insert into public.payouts (mentor_id, session_id, order_id, amount_paise, tranche)
      values (r.mentor_id, v_order.session_id, v_order.id, v_share, p_tranche)
      returning id into v_id;

      v_allocated := v_allocated + v_share;
      v_results := v_results || json_build_object(
        'mentor_id', r.mentor_id, 'payout_id', v_id, 'amount_paise', v_share
      );
    end if;
  end loop;

  -- The lead takes their share PLUS the rounding remainder OF THIS TRANCHE,
  -- so the total allocated this call equals v_share_total exactly.
  v_share := v_share_total - v_allocated;
  if v_share > 0 then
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
      'mentor_id', v_order.mentor_id, 'payout_id', v_id, 'amount_paise', v_share
    );
  end if;

  if v_allocated > v_share_total then
    raise exception 'CONFLICT: split exceeded the available amount';
  end if;

  if v_final then
    update public.payment_orders
       set status = 'released', updated_at = now()
     where id = v_order.id;
  end if;

  return json_build_object(
    'released_paise', v_allocated,
    'splits', to_json(v_results)
  );
end;
$$;
