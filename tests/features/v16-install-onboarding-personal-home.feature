@spec @v16
Feature: Install, adaptive onboarding and role-specific home
  MentorPool should be easy to install and share while keeping automatic discovery relevant, private and configurable.

  @spec @v16
  Scenario: A QR code uses the ordinary first-party install URL
    Given the install hub and QR sharing are enabled
    When a visitor opens the install page
    Then the QR code should encode an HTTPS path on the MentorPool domain
    And no third-party dynamic-link service should be required

  @spec @v16
  Scenario: A referral deep link does not reward a signup alone
    Given referral deep links and referral rewards are enabled
    When a new learner joins through a valid referral link
    Then the referral should remain pending until that learner attends a class

  @spec @v16
  Scenario: Dynamic onboarding asks only questions that apply
    Given adaptive onboarding is enabled
    When a learner selects a current field and target goal
    Then at most the configured number of matching contextual questions should appear
    And required questions that apply must be answered before saving

  @spec @v16
  Scenario: Institution can remain optional
    Given the platform does not require an institution
    When a working professional saves a valid learning field, level and goal without a college
    Then onboarding should succeed

  @spec @v16
  Scenario: Editing learner focus immediately changes automatic context
    Given profile focus editing is enabled
    And a learner changes their main field and level
    When the learner returns to their personalized home
    Then automatic recommendations should use the new field and level

  @spec @v16
  Scenario: Learner home does not fill an empty area with unrelated inventory
    Given strict domain recommendations are enabled
    And no same-field same-or-next-level item is available
    When the learner opens their personalized home
    Then no unrelated session should be inserted as filler

  @spec @v16
  Scenario: A dual-role user gets a different home after switching roles
    Given a user has active learner and Learning Partner memberships
    When the user switches to learner view
    Then the root page should show the learner home
    When the user switches to Learning Partner view
    Then the Learning Partner dashboard should show teaching operations

  @spec @v16
  Scenario: A Learning Partner sees only opted-in same-field learner demand
    Given partner learner discovery is enabled
    When a verified Learning Partner opens matched demand
    Then only unexpired opted-in learning intent in a verified teaching field should appear
    And learner email and phone should not be exposed

  @spec @v16
  Scenario: A Learning Partner sends an invitation through a search signal
    Given partner session invitations are enabled
    And an opted-in learner allows relevant invitations
    When a verified Learning Partner invites that need to a same-field upcoming class
    Then the invitation should reference the opaque search signal rather than exposing learner contact details

  @spec @v16
  Scenario: Seasonal spotlights respect field relevance and release controls
    Given seasonal spotlights are enabled
    And a source-attributed exam event is active in the learner current field
    When the learner opens their home during the configured visibility window
    Then the relevant event may appear with its source
    But an event from an unrelated field should not appear
