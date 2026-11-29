@sprint3
# @spec: the pure logic (E.164 normalisation, 6-digit generation) IS
# unit-tested and passing. What needs real Postgres is the rate limit, the
# attempt cap and the partial unique index that stops two accounts verifying
# the same number — all of which live in migration 013.
Feature: Phone verification
  Mentor registration has always required a verified phone, and until this
  story nothing anywhere set one. The gate existed and the key did not, so
  on a real database no mentor could register at all.

  Background:
    Given I am a signed-in learner
    And OTP delivery is in dry-run mode

  @p1 @smoke @regression @db
  Scenario: A code verifies a number
    When I request a code for "9876543210"
    Then the number is normalised to "+919876543210"
    And no code is returned in the response
    When I submit the correct code
    Then my profile shows phone_verified true
    And I can apply to become a mentor

  @p1 @security @regression @db
  Scenario: The code is never stored in plaintext
    When I request a code
    Then the stored challenge holds only a hash
    And the plaintext code appears nowhere in the database

  @p1 @security @regression @db
  Scenario: Sends are rate limited per NUMBER, not per account
    Given I have requested 3 codes for "9876543210" within the hour
    When I request a fourth
    Then it is rejected with code "OTP_RATE_LIMITED"
    When a different account requests a code for the same number
    Then it is also rejected
    # Otherwise three accounts would get three times the allowance against
    # one handset, which is no limit at all.

  @p1 @security @regression @db
  Scenario: Guessing is capped
    Given a code has been issued
    When I submit 5 incorrect codes
    Then the sixth attempt is rejected with "OTP_TOO_MANY_ATTEMPTS"
    And the correct code no longer works until a new one is requested

  @p1 @regression @db
  Scenario: An expired code is refused
    Given a code was issued more than 10 minutes ago
    When I submit it
    Then it is rejected with code "OTP_EXPIRED"

  @p1 @security @regression @db
  Scenario: One verified phone per person
    Given another account has already verified "9876543210"
    When I request a code for that number
    Then it is rejected with code "PHONE_ALREADY_USED"
    And the database refuses a second verified row for that number

  @p2 @db
  Scenario Outline: Every way of typing one Indian mobile is the same number
    When I request a code for "<typed>"
    Then the number is normalised to "+919876543210"

    Examples:
      | typed            |
      | 9876543210       |
      | +91 98765 43210  |
      | 098765 43210     |
      | 919876543210     |

  @p2 @db
  Scenario: Verification is audited
    When I verify my number
    Then an audit row records the action "phone.verified"
    And it records only the last 4 digits, never the full number
