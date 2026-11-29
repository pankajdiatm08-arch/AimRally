@v10
# AUTOMATED on real Postgres (PGlite and QA):
# tests/db-support/prejoin-questions.steps.ts.
Feature: Transparent questions before reserving a seat
  A prospective learner may ask a bounded, reusable question before paying,
  without publishing their identity or turning the Learning Partner into an
  unlimited free consulting channel.

  @p1 @regression @db
  Scenario: Only an answered pre-join question becomes public
    Given a learner asks a pre-join question
    Then the unanswered question is visible only to that learner and the class creator
    When the Learning Partner answers it
    Then the public class page shows the question and answer
    And the public projection shows neither learner name nor learner id

  @p1 @security @regression @db
  Scenario: Contact details and duplicate questions are refused
    Given pre-join questions are open
    When a learner posts a phone number or off-platform handle
    Then the question is refused with code "QUESTION_CONTENT_NOT_ALLOWED"
    When another learner repeats an existing question
    Then the question is refused with code "DUPLICATE_QUESTION"

  @p1 @regression @db
  Scenario: Learner attention is bounded
    Given a learner has the allowed number of unanswered pre-join questions
    When they ask another one
    Then it is refused with code "OPEN_QUESTION_LIMIT"

  @p1 @regression @db
  Scenario: A retried vote is idempotent
    Given an answered pre-join question I did not ask
    When I set my vote to on twice
    Then exactly one vote exists
    When I set my vote to off twice
    Then no vote exists

  @p1 @regression @db
  Scenario: The release switch closes the entire feature
    Given the flag "enablePreJoinQuestions" is off
    Then public pre-join answers are hidden
    And asking or voting is refused with code "FEATURE_DISABLED"
