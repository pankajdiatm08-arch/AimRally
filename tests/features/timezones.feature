@sprint1
Feature: Timezone rendering

  @p1
  Scenario: Times show the canonical zone and the viewer's zone
    Given a session starts at "2026-08-09T13:30:00Z"
    And the session's canonical timezone is "Asia/Kolkata"
    And my profile timezone is "Europe/London"
    When I view the session
    Then I see the time "7:00 PM" labelled with the India timezone
    And I also see my local time "2:30 PM"
    And no time is displayed without a timezone label
