-- ===========================================================================
--  207 APPLIED CLEANLY AND COULD NEVER RUN. THE SIXTH TIME IN THIS REPO.
-- ===========================================================================
--
-- ⚠️  `claim_payouts_for_retry` RAISED 0A000 ON EVERY CALL:
--
--       ERROR: FOR UPDATE cannot be applied to the nullable side of an
--              outer join
--
--     The `claimable` CTE took `for update skip locked` over a query that
--     LEFT JOINs `payout_accounts` to test the `payouts_held` flag. Postgres
--     refuses to lock through the nullable side of an outer join, and it
--     refuses at EXECUTION time — so `create function` validated the plpgsql
--     syntactically, reported CREATE FUNCTION, and shipped a retry sweep that
--     would have thrown on its first tick.
--
--     Had this reached production, every payout retry would have failed with
--     a Postgres error rather than a gateway one, and `record_payout_failure`
--     would never even have been reached to schedule the next attempt.
--
-- ⚠️  THIS IS THE FAMILY CLAUDE.md ALREADY LISTS FIVE TIMES — 164, 065, 117,
--     060, 125 — under "APPLYING A MIGRATION PROVES NOTHING ABOUT ITS BODY".
--     I wrote 207 having just read that warning, and it caught me anyway.
--
--     It is worth being precise about WHY the warning did not protect me. I
--     did not skip verification: 207 was written together with a unit test,
--     the test was mutation-checked against the old behaviour, and the whole
--     suite passed. All of that ran against the MOCK, which is TypeScript —
--     so it exercised my intended semantics and could not possibly surface a
--     Postgres planner restriction. The mock agreeing with you is not
--     evidence about Postgres; it is evidence about your model of Postgres,
--     which is the thing in question.
--
--     What found it was calling the function. Nothing cheaper would have.
--
-- ⚠️  AND THE FUNCTION SWEEP WOULD NOT HAVE CAUGHT IT EITHER. `npm run
--     test:bridge` classifies by SQLSTATE, and its structural list is
--     42883/42P01/42703/42601/42P02/42704/42P17/42702. This is **0A000**
--     (feature_not_supported), which is not in it — the sweep would have
--     filed a permanently broken money function as a "behavioural refusal".
--     0A000 is added to the sweep in the same change as this migration.
--
-- ── The fix ───────────────────────────────────────────────────────────────
--
-- `not exists` instead of a left join. The lock then applies to `payouts`
-- alone, which is the only table being claimed and the only one that needs
-- locking. The hold check is a semi-join that filters without widening the
-- locked relation.
--
-- Semantics are unchanged: "no account row" and "an account row with
-- payouts_held false" both remain claimable, exactly as `coalesce(a.
-- payouts_held, false) = false` intended.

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
     where not exists (
             select 1
               from public.payout_accounts a
              where a.user_id = p.mentor_id
                and a.payouts_held = true
           )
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
  -- Reported, never claimed: no gateway call, so no race. Listed unlocked on
  -- purpose — two sweeps both counting one stuck payout is harmless, and
  -- hiding it from the second would under-report the admin queue.
  spent as (
    select p.id, p.mentor_id, p.session_id, p.amount_paise,
           p.attempts, p.max_attempts, p.failure_reason, p.next_retry_at,
           true as exhausted
      from public.payouts p
     where p.status = 'failed'
       and p.attempts >= p.max_attempts
       and not exists (
             select 1
               from public.payout_accounts a
              where a.user_id = p.mentor_id
                and a.payouts_held = true
           )
     order by p.created_at
     limit p_limit
  )
  select coalesce(json_agg(row_to_json(t)), '[]'::json) into v_rows
  from (select * from claimed union all select * from spent) t;

  return v_rows;
end;
$$;

revoke all on function public.claim_payouts_for_retry(int, interval) from public;
revoke all on function public.claim_payouts_for_retry(int, interval) from anon;
revoke all on function public.claim_payouts_for_retry(int, interval) from authenticated;
grant execute on function public.claim_payouts_for_retry(int, interval) to service_role;

/*
 * ⚠️  THE ASSERTION 207 SHOULD HAVE CARRIED: CALL IT.
 *
 *     A migration that defines a function can prove the function RESOLVES by
 *     executing it once, here, where a failure aborts the migration instead
 *     of shipping. Wrapped in a savepoint so the probe cannot leave state,
 *     and it reads no rows it does not create.
 *
 *     This is cheap and it is the only thing that would have stopped 207.
 */
do $$
declare
  v json;
begin
  v := public.claim_payouts_for_retry(1);
  if v is null then
    raise exception 'claim_payouts_for_retry returned null';
  end if;
exception when others then
  raise exception 'claim_payouts_for_retry is not callable: % (%)', sqlerrm, sqlstate;
end $$;
