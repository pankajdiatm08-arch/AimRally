@sprint5
# @spec: needs real Postgres. Everything decisive here is a constraint or
# a trigger — the unique event id, the split check, the gapless invoice
# series, the immutability of issued documents. The mock mirrors them all,
# and several were verified live against it, but a mirror is not a proof.
Feature: Payments, escrow, refunds and payouts
  Two rules shape every scenario below.

  MONEY NEVER LANDS IN OUR ACCOUNT. A licensed aggregator holds and splits
  it. We record what the aggregator did; we never custody funds. Holding
  learner money without a PPI or PA licence is the mistake that closes a
  company.

  IDEMPOTENCY IS A UNIQUE CONSTRAINT, NOT A CHECK IN A HANDLER. Gateways
  retry aggressively, and "we look for duplicates before inserting" is how
  people get charged twice.

  @p1 @smoke @regression @spec
  Scenario: Payments fail closed until an admin enables them
    Given the flag "enablePayments" is off
    When a learner starts checkout
    Then it is rejected with "FEATURE_DISABLED"
    When an admin turns the flag on at runtime
    Then checkout succeeds with no deployment

  @p1 @regression @db
  Scenario: Checkout is idempotent
    Given I hold a reserved seat in a paid session
    When I start checkout twice
    Then I have exactly one order
    And both calls return the same order id

  @p1 @security @regression @db
  Scenario: An unsigned webhook moves nothing
    When a webhook arrives without a valid signature
    Then it is rejected
    And no order changes state
    And the attempt is recorded for forensics

  @p1 @security @regression @db
  Scenario: A rejected webhook must not consume the idempotency key
    Given an attacker posts an UNSIGNED webhook carrying a real event id
    When the gateway later delivers the SIGNED event with that same id
    Then the signed event is processed normally
    And the money moves exactly once
    # Otherwise anyone who can guess an event id can permanently block a
    # payment from ever being recorded.

  @p1 @security @regression @db
  Scenario: The same event id moves money once
    Given a signed capture event is delivered
    When the gateway retries it four more times
    Then the order is captured once
    And each retry answers 200 with duplicate true

  @p1 @security @regression @db
  Scenario: A tampered amount is refused
    Given an order for 99900 paise
    When a correctly signed webhook claims 1 paise
    Then it is rejected with an amount mismatch
    And the order does not move to paid_held

  @p1 @regression @db
  Scenario: The split accounts for the whole amount
    Given an order of 50000 paise with a 10 percent platform fee
    Then the platform fee is 5000 paise
    And the mentor amount is 45000 paise
    And the database refuses any split that does not sum to the total

  @p1 @regression @db
  Scenario: Invoice numbers are sequential and unbroken
    Given three payments are captured in the same financial year
    Then their invoice numbers end 000001, 000002 and 000003
    And concurrent captures never produce a gap or a duplicate

  @p1 @security @regression @db
  Scenario: Issued financial documents are immutable
    Given an invoice has been issued
    When anything attempts to update or delete it
    Then the database refuses
    And a correction is made by issuing a credit note instead

  @p1 @regression @db
  Scenario: A refund produces a credit note
    Given a captured order with an invoice
    When a refund is processed
    Then a credit note is issued against that invoice
    And the invoice itself is unchanged
    And the order becomes refunded or partially_refunded

  @p1 @regression @db
  Scenario: A refund can never exceed what was taken
    Given an order of 60000 paise with 20000 already refunded
    When a refund of 50000 is requested
    Then it is rejected
    And the database constraint refuses it independently

  @p1 @security @regression @db
  Scenario Outline: A payout has three gates
    Given a payout is requested when "<condition>"
    Then it is rejected with "<code>"

    Examples:
      | condition                        | code                  |
      | the funds are not held           | CONFLICT              |
      | the session is not completed     | SESSION_NOT_COMPLETED |
      | the mentor's KYC has not cleared | KYC_REQUIRED          |

  @p1 @regression @db
  Scenario: A payout never exceeds the mentor's share minus refunds
    Given an order of 60000 paise with 20000 refunded and 10000 already paid out
    When a further tranche is released
    Then it is at most 30000 paise
    And the amount is recomputed from the ledger, not supplied by the caller

  @p1 @security @regression @db
  Scenario: No bank account number or PAN is ever stored
    When a payout account is saved with something shaped like an account number
    Then the database refuses it
    When it is saved with something shaped like a PAN
    Then the database refuses it
    And only an opaque gateway reference is accepted

  @p2 @db
  Scenario: A free session has no payment path at all
    Given a session priced at 0
    When a learner takes a seat
    Then no order is created
    And starting checkout is rejected because there is nothing to pay
