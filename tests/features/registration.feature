@sprint1
Feature: Separate registration journeys per role

  @p1 @smoke
  Scenario: The learner journey collects learner data only
    When I open "/join/learner"
    Then I am asked for education stage, interests, language and timezone
    And I am not asked for credentials, documents or service status
    And on completion I land on "/discover" with active role "learner"

  @p1 @smoke
  Scenario: Mentor registration requires a verified phone
    Given my phone number is not verified
    When I submit mentor registration
    Then the response status is 403
    And the error code is "PHONE_VERIFICATION_REQUIRED"
    And the message explains phone verification is required

  @p1
  Scenario: Mentor registration creates a pending role, never an active one
    Given my phone number is verified
    When I complete mentor registration for domain "bpsc"
    Then I hold "mentor" with status "pending"
    And I cannot publish a session
    And I land on "/mentor/verify"

  @p1
  Scenario: Serving government mentor is flagged at registration
    Given my phone number is verified
    When I register as a mentor with service status "serving"
    Then the response sets "requiresSanctionLetter" to true

  @p1
  Scenario Outline: Dormant verticals cannot be selected
    Given the vertical "<vertical>" is dormant
    When I submit learner registration with interest "<vertical>"
    Then the response status is 422
    And the error code is "VERTICAL_DORMANT"
    And "<vertical>" was absent from the config payload

    Examples:
      | vertical  |
      | gym       |
      | dietician |
      | gate      |
