# Sprint 5 §B4 — money clawed back by a learner's BANK, not by us.
#
# The expensive case is a chargeback that arrives AFTER the mentor has been
# paid. Somebody eats that loss, and these scenarios are where it is
# decided who — in code, now, rather than at 11pm during the first incident.
Feature: Chargebacks and recovery

  @p1 @db
  Scenario: A chargeback on unreleased funds
    Given an order is paid_held and a chargeback arrives
    Then the order becomes "charged_back"
    And the learner's seat is released
    And no recovery case is opened
    And no payout is made

  @p1 @spec @regression
  Scenario: A chargeback after release creates a recovery case
    Given tranche 1 was already released to the mentor
    When a chargeback arrives for that order
    Then a recovery case is opened against the mentor
    And the platform's exposure is recorded as the chargeback amount
    And the mentor's payouts are held
    And the mentor is notified with the reason and a request for evidence

  @p1 @db @regression
  Scenario: A held mentor cannot be paid again while the case is open
    Given an open recovery case against a mentor
    When an admin attempts to release another tranche to them
    Then it is rejected with "PAYOUTS_HELD"

  @p1 @spec
  Scenario: Closing the last case releases the hold
    Given a mentor has exactly one open recovery case
    When an admin resolves it as "recovered" with a note
    Then their payouts are no longer held
    And the case's recorded exposure becomes zero
    And the resolution is audited

  @p1 @spec
  Scenario: Closing one of several cases does not release the hold
    Given a mentor has two open recovery cases
    When an admin resolves one of them
    Then their payouts remain held

  @p1 @db
  Scenario: Evidence is assembled automatically, at intake
    Given a chargeback arrives
    Then attendance records and the session state are attached to the case
    And the count of delivered materials is attached to the case
    And the declared-versus-completed milestones are attached to the case
    And an admin can submit them as representment evidence
    # Gathered while it still exists. Asked for weeks later, half of it is gone.

  @p1 @db
  Scenario: A retried notification does not open a second case
    Given a chargeback with a given aggregator id has been recorded
    When the same aggregator id arrives again
    Then no second chargeback row is created
    And no second recovery case is opened

  @p2 @spec
  Scenario: Repeated chargebacks flag a learner
    Given a learner has 2 upheld chargebacks
    Then their account is flagged for review
    And further enrolments require admin approval
    # A flag, not a ban — an admin can still let them in, deliberately.
