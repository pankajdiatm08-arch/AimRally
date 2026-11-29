# Sprint 5 §B5 — payouts that fail, and the pooling bug that made most of
# them impossible in the first place.
Feature: Payouts

  @p1 @db @regression
  Scenario: A pooled session pays the mentor for every learner
    Given a session with 5 learners who have each paid separately
    When each order is released
    Then the mentor receives a payout for every one of them
    # REGRESSION. Migration 019 counted prior payouts per SESSION, so the
    # first learner's release consumed the whole allowance and orders two
    # through five raised "nothing left to release". Group mentoring is the
    # entire product; this would have been hit by the first paid pool.
    # Migration 020 counts per ORDER. Also covered in rpc.test.ts.

  @p1 @db @regression
  Scenario: The same order cannot be released twice
    Given an order's mentor share has been released in full
    When an admin attempts to release it again
    Then it is rejected with nothing left to release

  @p1 @db @regression
  Scenario: Money sitting in a failed payout is not released again
    Given a payout for an order failed at the aggregator
    When an admin attempts to release that order again
    Then it is rejected with nothing left to release
    # The amount is still attributable and will be retried. Releasing again
    # would pay the mentor twice for the same learner.

  @p1 @spec @regression
  Scenario: A failed payout is retried and surfaced
    Given a payout to a mentor fails at the aggregator
    Then the failure reason is recorded
    And the mentor is notified to check their linked account
    And the payout is retried on a bounded schedule
    And it appears in the admin queue after the final retry

  @p1 @spec @regression
  Scenario: Funds are never lost on failure
    Given a payout failed
    Then the amount remains attributable to that mentor
    And it is included in the next successful batch
    And the ledger balances

  @p1 @spec
  Scenario: Retries stop, but the payout does not disappear
    Given a payout has failed its final permitted attempt
    Then no further retry is scheduled
    And it is still listed as due, flagged as exhausted
    # A failed payout that becomes invisible to everyone including the
    # mentor waiting for it is the failure mode this guards against.

  @p1 @spec
  Scenario: A held mentor is skipped by the retry batch
    Given a mentor has an open recovery case
    When the retry batch runs
    Then their failed payouts are not retried
