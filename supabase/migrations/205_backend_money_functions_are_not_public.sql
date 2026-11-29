-- ===========================================================================
--  AN UNAUTHENTICATED CALLER COULD INVOKE THE MONEY FUNCTIONS DIRECTLY
-- ===========================================================================
--
-- ⚠️  PROVEN ON THE CONNECTED SUPABASE PROJECT, NOT INFERRED FROM SOURCE.
--
--     Called as role `anon`, inside a rolled-back transaction:
--
--       select public.record_payout_failure('<uuid>', 'probe');
--         -> ERROR: NOT_FOUND: no such payout   (plpgsql line 9)
--
--       select public.record_chargeback('cb','order',100,'probe');
--         -> ERROR: NOT_FOUND: no order for that gateway id  (line 14)
--
--       select public.payouts_due_for_retry();
--         -> []   (no error at all)
--
--     Those are not refusals of the CALLER. The bodies executed, performed
--     their lookup, and failed only because the probe ids do not exist. With
--     a real payout id or gateway order id an unauthenticated caller could
--     mark a payout failed, manufacture a chargeback, or read the retry
--     queue. `payouts_due_for_retry` did not even error.
--
-- ⚠️  WHY NOTHING CAUGHT IT. Every test in this repository reaches the
--     database through `store()`, which goes via the API — where the route
--     guard does its job. This class of defect only appears when the
--     database is called DIRECTLY, which needs a real Postgres endpoint.
--     PGlite could not surface it, and neither could 1,521 unit tests or 65
--     browser journeys. Supabase grants EXECUTE on functions to `anon` and
--     `authenticated` by default, so "the route is protected" was never the
--     whole boundary.
--
-- ⚠️  SCOPE, DELIBERATELY NARROW. Measured on the live project: 464
--     security-definer functions are anon-executable and 150 of those carry
--     no `auth.uid()` / `require_scope` / `is_admin` check. Revoking all 150
--     from `anon` would also break legitimately public paths — a shared
--     assessment result preview, a public partner profile — so this
--     migration closes the MONEY AND ADMIN surface, which is where the
--     damage is irreversible, and leaves the rest for triage with a named
--     follow-up rather than a blanket sweep nobody can reason about.
--
-- ⚠️  TWO TIERS, BECAUSE `authenticated` IS NOT THE SAME RISK AS `anon`.
--
--     · BACKEND-ONLY: invoked by the service role from a webhook, a sweep or
--       an admin route. No signed-in learner or partner has any business
--       calling these. Revoked from PUBLIC, anon AND authenticated.
--
--     · QUOTE HELPERS: a learner legitimately asks "what would I get back?"
--       before withdrawing. Revoked from PUBLIC and anon only. They still
--       lack an in-body authorization check, which is recorded below as
--       outstanding work — narrowing the blast radius today is not the same
--       as fixing the guard.
--
-- ⚠️  `revoke ... from public` IS THE LOAD-BEARING LINE. Postgres grants
--     EXECUTE to PUBLIC on every new function, so revoking only the named
--     roles leaves the implicit grant behind and changes nothing.

-- ── Tier 1: backend-only. Service role only. ───────────────────────────
do $$
declare
  fn text;
  backend_only text[] := array[
    -- money state transitions driven by the gateway or a sweep
    'record_chargeback',
    'record_payout_failure',
    'record_payout_gateway_success',
    'payouts_due_for_retry',
    'auto_refund_session',
    'auto_release_undisputed_tranches',
    'plan_tranche_release',
    'settle_replacement',
    'issue_invoice',
    'run_reconciliation',
    'compute_payout_tds',
    'freeze_order_refund_policy',
    'sweep_session_reconfirmations',
    'claim_integration_events',
    -- staff reads: these project other people's records
    'admin_list_learner_credentials',
    'admin_list_learner_profile_links',
    'admin_list_payout_onboarding',
    'admin_media_budget_snapshot'
  ];
begin
  foreach fn in array backend_only loop
    -- A name may be overloaded; revoke on every signature it has.
    for fn in
      select format('%I(%s)', p.proname, pg_get_function_identity_arguments(p.oid))
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = fn
    loop
      execute format('revoke all on function public.%s from public', fn);
      execute format('revoke all on function public.%s from anon', fn);
      execute format('revoke all on function public.%s from authenticated', fn);
      execute format('grant execute on function public.%s to service_role', fn);
    end loop;
  end loop;
end $$;

-- ── Tier 2: quote helpers. Signed-in callers keep them; anon does not. ──
do $$
declare
  fn text;
  signed_in_only text[] := array[
    'compute_refund',
    'refund_breakdown',
    'current_refund_policy',
    'current_tax_rate',
    'payout_eligibility',
    'cohort_refundable_orders',
    'refuse_order_for_finished_session',
    'enforce_admin_is_internal'
  ];
begin
  foreach fn in array signed_in_only loop
    for fn in
      select format('%I(%s)', p.proname, pg_get_function_identity_arguments(p.oid))
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = fn
    loop
      execute format('revoke all on function public.%s from public', fn);
      execute format('revoke all on function public.%s from anon', fn);
      execute format('grant execute on function public.%s to authenticated', fn);
      execute format('grant execute on function public.%s to service_role', fn);
    end loop;
  end loop;
end $$;

-- ⚠️  STILL OPEN AFTER THIS MIGRATION, AND WRITTEN DOWN SO IT IS NOT
--     MISTAKEN FOR FINISHED:
--
--       · The Tier 2 helpers have no in-body authorization. A signed-in
--         learner can still ask them about an order that is not theirs.
--         The fix is an `auth.uid()` check in each body, not another grant.
--       · ~124 further unguarded definers remain anon-executable outside
--         the money/admin surface. Each needs triage: some are genuinely
--         public (share-link previews), most are internal helpers that only
--         other definers should reach.
--       · Trigger bodies appear in these lists because they are ordinary
--         functions; revoking EXECUTE does not affect trigger firing, which
--         runs as the table owner.
