-- ═══════════════════════════════════════════════════════════════════════
--  195 — EIGHT CONTROLS THAT SHOULD BE ON BY DEFAULT
-- ═══════════════════════════════════════════════════════════════════════
--
--  Reviewed with the owner and an external reviewer. Four are RESTRICTIVE
--  controls where OFF is the risky state, three are the demand-led mechanic
--  the product is built on, and one is a detective control that is useful
--  before any gateway exists.
--
--  ⚠️  `rollout = 'all'` IS THE SWITCH. `enabled` is DERIVED by
--      `sync_flag_rollout` (125) on insert AND update, so writing it here
--      would be discarded. Writing `enabled = true, rollout = 'none'`
--      produces a DISABLED flag and a lie in the console.
--
--  ⚠️  AND THE AUDIENCES ARE SET EXPLICITLY, BECAUSE NULL INHERITS AND
--      FALSE DOES NOT. Five of these eight carry an explicit `false` on at
--      least one audience today. Flipping the master alone would have
--      turned them "on" for nobody — the mistake 037 left in
--      `enableCohorts` and that this file exists partly to avoid repeating.

-- ── 1. Restrictive controls: OFF is the dangerous state ──────────────────

/*
 * Signs out an abandoned session, enforced server-side by a signed activity
 * cookie rather than by the browser. India-first means shared college
 * machines and cyber-cafés are the ordinary case, not an edge one.
 *
 * `anonymous_enabled` stays FALSE and that is correct, not an oversight:
 * there is no session to time out.
 */
update public.feature_flags
   set rollout = 'all', learner_enabled = true, mentor_enabled = true,
       anonymous_enabled = false
 where key = 'enableIdleSessionTimeout';

/*
 * Asks a partner to reconfirm a paid class 24h and 2h before it starts and
 * flags silence to operations. OFF means the first people to discover a
 * no-show are the learners who paid — the most damaging trust event this
 * product has.
 *
 * Learners are in the audience because the contingency messaging is shown
 * to them; the flag's own description is explicit that they are never told
 * a class is merely "unconfirmed".
 */
update public.feature_flags
   set rollout = 'all', learner_enabled = true, mentor_enabled = true,
       anonymous_enabled = false
 where key = 'enableMentorReconfirmation';

/*
 * Refuses a second simultaneous device for one learner in one live class.
 * OFF means a single paid seat streams to a room.
 *
 * `mentor_enabled` is true even though mentors are EXEMPT in the code —
 * the exemption is the behaviour, and switching the feature off for them
 * would not grant an exemption, it would just make the flag mean something
 * different for each role. A device unseen for 90 seconds is taken over
 * rather than locking anybody out.
 */
update public.feature_flags
   set rollout = 'all', learner_enabled = true, mentor_enabled = true,
       anonymous_enabled = false
 where key = 'enableSingleDeviceLiveJoin';

/*
 * ⚠️  `anonymous_enabled = true`, AND THIS IS THE WHOLE POINT.
 *
 *     Somebody who has lost access to their email is SIGNED OUT. They are
 *     the anonymous audience by definition. Setting this on for learners
 *     and mentors only would switch on a recovery route reachable solely
 *     by people who do not need it — on for everyone except the one
 *     audience it exists for.
 *
 *     Worth stating because the other seven read the opposite way, and a
 *     later edit "tidying" this to false would silently unship it.
 */
update public.feature_flags
   set rollout = 'all', learner_enabled = true, mentor_enabled = true,
       anonymous_enabled = true
 where key = 'enableAccountRecovery';

-- ── 2. The demand-led mechanic ───────────────────────────────────────────

/*
 * "Notify me if someone else searches this too, then one click to open a
 * real pool." This IS demand aggregation — the inversion the product is
 * built around. With it off, the zero-result search screen is a dead end,
 * and its "Keep looking for me" button promises something that cannot
 * happen.
 *
 * `mentor_enabled` was an explicit false. Set true: `raj` is a learner AND
 * a partner, and a dual-role person losing a learner feature because they
 * qualified as a partner is the identity-model mistake this codebase is
 * organised to prevent.
 */
update public.feature_flags
   set rollout = 'all', learner_enabled = true, mentor_enabled = true,
       anonymous_enabled = false
 where key = 'enableStandingPoolRequests';

/*
 * Turns an explicit current need into a finite, EXPLAINABLE match set with
 * a pool fallback. Same dual-role reasoning for `mentor_enabled`.
 */
update public.feature_flags
   set rollout = 'all', learner_enabled = true, mentor_enabled = true,
       anonymous_enabled = false
 where key = 'enableQuickMatch';

/*
 * Follow a partner, hear when they publish. A compounding loop with no
 * money path and nothing to staff. Anonymous stays off: following requires
 * an account to attach the follow to.
 */
update public.feature_flags
   set rollout = 'all', learner_enabled = true, mentor_enabled = true,
       anonymous_enabled = false
 where key = 'enableMentorFollows';

-- ── 3. A detective control that works before the gateway exists ──────────

/*
 * ⚠️  ON DESPITE BEING A MONEY FLAG, AND THE REASONING IS DELIBERATE.
 *
 *     It is NOT read-only — it writes reconciliation runs and resolves
 *     discrepancies — but it never mutates money state, every correction
 *     is an explicit audited admin action, and `runReconciliation` TREATS
 *     AN UNREACHABLE GATEWAY AS A FAILED RUN rather than an empty report.
 *     That last part is why it cannot produce a vacuous "all clean" run
 *     with no Razorpay configured, which was the obvious objection.
 *
 *     It reconciles against the mock aggregator today, so the whole path
 *     is exercised before a real gateway exists. Hiding a detective
 *     control until live money arrives is backwards: the time to find out
 *     that reconciliation does not work is before it is load-bearing.
 *
 *     Audiences left NULL rather than forced false. The real gate is
 *     `requireScope('finance')`, and an explicit learner=false would read
 *     OFF for a staff member whose active role happened to be learner —
 *     switching off a console for the exact person who is allowed to use
 *     it.
 */
update public.feature_flags
   set rollout = 'all'
 where key = 'enableReconciliation';

-- ── The check ────────────────────────────────────────────────────────────

/*
 * Fail the migration rather than apply half of it. A flag that silently
 * did not exist under one of these keys would leave the product claiming
 * a capability it does not have, and a typo is the likeliest way that
 * happens.
 */
do $$
declare
  v_missing text;
  v_off     text;
begin
  select string_agg(k, ', ') into v_missing
  from unnest(array[
    'enableIdleSessionTimeout','enableMentorReconfirmation',
    'enableSingleDeviceLiveJoin','enableAccountRecovery',
    'enableStandingPoolRequests','enableQuickMatch',
    'enableMentorFollows','enableReconciliation'
  ]) as k
  where not exists (select 1 from public.feature_flags f where f.key = k);

  if v_missing is not null then
    raise exception '195: no such flag(s): %', v_missing;
  end if;

  -- `enabled` is trigger-derived; if it did not follow `rollout`, the
  -- trigger is not doing what 125 says it does.
  select string_agg(key, ', ') into v_off
  from public.feature_flags
  where key in (
    'enableIdleSessionTimeout','enableMentorReconfirmation',
    'enableSingleDeviceLiveJoin','enableAccountRecovery',
    'enableStandingPoolRequests','enableQuickMatch',
    'enableMentorFollows','enableReconciliation'
  ) and (rollout <> 'all' or enabled is not true);

  if v_off is not null then
    raise exception '195: these did not end up enabled: %', v_off;
  end if;
end $$;
