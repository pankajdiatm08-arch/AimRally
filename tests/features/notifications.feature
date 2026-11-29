@sprint2 @spec
# @spec: specified, not yet automated. See verification.feature for why.
Feature: Lifecycle notifications for the invite mechanic
  The peer-invite mechanic only works if the invited peer actually gets a
  message, so these are moat infrastructure rather than a supporting
  feature. Every notification is keyed by (user, event, entity), which is
  what makes "exactly one" a database guarantee rather than a hope.

  Background:
    Given notifications are in dry-run mode
    And the flag "enableStudentCampaigns" is on
    And the flag "enableConsumerPooling" is on

  @p1 @smoke
  Scenario: An invited peer is notified once
    Given I created a demand campaign for "Forward Deployment Engineer"
    When I invite the learner "priya@example.com"
    Then exactly one "invite_received" notification is logged for Priya
    When the same invite is re-sent
    Then Priya still has exactly one "invite_received" notification

  @p1
  Scenario: The inviter hears when someone joins
    Given I invited a peer to my campaign
    When that peer accepts the invite
    Then exactly one "invite_accepted" notification is logged for me
    And the pool count has increased by 1
    And no payment was captured

  @p1 @smoke
  Scenario: Everyone hears when the pool becomes viable
    Given a demand campaign at 100000 paise per learner with a viability marker of 700000 paise
    And 6 learners have joined
    When a 7th learner joins and the pooled value reaches 700000 paise
    Then the campaign status becomes "open_to_mentors"
    And exactly one "pool_reached_floor" notification is logged for each of the 7 learners

  @p1 @smoke
  Scenario: Everyone hears when a mentor accepts, at the locked price
    Given a demand campaign is "open_to_mentors" with 7 learners at 100000 paise each
    And I am a verified mentor in that vertical
    When I accept it with a 3-milestone outline
    Then the campaign status becomes "mentor_accepted"
    And exactly one "mentor_accepted_campaign" notification is logged for each of the 7 learners
    And each notification states the locked per-learner price of 100000 paise

  @p1
  Scenario: A campaign approaching its deadline warns its members once
    Given a demand campaign expires in 24 hours and is below its viability marker
    When the campaign sweep runs
    Then exactly one "campaign_expiring" notification is logged for each member
    When the sweep runs again an hour later
    Then no additional "campaign_expiring" notification is logged

  @p1
  Scenario: Transactional notices cannot be switched off
    When I open "/settings/notifications"
    Then I can disable marketing notifications
    And I can disable feed notifications
    And the transactional category is shown as locked
    And the reason it is locked is shown alongside it
    When I PATCH the preferences API attempting to disable transactional notices
    Then the request changes nothing about transactional delivery

  @p1
  Scenario: WhatsApp is primary where reachable, email is the fallback
    Given my phone is verified and my preferred channel is "whatsapp"
    When a notification is dispatched to me
    Then it is attempted on WhatsApp first
    And on delivery failure the same message is sent by email in the same call

  @p2
  Scenario: An unverified phone is not a reachable phone
    Given my phone is present but unverified and my preferred channel is "whatsapp"
    When a notification is dispatched to me
    Then it is sent by email
    And no WhatsApp attempt is made

  @p1
  Scenario: The bell shows what was actually sent
    Given I have 3 logged notifications, 2 of them unread
    When I open the notification bell
    Then I see 3 items
    And the unread count was 2 before opening
    And the unread count is 0 after opening
