@sprint3
# @spec: specified, not yet automated. The allowlist ruleset itself IS
# unit-tested and passing (src/lib/mentors/links.test.ts, 27 tests covering
# this file's Scenario Outline verbatim). What remains for integration is
# the RLS and trigger half: that an unapproved link is invisible, that a
# mentor cannot approve their own, and that editing an approved link resets
# it. Those need real Postgres.
Feature: Mentor profile links
  A profile link is user-generated content pointing off the platform, so the
  guardrails are the feature and the link field is incidental.

  Two risks, in order of severity. Disintermediation: a mentor who links
  their own payment page or WhatsApp number moves the transaction
  off-platform, and the learner loses escrow, refunds and dispute
  protection along with it. Phishing: shorteners hide the destination, and
  anything off an allowlist can be repointed after review.

  Background:
    Given I am a verified mentor

  @p1 @smoke @regression @spec
  Scenario Outline: Only allowlisted platforms are accepted
    When I add the profile link "<url>"
    Then the result is "<outcome>"

    Examples:
      | url                                      | outcome  |
      | https://www.linkedin.com/in/someone      | accepted |
      | https://youtube.com/@someone             | accepted |
      | https://github.com/someone               | accepted |
      | https://x.com/someone                    | accepted |
      | https://bit.ly/xyz                       | rejected |
      | http://linkedin.com/in/someone           | rejected |
      | https://pay.example.com/someone          | rejected |
      | https://wa.me/919900000000               | rejected |

  @p1 @security @regression @spec
  Scenario: Shorteners are refused because they hide the destination
    When I add a link on any URL-shortening domain
    Then it is rejected with code "SHORTENER_NOT_ALLOWED"
    And the message explains the destination must be visible

  @p1 @security @regression @spec
  Scenario: A platform's own shortener is refused too
    When I add the profile link "https://lnkd.in/abc123"
    Then it is rejected with code "SHORTENER_NOT_ALLOWED"
    And being first-party does not make the destination readable

  @p1 @security @regression @spec
  Scenario: Payment and messaging links are refused
    When I add a link to a payment page, UPI handle or WhatsApp number
    Then it is rejected with code "OFFPLATFORM_CONTACT_NOT_ALLOWED"
    And the reason states that payment and contact must stay on the platform
    And the reason mentions payment protection, refunds and dispute protection

  @p1 @security @regression @db
  Scenario: A lookalike hostname does not defeat the allowlist
    When I add the profile link "https://linkedin.com.evil.tld/in/someone"
    Then it is rejected
    And no link is created

  @p1 @security @regression @spec
  Scenario: Links render safely
    Given a mentor has an approved profile link
    When it renders on their public profile
    Then the anchor carries rel="noopener noreferrer nofollow"
    And it opens in a new tab
    And the full destination hostname is visible to the learner

  @p1 @security @regression @db
  Scenario: A link is invisible until an admin approves it
    When I add an allowlisted profile link
    Then its status is "pending_review"
    And it does not appear on my public profile
    When an admin approves it
    Then it appears on my public profile

  @p1 @security @regression @db
  Scenario: A mentor cannot approve their own link
    Given I have a link with status "pending_review"
    When I attempt to set its status to "approved" directly
    Then the database refuses the write
    And the link is still "pending_review"

  @p2 @regression @db
  Scenario: A maximum of eight links
    Given I already have 8 profile links
    When I add a ninth
    Then it is rejected with code "LINK_LIMIT_REACHED"

  @p2 @db
  Scenario: A rejected link does not consume a slot
    Given I have 8 links and one of them was rejected
    When I add another allowlisted link
    Then it is accepted

  @p2 @security @regression @db
  Scenario: Changing a link after approval re-enters review
    Given my profile link was approved
    When I change it
    Then its status becomes "pending_review"
    And it is hidden from my public profile until an admin approves it
    And the previous reviewer decision is cleared

  @p2 @db
  Scenario: Links are audited
    When an admin approves or rejects a profile link
    Then an audit row records actor, action, the URL and the reason

  @p2 @spec
  Scenario: An unverified mentor cannot hold profile links
    Given my verification is still pending
    When I add an allowlisted profile link
    Then it is rejected with code "VERIFICATION_REQUIRED"
