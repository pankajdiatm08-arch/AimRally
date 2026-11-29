@v11 @spec
Feature: Controlled assessments and shareable learner proof
  Learning Partners may create manual, daily or weekly tests, while a learner
  keeps the score private unless they deliberately publish a result.

  @p1 @regression
  Scenario: Daily and weekly assessment runs are idempotent
    Given a published assessment template with a daily or weekly schedule
    When the scheduled sweep runs twice for the same due window
    Then exactly one assessment run is created

  @p1 @regression
  Scenario: Questions and choices may be randomized
    Given assessment randomization is enabled for a template
    When two learners start attempts
    Then question and answer order may differ
    But scoring uses stable question and choice identifiers

  @p1 @privacy @regression
  Scenario: Results are private by default
    Given a learner completes an assessment
    Then the score and attendance context are visible only to authorised users
    When the learner explicitly publishes the score
    Then a revocable public result code is created
    And attendance is omitted unless the learner separately publishes it

  @p1 @regression
  Scenario: A public result can be shared without granting account access
    Given a learner published a result
    When they use the LinkedIn share action
    Then the share contains a public verification URL and learner-approved summary
    But it contains no private answers, email, phone or hidden profile data
