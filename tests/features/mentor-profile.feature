@sprint3
# @spec: specified, not yet automated. Needs real Postgres — the
# 404-for-unverified rule is enforced by a security-definer projection and
# by RLS on public.profiles, and neither can be proven against the mock.
Feature: Public mentor profile
  The page a learner reads before deciding whether to trust someone with
  their money. What it shows, and what it refuses to show, both matter.

  @p1 @smoke @regression @spec
  Scenario: Learner opens a verified mentor's profile
    Given a verified mentor with title "BPSC 2024 Mains Qualifier"
    When I open their public profile
    Then I see the verified title with a verified badge
    And I see sessions completed, learners taught and average rating
    And I see their approved profile links
    And I see the exam or domain they were verified in

  @p1 @security @regression @spec
  Scenario: Unverified mentors have no public profile
    Given a mentor whose verification is pending
    When I request their public profile
    Then the response is 404
    And their claimed title is not disclosed anywhere
    And the page metadata does not contain the claimed title

  @p1 @security @db
  Scenario: A suspended mentor loses their public profile
    Given a mentor who was verified and whose mentor role is now suspended
    When I request their public profile
    Then the response is 404

  @p1 @security @db
  Scenario: The public projection never exposes contact details
    Given a verified mentor
    When I fetch their public profile as an anonymous visitor
    Then the payload contains their name, title, domain and statistics
    And the payload does not contain an email address
    And the payload does not contain a phone number

  @p1 @regression @spec
  Scenario: Ratings are withheld below a meaningful sample
    Given a verified mentor with 3 completed sessions and 2 ratings
    When I open their profile
    Then I see the review count
    And I do not see an average score
    And I see a "new mentor" label

  @p1 @spec
  Scenario: The average appears once the sample is meaningful
    Given a verified mentor with 5 ratings
    When I open their profile
    Then I see an average score
    And the "new mentor" label is gone

  @p2 @spec
  Scenario: Abandonment history is visible, not hidden
    Given a verified mentor with 1 abandonment flag
    When I open their profile
    Then the abandonment count is shown
    And it is not presented as a positive or neutral statistic

  @p2 @spec
  Scenario: Profile is reachable from every mentor mention
    Given a campaign accepted by a verified mentor
    When I view the campaign
    Then the mentor's name links to their public profile
    And the same link appears on an invite page for that campaign
