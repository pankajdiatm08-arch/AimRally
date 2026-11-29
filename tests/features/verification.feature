@sprint2
# @spec (now per scenario): specified, not yet automated. These are RLS-, trigger- and
# storage-level assertions, so the step definitions must run against real
# Postgres — the mock driver cannot prove any of them. The runnable
# profiles exclude @spec so `strict: true` stays meaningful; drop the
# tag as each scenario gets its steps.
Feature: Mentor verification adds a role, it never replaces one
  Approving a mentor is an ADDITION to an identity that already exists. The
  learner membership, the learner's interests and every row of learner
  history survive it untouched — that is the whole point of modelling roles
  as memberships rather than as a column.

  Background:
    Given the vertical "bpsc" is enabled
    And I am a signed-in learner with interests "bpsc" and "bhu_entrance"
    And my learner profile records education stage "graduate"

  @p1 @smoke @spec
  Scenario: Mentor submits a profile with proof of rank
    When I submit a mentor profile with claimed title "BPSC 2024 Mains Qualifier"
    And I upload a result document and a government ID
    And I declare my service status as "selected_not_joined"
    Then a verification submission is created with status "pending"
    And my documents are stored in a private bucket
    And no stored document reference is a URL
    And I hold the role "mentor" with status "pending"
    And I cannot publish a session yet

  # Was a PRODUCT DEFECT (265:506 asked for the role before the verified title,
  # so a pending applicant heard ROLE_NOT_HELD). Fixed in 274.
  @p1 @db
  Scenario: Unverified mentor cannot accept a demand campaign
    Given my verification status is "pending"
    And a demand campaign is "open_to_mentors"
    When I attempt to accept that campaign
    Then the request is rejected with reason "VERIFICATION_PENDING"
    And the campaign still has no mentor

  @p1 @smoke @spec
  Scenario: Approval ADDS the mentor role and preserves every learner row
    Given my verification submission is "pending"
    And I am signed in as an admin
    When I approve the submission
    Then the submitter holds both "learner" and "mentor" with status "active"
    And the submitter's learner interests are still "bpsc" and "bhu_entrance"
    And the submitter's education stage is still "graduate"
    And the submitter's learner membership onboarded_at is unchanged
    And the submitter has only one profile row
    And a "verification_approved" notification is logged for the submitter

  @p1 @db
  Scenario: The approved title is exactly what was evidenced, and is immutable
    Given my verification submission for "BPSC 2024 Mains Qualifier" is approved
    Then my mentor profile verified title is "BPSC 2024 Mains Qualifier"
    And my display title equals my verified title
    When I attempt to change my verified title to "BPSC 2024 Topper"
    Then the request is rejected
    And my verified title is still "BPSC 2024 Mains Qualifier"

  @p1 @db
  Scenario: Serving government employee is flagged and needs an acknowledgement
    Given a mentor submits verification with service status "serving"
    When an admin opens the review queue
    Then the submission shows a conduct-rule compliance warning
    When the admin approves it without acknowledging the conduct rules
    Then the request is rejected with reason "ACKNOWLEDGEMENT_REQUIRED"
    And the submission is still "pending"
    When the admin approves it with an explicit acknowledgement
    Then the submission is "approved"
    And the acknowledging admin is recorded against the submission

  @p2 @spec
  Scenario: Rejected mentor keeps the learner role and sees the note
    Given my verification submission is "pending"
    And I am signed in as an admin
    When I reject it with note "result document unreadable"
    Then the submitter still holds "learner" with status "active"
    And the submitter does not hold "mentor" with status "active"
    And the submitter's learner interests are unchanged
    And the rejection note is visible to the submitter
    And a "verification_rejected" notification is logged for the submitter

  @p2 @db
  Scenario: An admin cannot review their own submission
    Given I am an admin who has submitted my own verification
    When I attempt to approve my own submission
    Then the request is rejected with reason "SELF_REVIEW"

  @p2 @spec
  Scenario: A duplicate result document is flagged, not auto-rejected
    Given another person already submitted a result document
    When I submit verification with a document of the same content hash
    Then my submission is created with status "pending"
    And the admin queue shows a "duplicate document" badge on my submission

  @p1 @spec
  Scenario: Documents are only readable through a short-lived signed link
    Given a verification submission with an uploaded result document
    When an admin opens the review queue
    Then each document is presented as a signed link
    And the link stops working once it expires
