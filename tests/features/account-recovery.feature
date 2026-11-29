# Sprint 6 Gap 3 — sign-in is a magic link to email, and there was no
# path at all for someone who loses access to it.
#
# The strongest rule here is the one about silence: the phone route must
# answer identically whether or not the number belongs to an account.
Feature: Account recovery

  Background:
    Given the flag "enableAccountRecovery" is on

  @p1 @security @smoke @db @regression
  Scenario Outline: The phone route reveals nothing
    When recovery is started for "<number>"
    Then the response is identical in every case
    And no error distinguishes one from another

    Examples:
      | number                            |
      | a number on a real account        |
      | a number on no account            |
      | a number that has hit its limit   |
      | a number that is not even valid   |
    # Any difference makes this a phone-number-to-account oracle, which is
    # worth more to an attacker than the recovery itself.

  @p1 @db
  Scenario: A verified phone gets you back in
    Given my phone is verified on my account
    When I start recovery and enter the code
    Then I am signed in to my existing profile
    And no role, scope or payout account has changed
    # Recovery restores access. It grants nothing.

  @p1 @security @db @regression
  Scenario: Guessing is capped
    Given a recovery is in progress
    When I enter a wrong code 5 times
    Then the sixth attempt is rejected with "OTP_TOO_MANY_ATTEMPTS"
    And the recovery is expired
    # Six digits is a million possibilities: seconds of brute force
    # against an unbounded endpoint.

  @p1 @security @db
  Scenario: The code is never stored
    Given a recovery has been started
    Then the stored value is a hash, not the code
    And it is salted with the phone number

  @p1 @db
  Scenario: An unverified phone is not a recovery factor
    Given my phone is on my profile but not verified
    When recovery is started for it
    Then no recovery request is created
    And the response is unchanged

  @p1 @db
  Scenario: Recovery is rate limited per account
    When recovery is started 4 times in a day for one account
    Then only 3 requests exist

  @p1 @security @db @regression
  Scenario: An admin account cannot be recovered this way
    Given I am a platform admin
    When I attempt to recover another admin's account to a new email
    Then it is rejected with "FORBIDDEN"
    # Handing an admin account to a new address on one person's say-so is
    # a complete takeover, and it is exactly the shape a social
    # engineering attempt takes.

  @p1 @security @db
  Scenario: Admin recovery needs the platform scope
    Given I am an admin with only the verification scope
    When I attempt an admin recovery
    Then it is rejected with "SCOPE_REQUIRED"

  @p1 @legal @db
  Scenario: Admin recovery demands real evidence
    When I attempt an admin recovery with the evidence "verified"
    Then it is rejected with "REASON_REQUIRED"
    And a recovery with a real description of what was checked succeeds
    And the audit row names me, the target and the evidence

  @p1 @security @db
  Scenario: An admin cannot recover their own account
    When I attempt to recover my own account
    Then it is rejected with "CANNOT_RECOVER_SELF"
