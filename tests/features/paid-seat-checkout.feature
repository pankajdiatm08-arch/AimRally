@this-week
# AUTOMATED on real Postgres (PGlite and QA): tests/db-support/this-week.steps.ts.
#
# WHICH HALF RUNS HERE. Found on Supabase QA, 10 Oct 2026: a second checkout
# for a paid seat asked the gateway for a new order. The fix has two halves.
#
#   SQL (automated below): create_payment_order (267:217-408, plus 268's
#   roster patch) answers an order that is no longer unpaid with that order
#   as it stands, created false, touching no seat (267:269-273). 233's
#   attach_gateway_order refuses to bind anything but an unpaid order
#   (233:58-74), which is the database's own backstop to "never reaches the
#   gateway". The free case raises "there is nothing left to pay for"
#   (267:357-362).
#
#   TypeScript (cited, not automated): startCheckout turns those answers into
#   "this seat is already paid for" (paid_held, released) and "this order is
#   settled and cannot be paid again" (refunded and the rest), before any
#   gateway call (src/lib/payments/service.ts:175-182). Importing it here
#   would pull notify, analytics and the session service into this world;
#   staleTestBinding.test.ts already drives the real function with its data
#   layer stubbed and asserts exactly these Thens:
#     src/lib/payments/staleTestBinding.test.ts:116-131  wording per status, no gateway call, nothing bound
#     src/lib/payments/staleTestBinding.test.ts:133-137  a live binding is refused too
#     src/lib/payments/staleTestBinding.test.ts:139-144  a failed order is still payable
#     src/lib/api/curatedConflict.test.ts:22-40          what the learner reads, and that the free case never says "paid"
Feature: A seat already paid for is never sent to the gateway again
  Checkout is idempotent, but only an unpaid order may be paid. A paid
  order is history, a refunded one is settled, and a choice of parts that
  are all free has nothing to pay.

  @p1 @regression @db
  Scenario: Checking out a seat already paid for returns the paid order and opens nothing
    Given a learner who has paid for a seat in a priced class
    When the learner opens checkout for that class again
    Then the database answers with the existing "paid_held" order and says it created nothing
    And the learner still has exactly one order and their seat is untouched
    And that order cannot be bound to a new gateway order

  @p1 @regression @db
  Scenario: A refunded order is settled and is not opened for payment again
    Given a learner whose order for a priced class was refunded in full
    When the learner opens checkout for that class again
    Then the database answers with the existing "refunded" order and says it created nothing
    And the learner still has exactly one order and their seat is untouched
    And that order cannot be bound to a new gateway order

  @p1 @regression @db
  Scenario: When every part chosen is free there is nothing to pay
    Given a priced class split into a free part and a paid part
    And a learner who chose only the free part
    When the learner opens checkout for that class
    Then the checkout is refused with "CONFLICT"
    And the refusal says there is nothing left to pay for
    And the learner has no order and no seat in that class

  @p2 @regression @db
  Scenario: A failed attempt is still unpaid, so it can be paid
    Given a learner whose payment attempt for a priced class failed
    When the learner opens checkout for that class again
    Then the database answers with the existing "failed" order and says it created nothing
    And that order can be bound to a live gateway order in place of its test binding
