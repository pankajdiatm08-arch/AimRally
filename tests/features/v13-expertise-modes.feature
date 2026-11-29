@v13
Feature: Expertise delivery modes
  @spec
  Scenario: A Learning Partner creates a hands-on workshop only when the workshop flag is enabled
    Given the hands-on workshop feature is enabled for the Learning Partner
    When the Learning Partner creates a workshop with preparation, materials and equipment
    Then the workshop is stored as a workshop experience
    And its preparation checklist is available to participants

  @spec
  Scenario: Webinar attendees are receive-only by default
    Given a webinar is configured for a live session
    When an enrolled attendee joins the live room
    Then the attendee receives a receive-only media preset
    And Q&A, polls, chat and text fallback remain available according to feature flags

  @spec
  Scenario: A presenter opens a poll atomically
    Given webinar polls are enabled
    When an accepted presenter creates a valid poll
    Then the poll is immediately open
    And each attendee can hold at most one response

  @spec
  Scenario: Immersive property media does not execute arbitrary third-party scripts
    Given immersive session media is enabled
    When a Learning Partner adds an external property tour
    Then the destination must be HTTPS
    And the tour opens as an external destination instead of arbitrary embedded script

  @db
  Scenario: Research recruitment remains private until reviewed
    Given research studies are enabled
    When a researcher creates a study and adds questionnaire items
    Then the study remains draft until explicitly submitted
    And public recruitment begins only after verification-scope review

  @db
  Scenario: Research participation requires explicit consent
    Given an approved research study is recruiting
    When a learner volunteers
    Then required screening questions must be answered
    And recording consent is separate from study consent
    And the researcher sees a pseudonymous participant code
