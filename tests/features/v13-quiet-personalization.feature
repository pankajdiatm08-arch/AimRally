@spec @v13
Feature: Quiet hyper-personal learning discovery
  @spec
  Scenario: A QA learner can receive an adjacent automation-testing suggestion
    Given quiet hyper-personal recommendations are enabled for the learner
    And the learner has an active QA learning signal
    When relevant automation testing supply exists
    Then the recommendation may rank higher through an explainable QA-to-automation affinity

  @spec
  Scenario: A fitter can receive a nearby future solar-technician learning suggestion
    Given quiet recommendation digests are enabled for the learner
    And the learner has an active fitter learning signal
    When a relevant solar technician class or campaign exists within the recommendation horizon
    Then the next weekly, biweekly or monthly digest may include it with a related-skill reason

  @spec
  Scenario: Dismissed recommendations do not keep creating noise
    Given behavior tuning is enabled and the learner opted in
    When the learner marks a recommendation Not for me
    Then that recommendation is suppressed from behavior-aware ranking

  @spec
  Scenario: Hidden sentiment or protected traits are not inferred
    Given explicit intent hints are enabled
    When a learner searches using words such as beginner, advanced, urgent or interview
    Then only those explicit learning and timing hints may affect ranking
    And mental state, health, religion, politics and other protected traits are not inferred

  @spec
  Scenario: The feed is finite
    Given quiet hyper-personal recommendations are enabled
    When the learner opens For you
    Then the page shows only the configured maximum number of cards
    And there is no infinite scrolling or autoplay

  @spec
  Scenario: Digest generation honours user-level feature targeting
    Given the global digest feature is on
    But the digest feature is forced off for a specific learner
    When the scheduled sweep runs
    Then no recommendation digest is generated for that learner
