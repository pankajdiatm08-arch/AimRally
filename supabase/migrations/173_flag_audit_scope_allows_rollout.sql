-- ═══════════════════════════════════════════════════════════════════════
--  `admin_set_flag_rollout` HAS NEVER BEEN ABLE TO RUN
-- ═══════════════════════════════════════════════════════════════════════
--  125 gave every flag a rollout mode — `none` | `listed` | `all` — and the
--  function to change it at runtime:
--
--      insert into public.flag_audit (scope, target_key, ...)
--      values ('flag_rollout', p_key, ...);
--
--  But `flag_audit.scope` is constrained. 003 created it as
--  `check (scope in ('flag','vertical'))` and 034 widened it to
--
--      ('flag','vertical','flag_learner','flag_mentor','flag_anonymous','flag_user')
--
--  `'flag_rollout'` is not in that set and no later migration adds it. So
--  every call raises
--
--      new row for relation "flag_audit" violates check constraint
--      "flag_audit_scope_check"
--
--  the transaction aborts, and `PATCH /api/admin/flags` answers 500.
--
--  ⚠️  WHAT THAT COST, WHICH IS MORE THAN A BROKEN AUDIT ROW.
--
--      · An admin could never move a flag to `listed` or `all` at runtime.
--        The only rollout values in existence are the ones migrations wrote
--        at insert time, so 125's whole "turn this on for a few people"
--        capability was reachable only by writing another migration.
--      · **THE EMERGENCY STOP WAS UNREACHABLE.** `rollout = 'none'` is
--        documented in 125 as "nobody, not even the list. The emergency
--        stop." It is the one control you need when a targeted feature
--        misbehaves for the people it was granted to, and it 500s.
--
--  ⚠️  FIFTH OF THE "APPLIES CLEANLY, CANNOT RUN" FAMILY — AND A DIFFERENT
--      SPECIES FROM THE OTHER FOUR.
--
--      164 was a non-recursive CTE (42P01). 170 and 171 were `returns table`
--      output names shadowing columns (42702). All four are resolution
--      failures inside plpgsql, which is why adding 42702 to
--      `functions.test.ts` found them.
--
--      This one is a CHECK VIOLATION (23514) against a value the function
--      hard-codes. No amount of identifier checking would surface it: the
--      SQL is valid, the columns all exist, and it fails only on the data it
--      writes. Adding 23514 to the STRUCTURAL set would be wrong too — a
--      CHECK violation is usually a caller supplying bad input, which is a
--      business refusal.
--
--      What would have caught it: calling the function AS AN ADMIN. The
--      sweep runs unauthenticated, so `require_scope('platform')` refuses
--      first and the call is classified as a business refusal — the same
--      blind spot that hid 171's `/search` defect behind an `auth.uid()`
--      branch. It was found by driving the admin API over HTTP while
--      probing a feature flag.
--
--  The fix is the missing vocabulary entry. `admin_set_flag_rollout` itself
--  is correct and is not redefined here.
-- ═══════════════════════════════════════════════════════════════════════

alter table public.flag_audit drop constraint if exists flag_audit_scope_check;
alter table public.flag_audit add constraint flag_audit_scope_check
  check (scope in (
    'flag',
    'vertical',
    'flag_learner',
    'flag_mentor',
    'flag_anonymous',
    'flag_user',
    -- 125's rollout changes. Present from 125 in the code, absent from the
    -- constraint until now.
    'flag_rollout'
  ));

comment on constraint flag_audit_scope_check on public.flag_audit is
'Every scope any function actually writes. `flag_rollout` was missing from 125 until 173, which made admin_set_flag_rollout raise 23514 on every call and left the rollout emergency stop unreachable.';
