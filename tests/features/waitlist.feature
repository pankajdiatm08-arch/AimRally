@sprint4
# AUTOMATED on real Postgres (PGlite and QA): tests/db-support/waitlist.steps.ts.
# The concurrency guarantee is a partial unique index plus a conditional
# update — the one thing a single-threaded mock physically cannot
# demonstrate. A scenario still tagged @spec here is one the product fails;
# its comment names where.
Feature: Waitlist
  A full session currently turns a learner away with nothing offered. That
  is demand walking out of the door at the moment it was strongest.

  @p1 @smoke @regression @db
  Scenario: Full session offers the waitlist
    Given a session is at capacity
    When I try to enrol
    Then I am offered a waitlist place instead of a seat
    And I am shown my position

  # Fixed by 271. "Notified" is asserted as the platform's outbox naming the
  # first in line; notify() itself is TypeScript, covered by
  # src/lib/sessions/waitlistOffers.test.ts.
  @p1 @regression @db
  Scenario: A released seat is offered in order
    Given a session is full with 3 people waitlisted
    When a participant withdraws
    Then the first waitlisted person is notified and given 12 hours
    And nobody else can take that seat during the window

  # One connection per scenario on both targets, so the two withdrawals run
  # back to back; the index is what makes the guarantee timing-independent,
  # and the last step asserts the index itself.
  @p1 @security @regression @db
  Scenario: Two simultaneous withdrawals do not promise one seat twice
    Given a session is full with people waitlisted
    When two participants withdraw at the same instant
    Then at most one waitlist offer is active for that session
    And the partial unique index refuses a second

  @p1 @regression @db
  Scenario: An unclaimed offer passes down the list
    Given a waitlist offer expires unclaimed
    When the sweep runs
    Then the offer passes to the next person
    And the previous person returns to the end of the list

  # Fixed by 271: a trigger closes the waitlist when the class is cancelled,
  # not held, completed or flagged as a no-show.
  @p2 @regression @db
  Scenario: The waitlist closes with the session
    Given I am waitlisted
    When the session is cancelled
    Then my waitlist entry closes

  @p2 @regression @db
  Scenario: One waitlist entry per person per session
    Given I am already waitlisted for a session
    When I join the waitlist again
    Then my position is unchanged and no duplicate is created

  @p2 @db
  Scenario: A claimed seat respects capacity
    Given a seat was offered to me but the session filled again
    When I claim it
    Then the request is rejected with "SESSION_FULL"
