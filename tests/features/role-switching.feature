@sprint1
Feature: Role switching and guards

  @p1 @smoke
  Scenario: The switcher is hidden for single-role users
    Given I hold only the role "learner"
    When I open any page
    Then no role switcher is rendered

  @p1 @smoke
  Scenario: Switching changes shell and landing page without signing me out
    Given I hold "learner" and "mentor", both active
    And my active role is "learner"
    When I switch to "mentor"
    Then my active role becomes "mentor"
    And I land on "/mentor"
    And the navigation shows mentor items
    And my session is unchanged

  @p1
  Scenario: Pending roles are visible but not selectable
    Given I hold "learner" active and "mentor" pending
    Then the switcher lists "mentor" as disabled
    And it shows "Verification in progress"
    When I attempt to switch to "mentor"
    Then the response status is 403
    And the error code is "ROLE_NOT_HELD"

  @p1 @security
  Scenario: A forged role cookie grants nothing
    Given I hold only the role "learner"
    When I forge the "active_role" cookie to "admin"
    And I request an admin-only endpoint
    Then the response status is 403
    And the error code is "FORBIDDEN"

  @p1
  Scenario Outline: Guards distinguish unauthenticated from unauthorised
    Given I am "<state>"
    When I call an admin-only endpoint
    Then the response status is <status>
    And the error code is "<code>"

    Examples:
      | state                | status | code            |
      | not signed in        | 401    | UNAUTHENTICATED |
      | signed in as learner | 403    | FORBIDDEN       |
      | signed in as mentor  | 403    | FORBIDDEN       |
