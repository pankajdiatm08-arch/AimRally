-- ═══════════════════════════════════════════════════════════════════════
--  212 — 205 REVOKED TWO THINGS THE APPLICATION ACTUALLY CALLS
-- ═══════════════════════════════════════════════════════════════════════
--
--  Migration 205 moved 137 anon-executable functions off the public surface
--  and that part stands. But its Tier 1 list — "backend only, service role
--  only" — contains five functions whose callers are REQUEST-SCOPED, so
--  205 did not harden them. It broke them.
--
--  ⚠️  A `revoke` IS A BEHAVIOUR CHANGE, AND I TESTED IT AS A LIST.
--
--      I checked that anon could no longer reach these. I never checked
--      who still needed to. Both defects below were found by an external
--      reviewer tracing call sites across files, which is exactly the
--      check a per-function revoke list cannot do for itself.
--
--  ── PAY-01: checkout stopped recording the refund terms it sold under ──
--
--  `src/lib/payments/service.ts:93` calls `freezeForOrder` through
--  `store()` — the REQUEST client, which is `authenticated`, built from the
--  caller's cookies (`db/client.ts`). 205 line 94 revoked `authenticated`
--  from `freeze_order_refund_policy`. So every checkout's freeze raised
--  insufficient_privilege, and the call site does:
--
--      await data.refundPolicies.freezeForOrder(...).catch(e => console.error(...))
--
--  …so the payment proceeded anyway, with NO terms snapshot. `compute_refund`
--  then falls through to its most-generous pre-delivery branch. Nobody was
--  robbed — the fallback favours the learner — but the platform sold one
--  refund tier and recorded none, on single, series, multi-seat and
--  pay-for-someone-else paths alike. That is unpriced exposure and an
--  accounting mismatch, and it was silent by construction.
--
--  ── OPS-01: four admin reads became uncallable by admins ──
--
--  205 lines 79-82 made four `admin_list_*` / `admin_*_snapshot` functions
--  service-role-only. Their callers are admin pages and API routes that run
--  `requireScope(...)` and then read through `store()`. **An application
--  scope check does not confer PostgreSQL EXECUTE.** A correctly scoped
--  finance admin hit a grant error on the payout-onboarding, learner
--  credentials, profile-links and media-budget consoles.
--
--  The fix is NOT to send these down a service client. Their bodies already
--  contain the real authority — `has_scope('finance')` in 072,
--  verification scope in 070 — and a service client has no `auth.uid()`, so
--  swapping the caller would either fail those in-body checks or, worse,
--  skip them. Restoring EXECUTE to `authenticated` keeps the in-body check
--  as the single decider, which is where it belongs.

-- ── 1. A reusable "is this caller anything to this order?" test ─────────
/*
 * Follows the idiom 209 established, and the null check is the same
 * load-bearing one: a sweep or a service-role backend call has no JWT, so
 * `auth.uid()` is NULL and must pass. Making this `self only` would break
 * the backend paths exactly as 209 warned.
 *
 * Kept STABLE and SECURITY DEFINER so it can read the order row regardless
 * of the caller's own RLS view — the question being asked is precisely
 * "may this person see anything about this order".
 */
create or replace function public.caller_may_touch_order(p_order_id uuid)
returns boolean
language plpgsql stable security definer set search_path = public as $$
declare
  v_uid   uuid := auth.uid();
  v_order public.payment_orders%rowtype;
begin
  -- No JWT: a sweep, a webhook handler or another definer. Not a stranger.
  if v_uid is null then return true; end if;

  select * into v_order from public.payment_orders where id = p_order_id;
  if not found then return true; end if;   -- let the caller raise NOT_FOUND

  if v_uid = v_order.learner_id then return true; end if;
  if v_uid = v_order.mentor_id  then return true; end if;
  if to_jsonb(v_order) ? 'payer_user_id'
     and v_uid = (to_jsonb(v_order) ->> 'payer_user_id')::uuid then
    return true;
  end if;

  -- Staff who are supposed to look at other people's money.
  if public.has_scope('finance') or public.has_scope('support') then
    return true;
  end if;

  return false;
end $$;

revoke all on function public.caller_may_touch_order(uuid) from public;
revoke all on function public.caller_may_touch_order(uuid) from anon;
grant execute on function public.caller_may_touch_order(uuid) to authenticated;
grant execute on function public.caller_may_touch_order(uuid) to service_role;

-- ── 2. PAY-01: freeze is callable again, and only by the right people ───
/*
 * Body reproduced from the live `pg_get_functiondef`, not retyped, with a
 * single guard added after the order is resolved. Retyping a money function
 * to change one line is how a second defect gets in beside the fix.
 */
create or replace function public.freeze_order_refund_policy(p_order_id uuid)
returns json
language plpgsql security definer set search_path = public as $$
declare
  v_order   public.payment_orders%rowtype;
  v_session public.session_refund_policy%rowtype;
  v_tier    text;
  v_policy  public.refund_policies%rowtype;
  v_default text;
begin
  select * into v_order from public.payment_orders where id = p_order_id;
  if not found then
    raise exception 'NOT_FOUND: no such order';
  end if;

  -- Added in 212. Freezing somebody else's terms is a write on their order.
  if not public.caller_may_touch_order(p_order_id) then
    raise exception 'FORBIDDEN: not your order';
  end if;

  -- Already frozen. Asking twice is a no-op, not an error: checkout can
  -- retry and a retry must not raise.
  if exists (select 1 from public.order_refund_policy where order_id = p_order_id) then
    return json_build_object('order_id', p_order_id, 'created', false);
  end if;

  select * into v_session from public.session_refund_policy
  where session_id = v_order.session_id;

  if found then
    v_tier := v_session.tier;
    select * into v_policy from public.refund_policies where id = v_session.policy_id;
  else
    -- The mentor never chose. Fall back to the platform default.
    select default_tier into v_default from public.refund_policy_settings where id;
    v_tier := coalesce(v_default, 'flexible');
    select * into v_policy from public.current_refund_policy(v_tier);
  end if;

  if v_policy.id is null then
    raise exception 'NOT_FOUND: no policy is in force to sell under';
  end if;

  insert into public.order_refund_policy (order_id, tier, policy_id)
  values (p_order_id, v_tier, v_policy.id);

  return json_build_object('order_id', p_order_id, 'tier', v_tier,
                           'policy_id', v_policy.id, 'created', true);
end;
$$;

revoke all on function public.freeze_order_refund_policy(uuid) from public;
revoke all on function public.freeze_order_refund_policy(uuid) from anon;
grant execute on function public.freeze_order_refund_policy(uuid) to authenticated;
grant execute on function public.freeze_order_refund_policy(uuid) to service_role;

-- ── 3. OPS-01: the four scope-protected admin reads ─────────────────────
do $$
declare
  fn text;
  scope_protected text[] := array[
    'admin_list_learner_credentials',
    'admin_list_learner_profile_links',
    'admin_list_payout_onboarding',
    'admin_media_budget_snapshot'
  ];
begin
  foreach fn in array scope_protected loop
    for fn in
      select format('%I(%s)', p.proname, pg_get_function_identity_arguments(p.oid))
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = fn
    loop
      -- anon stays revoked; 205's real win is kept.
      execute format('revoke all on function public.%s from public', fn);
      execute format('revoke all on function public.%s from anon', fn);
      execute format('grant execute on function public.%s to authenticated', fn);
      execute format('grant execute on function public.%s to service_role', fn);
    end loop;
  end loop;
end $$;

-- ── 4. Prove it, because `create function` proves nothing ───────────────
/*
 * 207 applied cleanly and could never run; 211 then ran a probe that wrote
 * to real money rows. So: resolve every identifier by CALLING each one,
 * and pick arguments that cannot write. `freeze_order_refund_policy` is
 * called with a random uuid, which reaches `NOT_FOUND` after resolving the
 * whole declaration block and inserts nothing.
 */
do $$
declare
  v_ok boolean;
begin
  v_ok := public.caller_may_touch_order(gen_random_uuid());
  if v_ok is not true then
    raise exception '212: caller_may_touch_order should pass with no JWT, got %', v_ok;
  end if;

  begin
    perform public.freeze_order_refund_policy(gen_random_uuid());
    raise exception '212: freeze on a non-existent order should have raised NOT_FOUND';
  exception when others then
    if sqlerrm not like 'NOT_FOUND%' then
      raise exception '212: freeze_order_refund_policy is not callable: % (%)', sqlerrm, sqlstate;
    end if;
  end;
end $$;

-- ── 5. Still open after this migration, written down so it is not lost ──
--
--  SEC-01. `compute_refund(uuid,text)` and `payout_eligibility(uuid)` stay
--  executable by `authenticated` (205 Tier 2) and still read an order by id
--  WITHOUT an ownership test. `caller_may_touch_order` above is the guard
--  they need; applying it means re-emitting both bodies from
--  `pg_get_functiondef`, which is a larger and more careful change than
--  this file should carry. It is a real authorization defect — holding an
--  unguessable uuid is not an authorization rule — but it is narrower than
--  the two above: it leaks refundable/eligible amounts for an order whose
--  id you already have, and it writes nothing.
--
--  `compute_refund` has a request-scoped caller (`refundPolicies.ts:145`),
--  so it must NOT simply be revoked; that would repeat exactly the mistake
--  this migration is repairing.
