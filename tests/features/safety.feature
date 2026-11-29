@sprint4
# @spec: needs real Postgres. The block is enforced by a trigger on
# enrolment, and "cannot enrol by direct URL" is precisely the assertion a
# mock cannot make.
Feature: Safety controls
  We put strangers into live video calls with each other. That is the
  highest-consequence thing this product does.

  @p1 @smoke @regression @db
  Scenario: Report a participant
    Given I attended a session
    When I report a participant with a category and detail
    Then an admin case is created with session, timestamp and reporter
    And the reported party is not told who reported them

  @p1 @security @regression @db
  Scenario: Reports cannot be self-filed or forged
    When I report myself
    Then the request is rejected with "INVALID_REPORT"
    When I report someone from a session I never joined
    Then the request is rejected with "NOT_A_PARTICIPANT"

  @p1 @security @regression @db
  Scenario: Blocking prevents enrolment even by direct URL
    Given I block a mentor
    When I attempt to enrol in their session by posting directly to the API
    Then the database refuses the write
    # A block that only hides cards in the UI is not a block.

  @p1 @security @regression @db
  Scenario: Blocking is bidirectional in effect
    Given a learner blocked a mentor
    Then the mentor cannot invite that learner to a pool
    And neither can enrol in the other's session

  @p1 @security @regression @db
  Scenario: Three upheld reports suspend a mentor
    Given a mentor has 2 upheld reports within 90 days
    When an admin upholds a third
    Then their mentor membership status becomes "suspended"
    And the suspension happens in the same transaction as the decision

  @p1 @db
  Scenario: Dismissing a report does not count toward suspension
    Given a mentor has 2 upheld and 5 dismissed reports
    Then they are not suspended

  @p2 @db
  Scenario: Admin resolves a report either way
    Given a safety report is open
    When an admin upholds or dismisses it with a reason
    Then the outcome and reason are recorded immutably
    And a second resolution attempt is rejected with "ALREADY_REVIEWED"
