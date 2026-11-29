-- ═══════════════════════════════════════════════════════════════════════
--  038 — THE RELEASE CONSOLE
--
--  ⚠️  RELEASING A MENTOR'S MONEY HAD NO SCREEN AND NO WAY TO FIND THE WORK.
--
--      `release_payout` has existed since 019 and `POST /api/payments/payouts`
--      since Sprint 5, both correct and both requiring an ORDER ID as input.
--      Nothing in the product listed held orders, so the only way to pay a
--      mentor was to already know the id of an order — which means reading it
--      out of the database by hand.
--
--      `/admin/queue` did not cover it either, deliberately: that queue is
--      exceptions (disputes, chargebacks, discrepancies, recoveries).
--      Releasing a delivered milestone is ROUTINE, and routine work
--      disappearing from an operations console is how mentors end up waiting
--      on money nobody is tracking.
--
--  This is a read-only projection. It computes nothing about entitlement and
--  writes nothing — every check that decides whether money may move stays in
--  `release_payout`, which re-derives all of it. A list that decided
--  releasability itself would be a second implementation of the rules, and
--  the one that drifted would be this one.
-- ═══════════════════════════════════════════════════════════════════════

create or replace function public.admin_releasable_orders(p_limit int default 200)
returns table (
  order_id uuid,
  session_id uuid,
  session_title text,
  session_status text,
  completed_at timestamptz,
  mentor_id uuid,
  mentor_name text,
  learner_name text,
  amount_paise int,
  mentor_amount_paise int,
  refunded_paise int,
  paid_out_paise bigint,
  milestone_count int,
  delivered_count int,
  released_tranches int[],
  disputed_tranches int[],
  pending_co_mentors int,
  kyc_ready boolean,
  payouts_held boolean
)
language plpgsql stable security definer set search_path = public as $$
begin
  -- Finance, not merely admin. Deciding who gets paid is a financial act,
  -- and 023 exists so somebody hired to clear the verification queue cannot
  -- also move money.
  perform public.require_scope('finance');

  return query
  select
    o.id,
    s.id,
    s.title,
    s.status,
    s.completed_at,
    s.mentor_id,
    mp.full_name,
    lp.full_name,
    o.amount_paise,
    o.mentor_amount_paise,
    o.refunded_paise,
    -- `failed` is INCLUDED: the amount is still attributable to the mentor
    -- and will be retried, so treating it as unspent would double-pay.
    coalesce((
      select sum(p.amount_paise) from public.payouts p
       where p.order_id = o.id
         and p.status in ('pending', 'processing', 'paid', 'failed')
    ), 0),
    (select count(*)::int from public.session_deliverables d where d.session_id = s.id),
    (select count(*)::int from public.session_deliverables d
      where d.session_id = s.id and d.completed_at is not null),
    coalesce((
      select array_agg(distinct p.tranche order by p.tranche)
        from public.payouts p where p.order_id = o.id
    ), '{}'::int[]),
    coalesce((
      select array_agg(distinct d.tranche order by d.tranche)
        from public.session_disputes d
       where d.session_id = s.id and d.status in ('gathering', 'open')
    ), '{}'::int[]),
    -- ⚠️  036. A session with an unanswered co-mentor invitation cannot be
    --     released at all, and the console has to say why rather than
    --     offering a button that fails.
    (select count(*)::int from public.session_co_mentors cm
      where cm.session_id = s.id
        and cm.accepted_at is null and cm.declined_at is null),
    exists (
      select 1 from public.payout_accounts a
       where a.user_id = s.mentor_id and a.kyc_status = 'verified'
    ),
    coalesce((
      select a.payouts_held from public.payout_accounts a where a.user_id = s.mentor_id
    ), false)
  from public.payment_orders o
  join public.sessions s on s.id = o.session_id
  left join public.profiles mp on mp.id = s.mentor_id
  left join public.profiles lp on lp.id = o.learner_id
  where o.status = 'paid_held'
  -- Oldest first. The oldest held order is the mentor who has waited
  -- longest, and any other ordering buries them under this morning's.
  order by s.completed_at nulls last, o.created_at
  limit greatest(1, least(coalesce(p_limit, 200), 500));
end;
$$;
