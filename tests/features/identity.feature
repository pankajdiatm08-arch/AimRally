@sprint1
Feature: Unified identity with role memberships
  One human has one identity. Roles are memberships that accumulate over
  time, so a learner who clears their exam becomes a mentor without losing
  a single row of learner history.

  @p1 @smoke
  Scenario: New signup becomes a learner automatically
    Given no account exists for "ravi@example.com"
    When I sign up with that email
    Then a profile is created
    And I hold the role "learner" with status "active"
    And a learner profile row exists
    And my active role is "learner"
    And I hold no other role

  @p1
  Scenario: Timezone is captured as an IANA name
    Given my browser timezone is "Europe/London"
    When I complete learner registration
    Then my profile timezone is "Europe/London"
    And the stored value is an IANA name, not a UTC offset

  @p1 @smoke
  Scenario: One identity, two roles, history preserved
    Given I am a learner with interests "bpsc" and "bhu_entrance"
    And my learner profile records education stage "graduate"
    When my mentor verification is approved
    Then I hold both "learner" and "mentor" with status "active"
    And my learner interests are still "bpsc" and "bhu_entrance"
    And my education stage is still "graduate"
    And I have only one login
