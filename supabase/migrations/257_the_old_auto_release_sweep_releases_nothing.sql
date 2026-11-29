-- ═══════════════════════════════════════════════════════════════════════
-- 257 · THE 020 AUTO-RELEASE SWEEP IS SUPERSEDED, AND NOW SAYS SO
-- ═══════════════════════════════════════════════════════════════════════
--
-- WHAT RUNS IT. `POST /api/cron/campaign-sweep` (src/app/api/cron/
-- campaign-sweep/route.ts:89) calls `sweepDisputes()` (src/lib/disputes/
-- service.ts:137). Behind `enableDisputes` that calls
-- `auto_release_undisputed_tranches()` (020:542) on the SERVICE client.
-- Nothing anywhere calls `sweep_due_payouts` (127:716).
--
-- WHAT IT DID, PER DRIVER — the two disagreed:
--   · Postgres: released NOTHING. It calls `release_payout`, whose first
--     line is `require_scope('finance')` (040:117). The service role has no
--     `auth.uid()`, so that raised FORBIDDEN, and 020:585 swallowed it as
--     "skipped". By accident, not by design.
--   · Mock: released money. `autoReleaseUndisputedTranches` called
--     `releasePayout` AS THE FIRST ACTIVE ADMIN (rpc.ts `adminUserId`), and
--     ignored every flag but `enableDisputes`.
--
-- WHICH ONE IS INTENDED. 127 is the later and deliberate decision about
-- automatic money movement, and it says so in as many words: the sweep is
-- "Flag-gated and OFF. Automatic money movement is the last thing that
-- should switch itself on by being deployed" (127:714), needs the finance
-- scope, and releases only what `payout_eligibility` (213:183) says is due —
-- class completed, no open dispute, no recovery case, milestones actually
-- delivered or the full duration run, and acknowledged or past the grace
-- window. 020's sweep checks none of that beyond "completed" and the window,
-- and `enableAutomaticPayoutRelease` is `rollout = 'none'`.
--
-- So 020's function is superseded. It becomes an explicit no-op on BOTH
-- drivers: it releases nothing, reports `superseded: true`, and does NOT
-- raise — the cron calls it on the main path with no catch, and a raise
-- would stop the refund and payout-retry batches that follow it in the same
-- run (route.ts:127-128), which is money somebody is waiting on.
--
-- NOT DONE HERE, AND WHY. Making the cron release money automatically means
-- letting the platform satisfy a release function that today requires a
-- named finance admin. That is a decision about who may move money, not a
-- fix, and it stays with the owner. Until then, automatic release exists
-- only as `sweep_due_payouts`, run by a finance admin, behind the flag, and
-- through the 255 payout trigger like every other release. (Known defect in
-- it, also unchanged: it always releases tranche 1 — see the hand-off.)
--
-- Grants are unchanged: `create or replace` keeps 205's ACL (service role
-- only), and the proof asserts it.
-- ═══════════════════════════════════════════════════════════════════════

create or replace function public.auto_release_undisputed_tranches()
returns json
language plpgsql security definer set search_path = public
as $$
begin
  -- 257. Superseded by `sweep_due_payouts` (127). Releases nothing, by design.
  return json_build_object(
    'released',   0,
    'skipped',    0,
    'superseded', true,
    'reason',     'automatic release runs only through sweep_due_payouts (127): finance scope, enableAutomaticPayoutRelease, payout_eligibility'
  );
end;
$$;

comment on function public.auto_release_undisputed_tranches() is
  '257: superseded by sweep_due_payouts (127). Returns released = 0 and superseded = true and moves no money; kept so the cron that calls it does not fail.';

-- ── Proof ───────────────────────────────────────────────────────────────
do $$
declare
  v json;
  v_def text;
begin
  v := public.auto_release_undisputed_tranches();
  if (v ->> 'released')::int is distinct from 0 then
    raise exception '257: the superseded sweep reported a release (%)', v;
  end if;
  if (v ->> 'superseded') is distinct from 'true' then
    raise exception '257: the superseded sweep does not say so (%)', v;
  end if;

  -- The body calls no release path at all — not merely "returned 0 today".
  select pg_get_functiondef('public.auto_release_undisputed_tranches()'::regprocedure) into v_def;
  if v_def ~* 'release_payout|release_split_payout|insert\s+into\s+public\.payouts' then
    raise exception '257: the superseded sweep still reaches a release path';
  end if;

  -- 205's grant decision survives the replace.
  if has_function_privilege('anon', 'public.auto_release_undisputed_tranches()', 'execute')
     or has_function_privilege('authenticated', 'public.auto_release_undisputed_tranches()', 'execute') then
    raise exception '257: a client role can execute the sweep (205 revoked it)';
  end if;
end $$;
