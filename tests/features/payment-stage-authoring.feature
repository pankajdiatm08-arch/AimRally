@this-week
# AUTOMATED on real Postgres (PGlite and QA): tests/db-support/this-week.steps.ts.
# Doors: 266's authoring RPCs (add/rename/move/remove_payment_stage,
# 266:420-694) behind `enablePaymentStageAuthoring` (shipped OFF, 266:160-187);
# 266's table guard (266:810-848); resolve_dispute (266:855-927) over 267's
# order_refund_position and queue_refund_intent_internal; and
# mark_milestone_complete with 258's per-part verdict (258:100-133, 199-268).
Feature: Payment stages are authored through their own controls
  A partner declares the stages a class's money is released in. A stage is a
  promise a person makes, so it changes only through its own controls, stops
  changing once learners have paid for it as it stands, freezes once the
  class begins, and is marked delivered only after the teaching it covers
  began. No refund path promises back more than was paid.

  @p1 @regression @db
  Scenario: A partner authors stages numbered in order, and nobody else can
    Given the flag "enablePaymentStageAuthoring" is on
    And a staged class ahead of its start, with two parts
    When its partner adds three payment stages and moves the third to the front
    Then the stages are numbered 1 to 3 in the order shown, and every change is audited
    And another partner changing the stages is refused with "FORBIDDEN"
    And writing a stage straight into the table is refused with "PAYMENT_STAGE_FIELD_PROTECTED"

  @p1 @regression @db
  Scenario: Once a learner has paid, stages can be added but not renamed, moved or removed
    Given the flag "enablePaymentStageAuthoring" is on
    And a staged class ahead of its start, with two parts
    And its partner has added two payment stages
    And a learner has paid for the staged class
    Then renaming, moving and removing a stage are each refused with "PAYMENT_STAGES_LOCKED_PAID"
    And adding a stage still succeeds and it is numbered 3

  @p1 @regression @db
  Scenario: Stages freeze once the class begins
    Given the flag "enablePaymentStageAuthoring" is on
    And a staged class ahead of its start, with two parts
    And its partner has added two payment stages
    When the staged class begins
    Then adding and removing a stage are each refused with "PAYMENT_STAGES_LOCKED_BEGUN"

  @p1 @regression @db
  Scenario: A stage is marked delivered only after the part it covers has begun
    Given the flag "enablePaymentStageAuthoring" is on
    And a staged class ahead of its start, with two parts
    And its partner has added a stage for each part
    When the staged class has been running for 30 minutes with its partner in the room
    Then marking the second part's stage delivered is refused with "TOO_EARLY"
    And marking the first part's stage delivered succeeds and is audited

  @p1 @security @regression @db
  Scenario: Upholding a dispute never refunds past what was paid
    Given a staged class that ran, with two paid orders and a dispute open
    And one of those orders already has a refund on its way
    When finance upholds the dispute for the learners
    Then each order is promised back exactly what was paid and never more
    And the order with a refund on its way gets only what was still unreserved
