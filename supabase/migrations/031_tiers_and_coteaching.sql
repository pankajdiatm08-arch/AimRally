-- ═══════════════════════════════════════════════════════════════════════
--  031 — PHASE H: VOLUME TIERS (F19) AND CO-TEACHING (F45)
--
--  ⚠️  BOTH OF THESE MOVE MONEY, AND CO-TEACHING TOUCHES THE FUNCTION THAT
--      ALREADY CARRIED THE WORST BUG IN THIS PROJECT.
--
--      `release_payout` counted a mentor's prior payouts PER SESSION rather
--      than per order, so a pooled session paid the mentor for one learner
--      out of five and refused the rest with a misleading CONFLICT.
--      Migration 020 fixed it by adding `payouts.order_id`.
--
--      Co-teaching splits each order N ways. That is the same shape again —
--      multiple orders, divided multiple ways, released more than once — so
--      every guard below is written against re-running the release, not
--      just against running it.
--
--  F19's rule is RATCHET DOWN ONLY. Crossing a tier lowers the price for
--  everyone and credits the difference back to earlier payers. Falling back
--  below the threshold does NOT raise it again: nobody is ever asked for
--  more than they committed to, and a learner who joined at ₹800 must not
--  discover they owe ₹1000 because somebody else withdrew.
-- ═══════════════════════════════════════════════════════════════════════

-- ═══════════════════════════════════════════════════════════════════════
--  PART 1 — F19: VOLUME TIERS
-- ═══════════════════════════════════════════════════════════════════════

-- 028 declared the table as schema-only. Give it the session link and the
-- absolute price a tier sets, rather than only a discount.
alter table public.volume_tiers
  add column session_id  uuid references public.sessions(id) on delete cascade,
  -- Integer paise, absolute. A published ladder ("₹1000 up to 9, ₹800 from
  -- 10") is what a learner can read and check; a basis-point discount is
  -- arithmetic they have to trust us to have done.
  add column price_paise int;

-- The old global unique on min_learners is wrong once tiers are per
-- session: two sessions may both have a rung at 10.
--
-- ⚠️  V17: a `drop index if exists volume_tiers_min_learners_key;` used to
--     precede this line. That index is CONSTRAINT-BACKED — 028 declared the
--     column with an inline `unique (min_learners)`, and Postgres refuses to
--     drop such an index directly:
--
--       ERROR: cannot drop index volume_tiers_min_learners_key because
--              constraint volume_tiers_min_learners_key ... requires it
--
--     `IF EXISTS` does NOT suppress that — it only covers "does not exist".
--     Inside the runner's `ON_ERROR_STOP` + `begin/commit` this aborted 031
--     and blocked migrations 032–106. `drop constraint` is the correct and
--     sufficient statement; the extra line was belt-and-braces that broke
--     the belt. `verify:migrations` now rejects this pattern outright.
alter table public.volume_tiers drop constraint if exists volume_tiers_min_learners_key;
create unique index idx_volume_tier_rung on public.volume_tiers(session_id, min_learners);

/**
 * The lowest price this session has ACHIEVED, and never un-achieved.
 *
 * ⚠️  RECORDED, NOT RECOMPUTED FROM HEADCOUNT. If the effective price were
 *     derived from the current count, a withdrawal would silently raise it
 *     for everyone still enrolled — which is the ratchet failing in the
 *     direction that costs a learner money they did not agree to.
 */
create table public.session_price_state (
  session_id            uuid primary key references public.sessions(id) on delete cascade,
  effective_price_paise int not null check (effective_price_paise >= 0),
  -- The headcount that unlocked it, kept for the audit trail rather than
  -- for arithmetic.
  achieved_at_learners  int not null,
  updated_at            timestamptz not null default now()
);

create table public.tier_credits (
  id          uuid primary key default gen_random_uuid(),
  session_id  uuid not null references public.sessions(id) on delete cascade,
  order_id    uuid not null references public.payment_orders(id) on delete cascade,
  learner_id  uuid not null references public.profiles(id) on delete cascade,

  amount_paise int not null check (amount_paise > 0),
  from_price_paise int not null,
  to_price_paise   int not null,

  -- The refund that returned it, once one exists.
  refund_id   uuid references public.refunds(id) on delete set null,
  created_at  timestamptz not null default now(),

  -- ⚠️  IDEMPOTENCY IS A CONSTRAINT, NOT A CHECK IN THE FUNCTION. One credit
  --     per order per price step. Re-running the tier sweep cannot pay the
  --     same learner twice, whatever the caller does.
  unique (order_id, from_price_paise, to_price_paise)
);

create index idx_tier_credits_session on public.tier_credits(session_id);

/** What the ladder says a given headcount costs. Null if no ladder exists. */
create or replace function public.tier_price_for(p_session_id uuid, p_learners int)
returns int
language sql security definer set search_path = public stable as $$
  select price_paise
    from public.volume_tiers
   where session_id = p_session_id
     and active = true
     and price_paise is not null
     and min_learners <= p_learners
   order by min_learners desc
   limit 1;
$$;

/**
 * The price a learner joining now would pay.
 *
 * The ratchet: the lower of what the ladder currently offers and what has
 * already been achieved. Never higher than the recorded state.
 */
create or replace function public.effective_price(p_session_id uuid) returns int
language plpgsql security definer set search_path = public stable as $$
declare
  v_base int;
  v_state int;
  v_count int;
  v_ladder int;
begin
  select price_paise into v_base from public.sessions where id = p_session_id;
  if v_base is null then return null; end if;

  select effective_price_paise into v_state
    from public.session_price_state where session_id = p_session_id;

  select count(*) into v_count
    from public.session_participants
   where session_id = p_session_id and seat_status <> 'released';

  v_ladder := public.tier_price_for(p_session_id, v_count);

  return least(
    coalesce(v_state, v_base),
    coalesce(v_ladder, v_base),
    v_base
  );
end;
$$;

/**
 * Apply the ladder after an enrolment, crediting everyone who paid more.
 *
 * ⚠️  THE MENTOR'S POT STILL GROWS. Nine learners at ₹1000 is ₹9,000;
 *     fifteen at ₹800 is ₹12,000. The tier lowers the per-seat price and
 *     raises the total, which is why this is worth building rather than
 *     just a discount we absorb.
 *
 * Credits are issued as real refunds against the original orders, so they
 * appear on the learner's payments page and on a credit note — not as an
 * invisible ledger entry only we can see.
 */
create or replace function public.apply_volume_tier(p_session_id uuid) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_base int;
  v_count int;
  v_ladder int;
  v_current int;
  v_credited int := 0;
  v_total_credit int := 0;
  r record;
  v_refund json;
begin
  select price_paise into v_base from public.sessions where id = p_session_id;
  if v_base is null then raise exception 'NOT_FOUND'; end if;
  if v_base = 0 then
    return json_build_object('effective_price_paise', 0, 'credited', 0);
  end if;

  select count(*) into v_count
    from public.session_participants
   where session_id = p_session_id and seat_status <> 'released';

  v_ladder := coalesce(public.tier_price_for(p_session_id, v_count), v_base);

  select effective_price_paise into v_current
    from public.session_price_state where session_id = p_session_id;
  v_current := coalesce(v_current, v_base);

  -- Ratchet: only ever downward.
  if v_ladder >= v_current then
    return json_build_object('effective_price_paise', v_current, 'credited', 0);
  end if;

  insert into public.session_price_state (session_id, effective_price_paise, achieved_at_learners)
  values (p_session_id, v_ladder, v_count)
  on conflict (session_id) do update
    set effective_price_paise = excluded.effective_price_paise,
        achieved_at_learners  = excluded.achieved_at_learners,
        updated_at            = now();

  -- Credit everyone who paid more than the new price.
  for r in
    select o.id, o.learner_id, o.amount_paise
      from public.payment_orders o
     where o.session_id = p_session_id
       and o.status in ('paid_held', 'released', 'partially_refunded')
       and o.amount_paise > v_ladder
  loop
    begin
      insert into public.tier_credits (
        session_id, order_id, learner_id, amount_paise,
        from_price_paise, to_price_paise
      ) values (
        p_session_id, r.id, r.learner_id, r.amount_paise - v_ladder,
        r.amount_paise, v_ladder
      );
    exception when unique_violation then
      -- Already credited for this exact step. The constraint is the
      -- idempotency, so swallowing it here is correct rather than lax.
      continue;
    end;

    v_refund := public.request_refund(
      r.id, r.amount_paise - v_ladder,
      format('Volume tier reached: everyone now pays %s paise', v_ladder)
    );

    update public.tier_credits
       set refund_id = nullif(v_refund->>'refund_id', '')::uuid
     where order_id = r.id
       and from_price_paise = r.amount_paise
       and to_price_paise = v_ladder;

    v_credited := v_credited + 1;
    v_total_credit := v_total_credit + (r.amount_paise - v_ladder);
  end loop;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (null, 'system', 'session.volume_tier_applied', 'session', p_session_id::text,
          json_build_object('price_paise', v_ladder, 'learners', v_count,
                            'credited_orders', v_credited,
                            'total_credit_paise', v_total_credit));

  return json_build_object(
    'effective_price_paise', v_ladder,
    'credited', v_credited,
    'total_credit_paise', v_total_credit
  );
end;
$$;

/** What to show before committing: "2 more learners unlocks ₹800 for everyone". */
create or replace function public.next_tier(p_session_id uuid)
returns table (learners_needed int, price_paise int)
language sql security definer set search_path = public stable as $$
  with current as (
    select count(*)::int as n
      from public.session_participants
     where session_id = p_session_id and seat_status <> 'released'
  )
  select t.min_learners - c.n, t.price_paise
    from public.volume_tiers t, current c
   where t.session_id = p_session_id
     and t.active = true
     and t.price_paise is not null
     and t.min_learners > c.n
     and t.price_paise < public.effective_price(p_session_id)
   order by t.min_learners
   limit 1;
$$;

alter table public.session_price_state enable row level security;
alter table public.tier_credits enable row level security;

create policy price_state_public_read on public.session_price_state for select using (true);

create policy tier_credits_own_read on public.tier_credits
for select using (learner_id = auth.uid());

-- ═══════════════════════════════════════════════════════════════════════
--  PART 2 — F45: CO-TEACHING
-- ═══════════════════════════════════════════════════════════════════════

alter table public.session_co_mentors
  add column invited_by uuid references public.profiles(id) on delete set null,
  add column declined_at timestamptz;

-- One milestone belongs to exactly one co-mentor. Shares split the money;
-- milestones are not split by effort, because "who did more" is not
-- something a payout function can know.
alter table public.session_deliverables
  add column assigned_to uuid references public.profiles(id) on delete set null;

/**
 * Shares must total exactly 10000 basis points, counting the lead.
 *
 * ⚠️  A DEFERRABLE CONSTRAINT WOULD BE WRONG HERE. Shares are added one row
 *     at a time, so a per-row CHECK cannot see the total and a plain
 *     trigger would refuse the first insert. This runs as a STATEMENT-level
 *     trigger and only enforces once the session is published — which is
 *     the moment the total actually has to be right.
 */
create or replace function public.assert_shares_total() returns trigger
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in
    select s.id, s.status,
           coalesce(sum(cm.share_bps), 0) as co_total
      from public.sessions s
      left join public.session_co_mentors cm on cm.session_id = s.id
     where s.id in (
             select session_id from public.session_co_mentors
           )
     group by s.id, s.status
  loop
    -- Only published sessions must balance. A draft being assembled is
    -- allowed to be mid-edit.
    if r.status in ('scheduled', 'confirmed', 'live') and r.co_total > 0 then
      if r.co_total >= 10000 then
        -- The lead keeps 10000 - co_total, so the co-mentors alone can
        -- never reach or exceed the whole.
        raise exception 'SHARES_MUST_TOTAL_10000';
      end if;
    end if;
  end loop;

  return null;
end;
$$;

create trigger trg_shares_total
after insert or update on public.session_co_mentors
for each statement execute function public.assert_shares_total();

/**
 * Every co-mentor must be verified in the session's domain.
 *
 * Reuses `assert_can_publish_in` from 026 rather than re-deriving the rule:
 * "verified in this track" already has one definition and this is not a
 * second one.
 */
create or replace function public.add_co_mentor(
  p_session_id uuid, p_mentor_id uuid, p_share_bps int
) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_session public.sessions%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select * into v_session from public.sessions where id = p_session_id;
  if v_session.id is null then raise exception 'NOT_FOUND'; end if;
  if v_session.mentor_id <> v_uid then raise exception 'FORBIDDEN'; end if;
  if p_mentor_id = v_uid then raise exception 'CONFLICT'; end if;

  -- Raises NOT_VERIFIED_IN_DOMAIN if they are not.
  perform public.assert_can_publish_in(p_mentor_id, v_session.vertical_key);

  insert into public.session_co_mentors (session_id, mentor_id, share_bps, invited_by)
  values (p_session_id, p_mentor_id, p_share_bps, v_uid)
  on conflict (session_id, mentor_id) do update
    set share_bps = excluded.share_bps, declined_at = null;
end;
$$;

/**
 * Release a payout, split per order AND per share.
 *
 * ⚠️  THIS IS THE FUNCTION THAT CARRIED THE PER-SESSION/PER-ORDER BUG.
 *     Every guard here is written against RE-RUNNING it:
 *
 *       · prior payouts are summed PER ORDER (the 020 fix) and per mentor
 *       · `failed` is included in that sum, so a retry cannot double-pay
 *       · the sum of all splits can never exceed the order's mentor amount,
 *         checked after rounding
 *
 *     Rounding goes to the LEAD. Integer division leaves up to N-1 paise
 *     unallocated across N mentors; giving the remainder to the lead is
 *     arbitrary but total, and "total" is the property that matters — an
 *     unallocated paise is money that exists in no account.
 */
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
   where session_id = v_order.session_id and declined_at is null;

  -- No co-mentors: this is an ordinary release, and there is exactly one
  -- implementation of that.
  if v_co_total = 0 then
    return public.release_payout(p_order_id, p_tranche);
  end if;

  v_lead_bps := 10000 - v_co_total;
  if v_lead_bps <= 0 then raise exception 'SHARES_MUST_TOTAL_10000'; end if;

  -- PER ORDER, and including `failed` — the 020 fix, restated because this
  -- is a second release path and it must not be the one that regresses.
  select coalesce(sum(amount_paise), 0) into v_paid_out
    from public.payouts
   where order_id = v_order.id
     and status in ('pending', 'processing', 'paid', 'failed');

  v_available := v_order.mentor_amount_paise - v_order.refunded_paise - v_paid_out;
  if v_available <= 0 then
    raise exception 'CONFLICT: nothing left to release on this order';
  end if;

  -- Co-mentors first, each a floor division.
  for r in
    select mentor_id, share_bps
      from public.session_co_mentors
     where session_id = v_order.session_id and declined_at is null
     order by mentor_id
  loop
    v_share := (v_available::bigint * r.share_bps / 10000)::int;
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

  -- The lead takes their share PLUS the rounding remainder, so the total
  -- allocated equals what was available exactly.
  v_share := v_available - v_allocated;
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

  -- Belt and braces. If this ever fires, the arithmetic above is wrong and
  -- the transaction must not commit.
  if v_allocated > v_available then
    raise exception 'CONFLICT: split exceeded the available amount';
  end if;

  update public.payment_orders
     set status = 'released', updated_at = now()
   where id = v_order.id;

  return json_build_object(
    'released_paise', v_allocated,
    'splits', to_json(v_results)
  );
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  PART 3 — FLAGS
-- ═══════════════════════════════════════════════════════════════════════
--
--  Both OFF. Volume tiers change what a learner is charged and co-teaching
--  changes who gets paid; neither should switch itself on by being
--  deployed.

insert into public.feature_flags (key, enabled, description) values
  ('enableVolumeTiers', false,
   'Published price ladder, ratcheting down only, with the difference credited back to earlier payers.'),
  ('enableCoTeaching', false,
   'Two or more verified mentors on one session, payout split per order by basis points.')
on conflict (key) do nothing;
