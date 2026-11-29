@v11 @spec
Feature: Privacy-safe offline consulting invitations
  Learners may invite a verified Learning Partner to a dated public venue in a
  city while costs, safety and off-platform contact remain explicitly bounded.

  @p1 @security @regression
  Scenario: A request uses coarse location rather than a private address
    Given offline consulting is enabled
    When a learner creates an invitation with a city and public venue type
    Then the invitation may be shared with eligible Learning Partners
    But it exposes no home address, phone number, email or private meeting link

  @p1 @money @regression
  Scenario: Every expected offline cost is itemised before acceptance
    Given the offline cost planner is enabled
    When the learner quotes professional fee, transport, stay, venue, equipment, consumables, maintenance and contingency
    Then the total is computed from integer paise
    And the invitation states who is responsible for each cost
    And the quote is not treated as a captured payment

  @p1 @security @regression
  Scenario: A direct call cannot attach costs while the cost planner is off
    Given the flag "enableOfflineCostPlanner" is off
    When a learner submits nonzero offline costs directly
    Then the database refuses the write with code "FEATURE_DISABLED"

  @p1 @regression
  Scenario: A dual-role learner cannot accept their own invitation
    Given a learner is also a verified Learning Partner
    When they try to accept their own offline consulting request
    Then the request is refused as self-dealing
