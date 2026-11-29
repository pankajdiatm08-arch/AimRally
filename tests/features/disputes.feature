# Sprint 5 §B1 — F23 milestone disputes.
#
# The state-machine and arithmetic halves of these rules are already
# covered against the mock in src/lib/db/mock/rpc.test.ts. What is left
# here, and what @spec means, is the half the mock cannot prove: RLS,
# the real trigger, and the SEPARATION_OF_DUTIES check as enforced by
# Postgres rather than by a mirror of it.
Feature: Milestone disputes

  Background:
    Given a completed session with 3 milestones and 2 paid learners
    And tranche 1 has already been released

  @p1 @smoke @spec @regression
  Scenario: A dispute holds only its own tranche
    Given a majority of paid learners dispute milestone 2
    When an admin attempts to release tranche 2
    Then it is rejected with "DISPUTE_OPEN"
    And tranche 1 remains released and is not clawed back
    And milestone 3 cannot be marked complete until the dispute resolves

  @p1 @spec
  Scenario: One complaint is not a dispute
    Given one of the 3 paid learners disputes milestone 2
    Then the dispute status is "gathering"
    And tranche 2 is not held
    And the mentor is not notified

  @p1 @spec
  Scenario: The electorate is snapshotted when the dispute opens
    Given 4 learners have paid and 1 disputes milestone 2
    When a further learner's order is refunded
    Then the number of votes still required is unchanged
    # Recounting a moving roster would let one withdrawal turn a minority
    # into a majority after the fact.

  @p1 @spec @regression
  Scenario: The dispute window is bounded
    Given milestone 2 was marked complete 73 hours ago with no dispute
    When the sweep runs
    Then the tranche auto-releases
    And a dispute raised afterwards is rejected with "WINDOW_CLOSED"

  @p1 @security @spec @regression
  Scenario: Separation of duties on resolution
    Given I am an admin who is also a party to the session
    When I attempt to resolve its dispute
    Then it is rejected with "SEPARATION_OF_DUTIES"
    And the dispute remains open

  @p1 @security @spec
  Scenario: Only a learner who paid may dispute
    Given I am signed in and did not pay for this session
    When I attempt to dispute milestone 2
    Then it is rejected with "NOT_A_PAYER"

  @p1 @spec
  Scenario Outline: Resolution both ways
    Given a majority of paid learners dispute milestone 2
    When an admin who is not a party resolves the dispute "<direction>" with a reason
    Then the outcome is "<result>"
    And the decision, reason and actor are recorded in the audit log
    And every party to the session is notified

    Examples:
      | direction        | result                                          |
      | for the mentor   | tranche released, session continues             |
      | for the learners | tranche and balance refunded, session cancelled |

  @p1 @spec
  Scenario: A resolution without a reason is refused
    Given a majority of paid learners dispute milestone 2
    When an admin resolves it with an empty reason
    Then it is rejected with "REASON_REQUIRED"

  @p2 @spec
  Scenario: Dispute rate is visible to admins and to nobody else
    Given a mentor has disputes on 3 of their last 10 sessions
    Then their dispute rate appears in the admin view as 3000 basis points
    And it does not appear on their public profile
