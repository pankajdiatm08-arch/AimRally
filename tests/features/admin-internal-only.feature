@sprint1 @security
Feature: Admin is internal staff only, granted never self-registered

  @p1 @smoke
  Scenario: No public route can create an admin
    When I look for a public admin registration endpoint
    Then no such route exists

  @p1
  Scenario: A client cannot insert an admin membership directly
    Given I am an authenticated learner
    When I attempt to insert a role membership row directly
    Then the write is denied by row level security

  @p1
  Scenario: Admin requires an allowlisted company email
    Given I am signed in as an admin
    And the user "outsider@gmail.com" is not internal staff
    When I grant the role "admin" to that user
    Then the request fails
    And the reason mentions internal staff or the company email allowlist

  @p1
  Scenario: Admin requires the internal staff flag
    Given I am signed in as an admin
    And the user "staff@yourcompany.in" has an allowlisted email
    And that user is not marked as internal staff
    When I grant the role "admin" to that user
    Then the request fails with a message about is_internal

  @p1
  Scenario: An admin cannot grant admin to themselves
    Given I am signed in as an admin
    When I grant the role "admin" to my own account
    Then the response status is 409
    And the error code is "CANNOT_SELF_GRANT"

  @p1
  Scenario: Granting a role requires a reason and is audited
    Given I am signed in as an admin
    When I grant "mentor" to another user without a reason
    Then the response status is 422
    When I grant "mentor" to that user with reason "verified offline at BHU"
    Then that user holds "mentor" with status "active"
    And an audit row records the actor, action "role.granted", target and reason

  @p1
  Scenario: The audit log cannot be altered
    Given an audit row exists
    When any attempt is made to update it
    Then the database raises an exception
    When any attempt is made to delete it
    Then the database raises an exception
