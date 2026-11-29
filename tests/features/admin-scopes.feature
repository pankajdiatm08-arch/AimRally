# Sprint 6 Gap 2 — admin_profiles.scopes existed since migration 002 and
# nothing read it. Every admin could do everything.
#
# The scope checks themselves are proven against the mock in
# src/lib/db/mock/rpc.test.ts. What needs real Postgres is that the checks
# hold INSIDE the security-definer RPCs — so they survive a route handler
# somebody forgets to guard.
Feature: Admin scopes

  Background:
    Given an admin "Vikas" holds only the verification scope
    And an admin "Meera" holds all four scopes

  @p1 @security @smoke @db @regression
  Scenario: A verification admin cannot release money
    Given Vikas is signed in
    When he attempts to release a payout
    Then it is rejected with "SCOPE_REQUIRED"
    And the message names the finance scope
    # This is the whole reason the gap mattered: somebody hired to clear
    # the verification queue could also move money.

  @p1 @security @db
  Scenario Outline: Every finance action needs the finance scope
    Given Vikas is signed in
    When he attempts to "<action>"
    Then it is rejected with "SCOPE_REQUIRED"

    Examples:
      | action                     |
      | release a payout           |
      | resolve a dispute          |
      | close a recovery case      |
      | submit chargeback evidence |
      | resolve a discrepancy      |
      | read a mentor dispute rate |

  @p1 @security @db
  Scenario: The check holds at the DATABASE, not only in the route
    Given Vikas is signed in
    When the release_payout RPC is called directly, bypassing the route
    Then it still raises "SCOPE_REQUIRED"

  @p1 @db
  Scenario: A full admin is unaffected
    Given Meera is signed in
    When she releases a payout
    Then it succeeds
    # The migration moves every existing admin to the full set. Nobody
    # loses access on the day it ships.

  @p1 @security @db
  Scenario: A non-admin gets FORBIDDEN, not SCOPE_REQUIRED
    Given a learner is signed in
    When they call a finance RPC
    Then it is rejected with "FORBIDDEN"
    # Distinct on purpose. "You are not an admin" is a dead end;
    # "you are, but not for this" has an obvious next step.

  @p1 @security @db @regression
  Scenario: An admin cannot change their own scopes
    Given Meera is signed in
    When she attempts to change her own scopes
    Then it is rejected with "CANNOT_SCOPE_SELF"
    # An admin who drops their own platform scope cannot grant it back.
    # If they are the only platform admin, the deployment is bricked.

  @p1 @security @db
  Scenario: Changing someone else's scopes needs the platform scope
    Given Vikas is signed in
    When he attempts to grant himself finance via another admin's record
    Then it is rejected with "SCOPE_REQUIRED"

  @p1 @db
  Scenario: A scope change is audited and takes effect immediately
    Given Meera is signed in
    When she grants Vikas the finance scope with a reason
    Then an audit row records actor, target, the old set and the new set
    And Vikas can release a payout on his next request

  @p2 @db
  Scenario Outline: Only known scopes can be stored
    When an admin attempts to save the scope set "<scopes>"
    Then it is rejected with "VALIDATION_FAILED"

    Examples:
      | scopes      |
      | superuser   |
      |             |

  @p2 @db
  Scenario: Separation of duties survives scoping
    Given Meera holds the finance scope
    And Meera is a party to the disputed session
    When she attempts to resolve its dispute
    Then it is rejected with "SEPARATION_OF_DUTIES"
    # Holding the scope does not exempt anyone from the conflict check.
