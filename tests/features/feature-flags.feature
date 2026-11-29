@sprint1
Feature: Runtime feature flags and verticals

  @p1 @smoke
  Scenario: Enabling a vertical needs no deployment
    Given the vertical "gate" is dormant
    And I am signed in as an admin
    When I enable "gate" with reason "demand observed in search"
    Then "gate" appears in the config payload within the cache window
    And learners can select it as an interest
    And no deployment occurred

  @p1
  Scenario: Toggling requires a reason and writes two audit trails
    Given I am signed in as an admin
    When I toggle a flag without a reason
    Then the response status is 422
    When I toggle it with reason "enabling for pilot"
    Then a flag_audit row records old value, new value, actor and reason
    And an audit_log row records the same action

  @p1 @security
  Scenario: The flag store failing means everything is off
    Given the flag store is unreachable
    When the config is requested
    Then every flag resolves to false
    And no optional feature renders

  @p1
  Scenario: Non-admins cannot toggle anything
    Given I am signed in as a mentor
    When I attempt to toggle any flag
    Then the response status is 403
    And the error code is "FORBIDDEN"
