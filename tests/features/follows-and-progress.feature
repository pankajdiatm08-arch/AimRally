# Sprint 6 Gap 6 (follow a mentor) and Gap 4 / F46 (the loop closes
# nowhere). Neither is a correctness problem; together they are the
# difference between a transaction and a product.
Feature: Following a mentor, and a learner's own history

  @p2 @db
  Scenario: Following a verified mentor
    Given the flag "enableMentorFollows" is on
    When I follow a verified mentor
    Then I am on their follower list
    And following again changes nothing

  @p2 @db @regression
  Scenario: An unverified mentor cannot be followed
    When I attempt to follow a mentor whose application is still pending
    Then it is rejected with "NOT_FOUND"
    # Following a pending applicant would promise notifications that can
    # never arrive.

  @p2 @security @db
  Scenario: A block ends the relationship in both directions
    Given I follow a mentor
    When either of us blocks the other
    Then I am excluded from their notification list
    And attempting to follow them again is rejected with "BLOCKED"

  @p2 @spec
  Scenario: Publishing tells the followers, once
    Given three learners follow a mentor
    When that mentor publishes a session
    Then each follower is notified exactly once
    And re-publishing the same session notifies nobody again

  @p2 @spec
  Scenario: This is the one notification that can be switched off
    Given I have opted out of the feed category
    When a mentor I follow publishes
    Then I am not notified
    And I still receive every transactional notice
    # Everything else carries money or a commitment already made.

  @p2 @spec
  Scenario: Follower counts are not public
    Given a mentor has two followers
    Then the count is visible to the mentor and to admins
    And it does not appear on their public profile
    # A low count reads as a verdict on someone who has just joined.

  @p3 @spec
  Scenario: History shows sessions, materials and outstanding milestones
    When I open my learning history
    Then I see completed sessions with dates, mentors and material counts
    And in-progress sessions show milestone status
    And a declared-but-undelivered milestone is shown as outstanding
    # That visibility is what makes a dispute answerable later.

  @p3 @security @db @regression
  Scenario: A learner's history is private
    When I request another learner's progress
    Then it is rejected with "FORBIDDEN"
    And an admin may read it

  @p3 @spec
  Scenario: Progression suggests the next step
    Given I completed a session in a vertical
    Then my history suggests upcoming sessions in that same vertical
    And it does not suggest a session I am already enrolled in
    And it does not suggest a vertical I have never finished anything in
    And the page states what the suggestion is based on
