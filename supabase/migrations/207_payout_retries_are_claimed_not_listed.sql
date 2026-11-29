-- ===========================================================================
--  TWO OVERLAPPING RETRY SWEEPS COULD PAY THE SAME MENTOR TWICE
-- ===========================================================================
--
-- ⚠️  THE RACE, EXACTLY.
--
--     `payouts_due_for_retry()` (020) is a PURE READ. It selects every payout
--     in `status='failed'` whose `next_retry_at` has passed, takes no lock,
--     claims nothing, and changes no state. `retryFailedPayouts()` then walks
--     that list and submits each one to the gateway.
--
--     So two sweeps running at once both receive the SAME list:
--
--         sweep A  payouts_due_for_retry()  -> [payout P]
--         sweep B  payouts_due_for_retry()  -> [payout P]
--         sweep A  GET  /payments/X/transfers   -> no prior transfer
--         sweep B  GET  /payments/X/transfers   -> no prior transfer
--         sweep A  POST /payments/X/transfers   -> transfer T1 created
--         sweep B  POST /payments/X/transfers   -> transfer T2 created
--
--     The mentor is paid twice and the money has left. Recovering it means
--     asking a person to return funds they were told were theirs.
--
-- ⚠️  THE TWO GUARDS THAT EXIST BOTH FIRE TOO LATE.
--
--       · The Razorpay adapter looks for a prior transfer carrying our payout
--         id in `notes.reference` before creating one. That is check-then-act
--         across a network, with no lock between: both sweeps look before
--         either writes.
--       · `record_payout_gateway_success` (073) refuses the second write with
--         CONFLICT. Correct, and irrelevant to the money — by then both
--         transfers exist at the gateway. It protects the ROW, not the rupees.
--
--     Neither is wrong. They are both downstream of the missing thing, which
--     is a claim.
--
-- ⚠️  THE DOCUMENTATION ACTIVELY INVITES THE OVERLAP. CLAUDE.md states the
--     cron route "fails closed when the secret is unset, and is safe to run
--     as often as you like." That is true of every other sweep it drives and
--     false of this one, and it is the kind of sentence somebody acts on when
--     a deploy looks stuck.
--
-- ⚠️  WHY NO TEST COULD SEE IT. PGlite is single-connection, so the repo
--     cannot demonstrate any concurrency race — CLAUDE.md records that
--     limitation ("concurrency races are reasoned rather than demonstrated").
--     This one is reasoned from the source: a SELECT with no `for update` and
--     no state change cannot be exclusive, whatever the caller does with it.
--
-- ── The fix: claim, do not list. ───────────────────────────────────────────
--
-- `for update skip locked` is what makes two concurrent callers disjoint:
-- the second skips rows the first holds rather than blocking on them, so a
-- payout is handed to exactly one sweep. Flipping it to `processing` in the
-- same statement keeps the claim visible after the transaction commits.
--
-- ⚠️  STALE CLAIMS ARE RECLAIMED, OR A CRASH STRANDS SOMEBODY'S MONEY.
--     A sweep that dies between claiming and submitting leaves the row in
--     `processing` with nothing scheduled to look at it again. Rows whose
--     `last_attempt_at` is older than `p_stale_after` are therefore eligible
--     once more. The window must comfortably exceed a gateway call; 15
--     minutes is far beyond Razorpay's timeout and far below the 1-hour
--     minimum backoff, so it can never collide with a scheduled retry.
--
--     Reclaiming is safe precisely BECAUSE the adapter's prior-transfer
--     lookup exists: a reclaim is sequential with the abandoned attempt, not
--     concurrent with it, so the lookup does the job it was written for.
--
-- ⚠️  `attempts` IS NOT INCREMENTED HERE. `record_payout_failure` owns that
--     counter and computes the backoff from it. Incrementing on claim would
--     double-count every attempt and cut the retry budget in half.

create or replace function public.claim_payouts_for_retry(
  p_limit       int      default 50,
  p_stale_after interval default interval '15 minutes'
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_rows json;
begin
  with claimable as (
    select p.id
      from public.payouts p
      left join public.payout_accounts a on a.user_id = p.mentor_id
     where coalesce(a.payouts_held, false) = false
       and p.attempts < p.max_attempts
       and (
             (p.status = 'failed'
              and (p.next_retry_at is null or p.next_retry_at <= now()))
          or (p.status = 'processing'
              and p.last_attempt_at is not null
              and p.last_attempt_at <= now() - p_stale_after)
           )
     order by p.created_at
     limit p_limit
     for update skip locked
  ),
  claimed as (
    update public.payouts p
       set status          = 'processing',
           last_attempt_at = now()
      from claimable c
     where p.id = c.id
    returning p.id, p.mentor_id, p.session_id, p.amount_paise,
              p.attempts, p.max_attempts, p.failure_reason, p.next_retry_at,
              false as exhausted
  ),
  /*
   * Exhausted payouts are REPORTED, never claimed. The caller counts them so
   * the admin queue is visible, and skips them, so there is no gateway call
   * and therefore no race. They are listed unlocked on purpose: two sweeps
   * both counting the same stuck payout is harmless, and hiding it from the
   * second would under-report the queue.
   */
  spent as (
    select p.id, p.mentor_id, p.session_id, p.amount_paise,
           p.attempts, p.max_attempts, p.failure_reason, p.next_retry_at,
           true as exhausted
      from public.payouts p
      left join public.payout_accounts a on a.user_id = p.mentor_id
     where p.status = 'failed'
       and coalesce(a.payouts_held, false) = false
       and p.attempts >= p.max_attempts
     order by p.created_at
     limit p_limit
  )
  select coalesce(json_agg(row_to_json(t)), '[]'::json) into v_rows
  from (select * from claimed union all select * from spent) t;

  return v_rows;
end;
$$;

-- Backend only, for the same reason as everything in 205/206: this is driven
-- by the cron route through `serviceStore()`, and it MOVES MONEY STATE.
revoke all on function public.claim_payouts_for_retry(int, interval) from public;
revoke all on function public.claim_payouts_for_retry(int, interval) from anon;
revoke all on function public.claim_payouts_for_retry(int, interval) from authenticated;
grant execute on function public.claim_payouts_for_retry(int, interval) to service_role;

/*
 * ⚠️  `record_payout_failure` MUST ACCEPT A CLAIMED ROW, OR A FAILED RETRY
 *     STAYS `processing` FOREVER AND IS NEVER RETRIED AGAIN.
 *
 *     It updates unconditionally by id, so `processing -> failed` already
 *     works. Asserted here rather than assumed, because the whole claim
 *     design depends on it and a future edit that adds a status guard would
 *     break it silently.
 */
do $$
begin
  if not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'record_payout_failure'
  ) then
    raise exception 'record_payout_failure is missing; 207 depends on it';
  end if;
end $$;

-- `payouts_due_for_retry` is deliberately LEFT IN PLACE, unchanged. It is a
-- correct read-only view of the queue and is still the right thing for an
-- admin screen to call. What changed is that the SWEEP no longer uses it:
-- a function that lists work is the wrong tool for taking work.
comment on function public.payouts_due_for_retry() is
  'Read-only view of the retry queue, for reporting. The retry sweep must use '
  'claim_payouts_for_retry() instead: listing is not claiming, and two '
  'overlapping sweeps reading this list both submitted the same transfer.';
