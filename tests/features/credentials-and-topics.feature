# Sprint 7 G1, plus "anyone can teach or learn any topic".
#
# The distinction this file exists to protect: a VERTICAL is a curated
# track the platform operates and gates; a TOPIC is a word somebody typed.
# Collapsing them is what made "help with pointers in C" unsayable, and
# opening the verticals instead would have broken the dormant-vertical
# guarantee.
Feature: Multiple credentials, and any topic at all

  @p1 @smoke @spec
  Scenario: A verified mentor applies in a second domain
    Given I am verified as "BPSC 2024 Mains Qualifier" in "bpsc"
    When I submit verification for "cuet"
    Then a second submission is created
    And my existing credential is unaffected
    And I may continue publishing in "bpsc" while it is reviewed

  @p1 @db @regression
  Scenario: Each credential is immutable in its own right
    Given I hold verified credentials in "bpsc" and "cuet"
    When an admin re-approves the cuet one with a different title
    Then both original titles survive unchanged

  @p1 @db @regression
  Scenario: Publishing is gated per domain
    Given I am verified in "bpsc" only
    When I publish a session in "cuet"
    Then it is refused with "NOT_VERIFIED_IN_DOMAIN"
    # A BPSC credential must not vouch for a CUET session. That is the
    # exact trust claim verification exists to protect.

  @p1 @db
  Scenario: One open application per domain, not per person
    Given I have an open application in "cuet"
    When I apply again in "cuet"
    Then it is refused
    But an application in "tech" is allowed

  @p2 @spec
  Scenario: The public profile shows every credential
    Then each verified title appears with its domain
    And a pending application is not shown publicly

  # Was a PRODUCT DEFECT (014:291's insert policy demanded a verified title, so
  # this door refused the open track with 42501). Fixed in 274.
  @p1 @db @regression
  Scenario: The open track needs no credential
    Given I hold an active mentor role and no credentials at all
    When I publish a session in "general"
    Then it succeeds
    # This is what makes "anyone can teach any topic" real rather than
    # decorative. No dormant vertical was opened to achieve it.

  @p1 @db
  Scenario: The open track still needs a mentor role
    Given I am a learner only
    When I attempt to publish in "general"
    Then it is refused with "VERIFICATION_REQUIRED"

  @p1 @smoke @db
  Scenario: Anyone can type a topic that does not exist
    When I type "pointers in C" as a topic
    Then it is created
    And no admin, flag or approval was involved
    And it is immediately available to everyone else

  @p1 @spec @regression
  Scenario Outline: Spellings converge on one topic
    When two people save "<first>" and "<second>"
    Then both hold the same topic
    And only one topic row exists

    Examples:
      | first          | second             |
      | Answer Writing | answer writing     |
      | Answer Writing |   Answer  Writing  |
      | answer-writing | Answer Writing     |

  @p1 @db
  Scenario: Saving topics replaces the whole list
    Given my topics are "essays" and "maths"
    When I save "maths" and "physics"
    Then my topics are exactly "maths" and "physics"
    # A chip list is a picture of the final state, not a diff.

  @p1 @spec
  Scenario: A blank entry does not lose the rest
    When I save a list containing an empty entry
    Then the other topics are saved
    And no error is shown

  @p1 @security @db @regression
  Scenario: A learner's topics are private
    Given a learner has saved "exam anxiety"
    When anyone else reads their topics
    Then they are not returned
    # What a mentor teaches is a shopfront. What a learner is struggling
    # with is not.

  @p2 @spec
  Scenario: Mentor and learner topics are separate for one person
    Given I hold both roles
    When I save mentor topics and learner topics
    Then each is stored against its own role
    # One human, one profile, two lists.

  @p2 @db
  Scenario: Only the mentor tags their own session
    When a learner attempts to set a session's topics
    Then it is refused with "FORBIDDEN"

  @p2 @spec
  Scenario: The typeahead ranks prefix matches first
    Given the topics "answer writing" and "exam answer structure" exist
    When I type "ans"
    Then "answer writing" is offered first

  @p2 @spec
  Scenario: An admin merges duplicates without breaking old links
    Given two topics mean the same thing
    When an admin merges one into the other with a reason
    Then every mentor, learner and session reference is repointed
    And the old slug resolves to the survivor rather than 404ing
    And the merge is audited

  @p2 @security @db
  Scenario: A blocked topic cannot be re-created by typing it again
    Given an admin blocked a topic
    When anyone types that wording
    Then it is refused with "TOPIC_NOT_ALLOWED"

  @p2 @security @db
  Scenario: Merging and blocking need the platform scope
    Given I am an admin with only the verification scope
    When I attempt to block a topic
    Then it is refused with "SCOPE_REQUIRED"

  @p2 @spec @regression
  Scenario: Dormant verticals are still absent
    Given "gate" is a dormant vertical
    Then it does not appear in the config payload
    And no topic mechanism makes it selectable
    # Topics widen what a person can SAY. They must never widen what the
    # platform claims to OPERATE.
