# Sprint 5 §B3 — payment_orders MIRRORS the aggregator, and mirrors drift.
#
# The single most important rule here is the last scenario: the job reads
# and reports, and never writes money state. An automated correction in the
# wrong direction turns a reporting problem into a financial one, silently
# and at scale.
Feature: Daily reconciliation with the aggregator

  @p1 @smoke @spec
  Scenario: A daily job compares both ledgers
    Given orders exist in our database and at the aggregator
    When the reconciliation job runs for a date
    Then every order is compared on state and amount
    And matches are counted as reconciled
    And mismatches create a discrepancy record
    And a run with no mismatches is recorded as "clean"

  @p1 @spec
  Scenario Outline: Discrepancy classes are distinguished
    Given "<situation>"
    Then a discrepancy of kind "<kind>" is raised for admin attention

    Examples:
      | situation                                          | kind              |
      | aggregator shows captured, we show created         | missed_webhook    |
      | aggregator has an order we have never recorded     | missed_webhook    |
      | we show paid_held, aggregator has no such order    | phantom_order     |
      | amounts differ on the same order                   | amount_mismatch   |
      | aggregator shows refunded, we do not               | unrecorded_refund |

  @p1 @spec @regression
  Scenario: Reconciliation never mutates money state automatically
    Given discrepancies of every kind are found
    Then no payment order, payout, refund or invoice row is changed by the job
    And an admin must resolve each one explicitly with a reason
    And the resolution is audited

  @p1 @db
  Scenario: A resolution without an explanation is refused
    When an admin resolves a discrepancy with a two-word note
    Then it is rejected with "REASON_REQUIRED"
    # The point of forbidding automatic correction is that a human looked.
    # A note that does not say what was checked defeats that.

  @p1 @spec
  Scenario: Re-running a day regenerates the report rather than duplicating it
    Given the job has already run for a date
    When it runs again for the same date and gateway
    Then there is still exactly one run for that date
    And the discrepancies are replaced, not appended

  @p1 @spec
  Scenario: An unreachable gateway is a failed run, not an empty one
    Given the aggregator cannot be reached
    When the reconciliation job runs
    Then the run does not report every open order as a phantom_order
    And the failure is surfaced to an admin
    # "No answer" and "no orders" are different facts. Conflating them
    # raises a phantom_order for every live order we hold.

  @p2 @spec
  Scenario: Unresolved discrepancies escalate
    Given a discrepancy is older than 48 hours
    When the sweep runs
    Then it is escalated in the admin queue
    And the escalation is recorded in the audit log

  @p2 @spec
  Scenario: The queue tells an admin what to do
    Given an open discrepancy of kind "unrecorded_refund"
    Then the admin queue shows a plain-language headline and a suggested action
