@sprint4
# AUTOMATED on real Postgres (PGlite and QA): tests/db-support/sessions.steps.ts.
# Everything load-bearing here is a trigger or a definer — the state machine,
# the reschedule cap, the schedule-immutable-when-done guard. The notices
# themselves are sent by TypeScript (notifyAll, src/lib/sessions/scheduling.ts);
# those steps assert the recipients and fields the database hands that call.
Feature: Rescheduling, cancellation and no-show
  Mentors reschedule far more often than they cancel. Unspecified, that
  becomes manual WhatsApp chaos; specified badly, it becomes a session that
  moves forever. And a mentor who never joins is the worst reputational
  event this platform can produce.

  @p1 @smoke @regression @db
  Scenario: Mentor reschedules with adequate notice
    Given I am the mentor of a session starting in 72 hours
    When I reschedule it to a new time with a reason
    Then all participants receive "session_rescheduled" with old and new times
    And each participant may accept or withdraw
    And a schedule-change record captures old, new, reason and notice hours
    And every participant's response is reset to pending

  @p1 @regression @db
  Scenario: Late reschedule is marked on the mentor's history
    Given a session starts in less than 24 hours
    When the mentor reschedules it
    Then a "late_reschedule" mark is recorded against the mentor
    And the count is visible to admins

  @p1 @security @regression @db
  Scenario Outline: Only the mentor may reschedule, and only a live session
    Given a session in state "<state>"
    When "<actor>" attempts to reschedule it
    Then the request is rejected with "<code>"

    Examples:
      | state     | actor               | code                      |
      | scheduled | an enrolled learner | FORBIDDEN                 |
      | completed | the mentor          | SESSION_ALREADY_COMPLETED |
      | cancelled | the mentor          | SESSION_CANCELLED         |

  @p1 @regression @db
  Scenario: Cannot reschedule into the past
    When the mentor sets a new start time earlier than now
    Then the request is rejected with "INVALID_SCHEDULE"

  @p2 @regression @db
  Scenario: Reschedule limit
    Given a session has already been rescheduled twice
    When the mentor reschedules a third time
    Then the request is rejected with "RESCHEDULE_LIMIT_REACHED"
    And the mentor is told to cancel instead

  @p1 @smoke @regression @db
  Scenario: Mentor cancels a confirmed session
    Given I am the mentor of a confirmed session
    When I cancel it with a reason
    Then the session status becomes "cancelled"
    And all participants receive "session_cancelled" with the reason
    And all seats are released
    And an abandonment flag is recorded against me

  @p1 @regression @db
  Scenario: Cancelling before confirmation carries no penalty
    Given a session has not yet reached its floor
    When the mentor cancels it
    Then no abandonment flag is recorded
    # Otherwise mentors leave dead sessions standing rather than tidying up.

  @p1 @regression @db
  Scenario: A completed session cannot be cancelled
    Given a session is completed
    When the mentor attempts to cancel it
    Then the request is rejected with "SESSION_ALREADY_COMPLETED"

  # Fixed by 271, with waitlist.feature:28: the release offers the seat, the
  # outbox names the waitlisted learner for notify(), and the seat is held.
  @p1 @regression @db
  Scenario: Learner withdraws from a free session
    Given I hold a confirmed seat in a free session
    When I withdraw before it starts
    Then my seat is released and offered to the waitlist
    And no refund is required because the session is free
    And no penalty applies to me

  @p2 @db
  Scenario: Admin may cancel on a mentor's behalf
    Given I am an admin and a mentor is unreachable
    When I cancel their session with a reason
    Then participants are notified
    And the audit log records me as the actor, not the mentor

  @p1 @smoke @regression @db
  Scenario: No-show is detected automatically
    Given a session start time has passed by the 15-minute grace period
    And at least one learner has joined
    And the mentor has not joined
    When the sweep runs
    Then the session is flagged "mentor_no_show"
    And an abandonment flag is recorded against the mentor

  @p1 @regression @db
  Scenario: No-show blocks completion and reputation
    Given a session is flagged "mentor_no_show"
    When the mentor attempts to mark it complete
    Then the request is rejected with "SESSION_NO_SHOW"
    And it does not count toward sessions delivered

  @p1 @regression @db
  Scenario: Nobody attended, so it is not a no-show
    Given no learner joined a session
    And the mentor did not join
    When the sweep runs
    Then the session is marked "not_held"
    And no abandonment flag is recorded

  @p2 @db
  Scenario: A mentor may contest a no-show
    Given my session was flagged "mentor_no_show"
    When I submit a contest with an explanation
    Then the flag remains until an admin resolves it

  @p1 @security @regression @db
  Scenario Outline: The state machine refuses impossible moves
    Given a session in state "<from>"
    When something attempts to move it to "<to>"
    Then the database raises "INVALID_TRANSITION"

    Examples:
      | from      | to        |
      | completed | cancelled |
      | completed | scheduled |
      | cancelled | live      |
      | not_held  | completed |
