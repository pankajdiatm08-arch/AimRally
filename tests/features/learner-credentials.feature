@credentials @spec
Feature: Portable learner credibility with honest verification labels
  A learner may publish selected evidence across education, examinations,
  employment, badges and long-term training without implying that a pasted
  link or human-reviewed reference is equivalent to provider verification.

  @p1 @regression
  Scenario: Public proof is opt-in at profile and item level
    Given a learner has a private credential profile and private credentials
    When the learner enables the public profile but leaves a credential private
    Then the public learner profile does not show that credential
    When the learner separately publishes the credential
    Then the public learner profile shows the credential without private contact details

  @p1 @security @regression
  Scenario: A pasted evidence URL is not automatically verified
    Given a learner adds an HTTPS certification or Credly link
    Then the credential is labelled as external evidence
    And it is not labelled as provider verified

  @p1 @regression
  Scenario: A Learning Partner can endorse only their own course relationship
    Given a learner records a six-month course under a verified Learning Partner
    When that Learning Partner accepts the endorsement request
    Then the credential is labelled as Learning Partner endorsed
    And the endorsement does not verify unrelated exams, education or employment

  @p1 @security @regression
  Scenario: A DigiLocker reference and API verification remain distinct
    Given a learner consents to submit a DigiLocker document reference
    When a verification administrator approves the reviewed reference
    Then the credential is labelled as a reviewed DigiLocker reference
    And only the service-role Requester integration can mark it DigiLocker API verified

  @p1 @security @regression
  Scenario: Unsafe profile links are refused
    When a learner submits a non-HTTPS, credential-bearing, localhost or private-network URL
    Then the profile link is refused
    And no unsafe destination appears on the public learner profile
