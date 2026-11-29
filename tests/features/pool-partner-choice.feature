@this-week
# AUTOMATED on real Postgres (PGlite and QA): tests/db-support/this-week.steps.ts.
# The doors are 265's RPCs (mentor_accept_campaign, offer_to_teach_pool,
# invite_partner_to_pool, choose_pool_partner, confirm_campaign_session:
# 265:490-1211), with 267's create_payment_order for the members' checkout.
# The switch, `enablePoolPartnerChoice`, ships OFF (265:162-189) and is read
# platform-wide by `pool_partner_choice_on()` (265:195-207).
# scripts/probe-pool-partner-choice-e2e.mjs drives the same story over HTTP;
# this file asserts it on the database the routes call.
#
# NOT REACHED IN THIS TIME BOX (said, not hidden): payment stages on a pool
# class and moving it (reschedule_session) are asserted for an ordinary class
# in the probe only; the class door they share, `payment_stage_actor`
# (266:213-241), is the class's partner check this file asserts for parts
# and cancellation.
Feature: The person who started a pool chooses who teaches it
  Anyone can start a learning pool. With the switch off, the first verified
  partner to accept takes it. With it on, partners offer and the creator
  chooses, or invites a partner by name. Either way only the partner who
  teaches runs the class, the members pay the locked price, and the partner
  is the one paid.

  @p1 @regression @db
  Scenario: With the switch off the first verified partner to accept takes the pool
    Given the flag "enablePoolPartnerChoice" is off
    And an open pool started by a learner, with two verified partners in its track
    When the first partner accepts the pool and then the second partner accepts it
    Then the first partner teaches the pool and the second is refused with "CAMPAIGN_CLOSED"
    And offering, inviting and choosing are all refused with "FEATURE_DISABLED"

  @p1 @security @regression @db
  Scenario: With the switch on partners offer and the creator chooses
    Given the flag "enablePoolPartnerChoice" is on
    And an open pool started by a learner, with two verified partners in its track
    When both partners offer to teach the pool
    Then a partner who accepts directly is refused with "CREATOR_CHOOSES_PARTNER"
    And a member who did not start the pool cannot choose its partner
    When the creator chooses the first partner's offer
    Then the first partner teaches the pool with the plan they offered
    And the second partner's offer is closed

  @p1 @regression @db
  Scenario: The creator invites a named partner, who offers and is chosen
    Given the flag "enablePoolPartnerChoice" is on
    And an open pool started by a learner, with two verified partners in its track
    When the creator invites the second partner by username
    And the second partner offers to teach the pool
    And the creator chooses the second partner's offer
    Then the second partner teaches the pool with the plan they offered
    And inviting a learner with no partner role is refused with "PARTNER_NOT_ELIGIBLE"

  @p1 @security @regression @db
  Scenario: Only the chosen partner runs the class, members are held 48 hours, and the chosen partner is paid
    Given the flag "enablePoolPartnerChoice" is on
    And an open pool started by a learner, with two verified partners in its track
    And the creator has chosen the first partner
    Then neither the creator nor the other partner can confirm the pool's class
    When the chosen partner confirms the pool's class
    Then every member's seat is kept for them for the members' window of 48 hours
    And the class is full to everyone else while the window runs
    And only the chosen partner can add a part to the class, and neither of the others can cancel it
    When every member opens checkout for the pool's class
    Then every member's order is for the pool's locked price and pays the chosen partner
    And the creator is paid nothing from any order on the class
