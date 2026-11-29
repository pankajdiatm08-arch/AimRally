@sprint3
# @db scenarios: AUTOMATED on real Postgres, tests/db-support/sessions.steps.ts.
# @spec scenarios: not yet automated (time-boxed 12 Oct 2026). Needs real Postgres. The rules that matter here are triggers and
# RLS — the earned-rating check, the derived-statistics rollup, and the
# policy that lets only the mentor mark attendance. The mock mirrors them so
# development works, but a mirror is not a proof.
Feature: Session delivery, attendance and reputation
  Until this story a campaign ended at "mentor accepted" and stopped. There
  was nothing to attend, nothing to complete and nothing to rate — which is
  why attendance, reviews, certificates and payouts were all unstartable.

  A FREE session runs the entire lifecycle with no payment layer at all.
  That is what makes a pilot possible before any gateway exists.

  @p1 @smoke @regression @spec
  Scenario: A verified mentor publishes a free session
    Given I am a verified mentor
    And the flag "enableFreeSessions" is on
    When I publish a session priced at 0
    Then it is created and marked free
    And learners see a "free" badge, not a struck-through price

  @p1 @security @regression @spec
  Scenario: Free still requires verification
    Given my verification is pending
    When I attempt to publish a session priced at 0
    Then it is rejected
    And the reason states that verification applies regardless of price

  @p1 @regression @spec
  Scenario: No payment path exists for a free session
    Given a free session with one enrolled learner
    Then the learner's seat is "confirmed" immediately
    And no payment order exists
    And no escrow or payout applies
    And the confirmation message contains no payment prompt

  @p1 @regression @spec
  Scenario: A free pool confirms on headcount, not on pooled money
    Given a free campaign with a floor of 3 and 3 committed learners
    Then the campaign is viable
    When the mentor confirms it
    Then a session is created with all 3 learners enrolled
    # A pot of zero can never cross a positive money threshold, which is why
    # the money marker was the wrong gate for a free pool.

  @p1 @regression @db
  Scenario: Enrolling twice does not take two seats
    Given a session with 5 seats
    When I enrol twice
    Then I hold exactly one seat
    And the seat count increased by 1

  @p1 @db
  Scenario: A full session refuses another learner
    Given a session at capacity
    When another learner tries to enrol
    Then it is rejected with code "SESSION_FULL"

  @p1 @regression @db
  Scenario: A session cannot be completed before it starts
    Given a session scheduled for tomorrow
    When the mentor marks it complete
    Then it is rejected with code "SESSION_NOT_STARTED"

  @p1 @security @regression @db
  Scenario: Only the mentor records attendance
    Given I am an enrolled learner
    When I attempt to mark myself present
    Then the database refuses the write
    # Attendance gates the right to review, so a learner who could set it
    # could manufacture a rating.

  @p1 @security @regression @db
  Scenario: Only a verified attendee can review
    Given a completed session I did not attend
    When I attempt to review it
    Then it is rejected with code "ATTENDANCE_REQUIRED"

  @p1 @security @regression @db
  Scenario: A mentor cannot review their own session
    Given a completed session I taught
    When I attempt to review it
    Then it is rejected
    And no rating row is created

  @p1 @regression @db
  Scenario: A review cannot precede completion
    Given a scheduled session I am enrolled in
    When I attempt to review it
    Then it is rejected with code "SESSION_NOT_COMPLETED"

  @p1 @smoke @regression @spec
  Scenario: A free session builds real reputation
    Given I delivered a free session to 6 attendees
    Then my sessions completed increases by 1
    And my learners taught increases by 6
    When an attendee rates it 5
    Then my rating count increases by 1
    And the statistics are recomputed from the underlying rows, not incremented

  @p1 @regression @spec
  Scenario: The rating average stays hidden until the sample is meaningful
    Given I have 1 rating
    Then my public profile shows the count but no average
    And it shows a "new mentor" label
    When I have 5 ratings
    Then the average appears

  @p2 @spec
  Scenario: A mentor may run at most 3 free sessions at once
    Given I have 3 scheduled free sessions
    When I publish a fourth
    Then it is rejected with code "FREE_SESSION_LIMIT_REACHED"

  @p2 @spec
  Scenario: Attendees are asked to review once the session completes
    Given a completed session with 4 attendees and 2 absentees
    Then exactly one review request is logged for each of the 4 attendees
    And no review request is logged for the absentees
