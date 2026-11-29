# Sprint 6 Gap 1 + Gap 5 — in Indian exam prep the person paying is
# usually not the person learning.
#
# The arithmetic and the refusals are proven against the mock in
# src/lib/db/mock/rpc.test.ts. What needs real Postgres is the trigger on
# order_beneficiaries and the RLS that decides who can see a seat.
Feature: Someone else pays

  Background:
    Given the flag "enableThirdPartyPayment" is on
    And a paid session with seats available

  @p1 @smoke @db @regression
  Scenario: A parent pays for a child
    Given I am signed in as a parent
    When I buy a seat for my child
    Then the order records me as the payer and my child as the beneficiary
    And my child holds the seat
    And the invoice is billed to me
    And my child sees "paid by" with my name

  @p1 @db
  Scenario: One order, several children
    When I buy seats for two children in one order
    Then the amount is the session price times two
    And both children hold seats
    And both are recorded as beneficiaries of the same order

  # PRODUCT DEFECT: a learner's own checkout writes no order_beneficiaries row
  # (create_payment_order inserts the order at supabase/migrations/267_a_lapsed_hold_is_not_a_seat_the_remaining_stages_pay_who_teaches_and_no_refund_is_stranded.sql:368
  # and nothing after), so trg_one_seat_per_beneficiary (024_payer_and_seats.sql:97-107) cannot see
  # the child's paid seat. The re-buy is refused only by payment_orders_session_id_learner_id_key
  # (SQLSTATE 23505), not SEAT_ALREADY_PAID. Steps: tests/db-support/payments.steps.ts.
  @p1 @spec @defect @regression
  Scenario: A seat cannot be paid for twice
    Given my child already has a paid seat on this session
    When anyone attempts to buy that seat again
    Then it is rejected with "SEAT_ALREADY_PAID"
    # UNIQUE(session_id, learner_id) on payment_orders never sees this
    # pair together: the child is a beneficiary on one order and the
    # learner on another. Without the trigger it is a double charge.

  # PRODUCT DEFECT: the batch SUCCEEDS and charges the paid child a second time. Same cause: a
  # self-paid order has no order_beneficiaries row (create_payment_order, 267_...stranded.sql:368),
  # so trg_one_seat_per_beneficiary (024_payer_and_seats.sql:97-107) finds nothing, and
  # create_seat_order puts the FIRST child in learner_id (134_configurable_commission_rules.sql:447
  # body, v_primary := p_beneficiaries[1]) so the unique key does not see the second.
  # Steps: tests/db-support/payments.steps.ts.
  @p1 @spec @defect @regression
  Scenario: A batch with one taken seat creates nothing
    Given one of the two children already has a paid seat
    When I attempt to buy seats for both
    Then it is rejected
    And no order is created at all
    # A half-created order is a charge with only some of its seats.

  @p1 @db
  Scenario: Capacity is checked before charging
    Given the session has one seat left
    When I attempt to buy two
    Then it is rejected with "SESSION_FULL"
    And no money is taken

  @p1 @legal @spec @regression
  Scenario: A refund returns to the payer, not the learner
    Given my child's seat was paid for by me
    When my child asks for a refund
    Then the refund is recorded against MY payment method
    And it is not redirected to my child
    # Legally correct, and the only thing the gateway will do - money
    # returns to the instrument it came from.

  @p1 @spec
  Scenario Outline: Who may ask for a refund
    Given a seat paid for by a parent
    When "<who>" asks for a refund
    Then the request is "<outcome>"

    Examples:
      | who        | outcome  |
      | the parent | accepted |
      | the child  | accepted |
      | a stranger | rejected |

  @p1 @db
  Scenario: An invoice carries both people
    Given a parent paid for a child's seat
    Then the invoice is billed to the parent
    And it records the child as the person who attended

  @p2 @security @db
  Scenario: A payment link reveals only what a payer needs
    Given a learner has generated a payment link
    When someone opens it without signing in
    Then they see the session, the time and the price
    And they see the learner's display name
    And they do not see the learner's email or phone
    And they do not see anyone else on the session

  @p2 @db @regression
  Scenario: One live link per learner per session
    When a learner asks for a payment link twice
    Then the same link is returned both times
    # Otherwise they forward two and two relatives each pay.

  @p2 @db
  Scenario: A link works once
    Given a payment link has been used
    When someone else opens it
    Then it is rejected as already used

  @p2 @db
  Scenario: An expired link is refused
    Given a payment link older than its window
    Then using it is rejected with "INVITE_EXPIRED"
