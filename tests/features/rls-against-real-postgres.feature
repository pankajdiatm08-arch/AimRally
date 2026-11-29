@db
Feature: Row level security, evaluated by Postgres itself

  # ═══════════════════════════════════════════════════════════════════════
  #  These are the assertions the offline driver could never make.
  #
  #  The mock has no RLS, so every access-control scenario in this repository
  #  has been a written specification rather than a test. This file runs
  #  against real Postgres — PGlite, the server compiled to WebAssembly — with
  #  all 176 migrations applied, all 306 policies in force, and the session
  #  dropped to `authenticated` so policies actually apply.
  #
  #  TWO TARGETS, SAME STEPS: `npm run test:db` (PGlite, fresh harness
  #  people) and `npm run test:db:qa` (the real Supabase QA project, seeded
  #  personas, real grants, every scenario rolled back). A scenario that
  #  cannot run on QA is tagged @pglite-only with its reason above the tag.
  #  None here needs it. See tests/db-support/README.md.
  #
  #  ⚠️  EVERY SCENARIO HERE ASSERTS A REFUSAL, AND ONE ASSERTS A PERMIT.
  #      A suite of nothing but refusals passes if the connection is broken,
  #      the role is wrong, or the table is empty. The permit is the control
  #      that proves the refusals mean something.
  # ═══════════════════════════════════════════════════════════════════════

  Background:
    Given the seeded people exist

  # ── The bug migration 162 was written for ────────────────────────────
  Scenario: A cohort administrator cannot read a learner's payment order
    # `payment_orders_party_read` grants select to the learner, the class's
    # partner and admins. Cohort staff are none of those — so reading the
    # table returns nothing, and the institution refund screen would have
    # been permanently empty. This is the one that started it all.
    Given a paid order exists for the learner on the partner's class
    When "cohort_staff" reads payment_orders directly
    Then no rows come back

  Scenario: The learner themselves can read their own order
    # The control. If this failed too, the scenario above would prove only
    # that something is broken.
    Given a paid order exists for the learner on the partner's class
    When "learner" reads payment_orders directly
    Then exactly 1 row comes back

  Scenario: The class's partner can read it, because they are a party to it
    Given a paid order exists for the learner on the partner's class
    When "partner" reads payment_orders directly
    Then exactly 1 row comes back

  # ── The bug migration 167 was written for ────────────────────────────
  Scenario: A partner reading a learner's profile row gets nothing
    # `profiles_self_read` is `id = auth.uid() or is_admin()`. This is why
    # every learner name on the manage page rendered as "A learner".
    When "partner" reads the learner's profile row directly
    Then no rows come back

  Scenario: But the security-definer projection gives them the name
    # 167's answer: a projection returning ONE column, to callers with a
    # relationship that justifies it. Proves the fix, not just the bug.
    Given the learner is enrolled on the partner's class
    When "partner" calls session_display_names for that class
    Then the learner's name is among the results

  # ── Dormant verticals ────────────────────────────────────────────────
  Scenario: A dormant vertical is absent from a learner's query, not hidden
    # CLAUDE.md's rule, enforced by `verticals_enabled_read`. The RLS
    # simulation reported this offline; here Postgres decides.
    Given the vertical "gym" exists and is dormant
    When "learner" reads verticals directly
    Then "gym" is not among the results

  Scenario: Staff can see the dormant one
    Given the vertical "gym" exists and is dormant
    When "staff" reads verticals directly
    Then "gym" is among the results

  # ── The append-only ledger ───────────────────────────────────────────
  Scenario: The audit log cannot be rewritten
    # Rule 6: audit_log is append-only, enforced by trigger. A trigger the
    # mock driver has never once executed.
    Given an audit row exists
    When anybody tries to update that audit row
    Then the database refuses it

  Scenario: The audit log cannot be deleted from
    Given an audit row exists
    When anybody tries to delete that audit row
    Then the database refuses it

  # ── Money is integer paise ───────────────────────────────────────────
  Scenario: A negative refund is refused by a CHECK constraint
    # Rule 1 and its guardrails, in the database rather than in a route.
    When a refund of -100 paise is attempted
    Then the database refuses it

  # ── Campaign state, migration 168 ────────────────────────────────────
  Scenario: A cancelled campaign cannot be reopened
    # The transition trigger 168 added. Before it, a late invite acceptance
    # could write `open_to_mentors` over `cancelled` and a mentor could then
    # claim a campaign learners had been told was over.
    Given a cancelled campaign exists
    When its status is set to "open_to_mentors"
    Then the database refuses it

  Scenario: A gathering campaign can legitimately open to mentors
    # The control for the trigger: it must permit the legal move.
    Given a gathering campaign exists
    When its status is set to "open_to_mentors"
    Then the change is accepted
