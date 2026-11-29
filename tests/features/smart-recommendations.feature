@v11
Feature: Explainable learning-network recommendations
  Search results combine relevant classes, learner pools, verified Learning
  Partners and explicitly opted-in peer intent without becoming a noisy social feed.

  @p1 @regression @spec
  Scenario: One query returns a diverse mix with reasons
    Given a learner searches for "solar technician safety"
    When explainable recommendations are enabled
    Then the page may include a relevant class, learning pool and Learning Partner
    And each result carries plain-language ranking reasons
    And one result kind cannot occupy every position when other relevant kinds exist

  @p1 @security @regression @spec
  Scenario: Peer intent is private unless both controls are enabled
    Given a learner has not opted into learning circles or search-intent sharing
    Then their search cannot appear as a peer recommendation
    When an adult learner opts into both controls
    Then another compatible adult may see only a coarse learning-intent card
    But the result exposes no auth user id, phone, email or exact location

  @p1 @regression @spec
  Scenario: Search filters and pagination remain stable
    Given a query, language, vertical and page size
    When the learner opens the next page
    Then the same filters remain in the URL
    And total results and total pages remain consistent

  @p1 @trust @regression @db
  Scenario: A mentor skill endorsement requires attendance
    Given a learner did not attend a completed class
    When they try to endorse that Learning Partner for the class skill
    Then the endorsement is refused with code "ATTENDANCE_REQUIRED"
