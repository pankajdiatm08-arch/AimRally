@this-week
# AUTOMATED on real Postgres (PGlite and QA): tests/db-support/this-week.steps.ts.
# 248 closed the seat doors of a ROSTER class by patching each body in place
# (248:102-156). 267 rebuilt create_payment_order from its last FULL definition
# and silently dropped the patch; QA's behaviour check H caught it and 268
# re-applied it (268:51-63). These scenarios call every door as an outsider, so
# a later rewrite that drops the rule again fails here, not on QA.
Feature: A roster class is closed at every seat door
  A private batch's class is for the batch's own students. Someone outside it
  who holds the class id is told the class does not exist, at every door, in
  the same words a class that really does not exist gets, so no door says
  which private classes exist.

  @p1 @security @regression @db
  Scenario: An outsider is refused at every seat door of a roster class
    Given a roster class of a private batch
    And an outsider who is not in the batch
    When the outsider tries every seat door of the roster class
    Then every seat door answers NOT_FOUND exactly as it does for a class that does not exist
    And the outsider holds no seat, order or waitlist place in the roster class

  @p1 @security @regression @db
  Scenario: A stale waitlist offer cannot seat an outsider
    Given a roster class of a private batch
    And an outsider holding a waitlist offer made before the class went private
    When the outsider claims the offered seat
    Then the claim is refused with code "NOT_FOUND"
    And the outsider holds no seat, order or waitlist place in the roster class

  @p1 @security @regression @db
  Scenario: Writing a seat or a waitlist row directly is refused for a roster class
    Given a roster class of a private batch
    And an outsider who is not in the batch
    When the outsider writes their own reserved seat and waitlist row straight into the tables
    Then both direct writes are refused by row security
    And the outsider holds no seat, order or waitlist place in the roster class

  @p2 @security @db
  Scenario: The waitlist lever is refused to an outsider whatever the class's visibility
    Given a roster class of a private batch
    And a public class with the same partner
    And an outsider who is not in the batch
    When the outsider pulls the waitlist lever on both classes
    Then both are refused with "FORBIDDEN" in the same words

  @p1 @regression @db
  Scenario: A student of the batch passes the door an outsider cannot
    Given a roster class of a private batch
    And a student who is an active member of the batch
    When the student opens a payment order for the roster class
    Then it succeeds
    And the student holds a reserved seat and an unpaid order in the roster class
