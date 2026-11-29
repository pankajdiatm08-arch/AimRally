# Sprint 6 Part 1 — refund policy tiers.
#
# The arithmetic and branch-ordering half of these rules is already proven
# against the mock in src/lib/db/mock/rpc.test.ts. What is left here, and
# what @spec means, is the half the mock cannot prove: the CHECK
# constraint, the immutability trigger, and RLS.
Feature: Refund policy tiers

  Background:
    Given the flag "enableRefundPolicies" is on
    And the tiers flexible, standard and strict are allowed

  @p1 @smoke @spec
  Scenario: The policy is visible before payment
    Given a session with the "standard" policy
    When I open it before enrolling
    Then I see the policy name and its refund schedule
    And I must acknowledge it at checkout
    And the acknowledged policy version is stored against my order

  @p1 @db @regression
  Scenario Outline: Learner withdrawal follows the tier
    Given I hold a paid seat under the "<tier>" policy
    When I withdraw "<timing>" before the start
    Then I am refunded "<refund>" of what I paid
    And the refund reason code is "policy_withdrawal"

    Examples:
      | tier     | timing   | refund |
      | flexible | 8 days   | 100%   |
      | flexible | 3 days   | 100%   |
      | flexible | 12 hours | 50%    |
      | standard | 8 days   | 100%   |
      | standard | 3 days   | 50%    |
      | standard | 12 hours | 0%     |
      | strict   | 8 days   | 50%    |
      | strict   | 3 days   | 0%     |

  @p1 @legal @smoke @db @regression
  Scenario Outline: Non-delivery always refunds in full, whatever the tier
    Given I hold a paid seat under the "strict" policy
    When "<situation>" occurs
    Then I am refunded 100%
    And the refund reason code is "non_delivery"
    And the tier was not consulted

    Examples:
      | situation                         |
      | the mentor cancels                |
      | the pool never reaches its floor  |
      | the mentor does not attend        |
      | nobody attends and it is not held |
      | the platform cancels the session  |

  @p1 @legal @spec @regression
  Scenario: A policy cannot be configured to withhold on non-delivery
    When an admin attempts to save a tier whose non-delivery refund is under 100%
    Then it is rejected with "NON_DELIVERY_REFUND_IS_MANDATORY"
    And a CHECK constraint refuses the row independently of the trigger
    And the attempt is audited

  @p1 @db @regression
  Scenario: The policy is frozen at purchase
    Given I paid under the "flexible" policy
    When the mentor later changes the session to "strict"
    Then my order retains flexible
    And new enrolments get strict
    And an attempt to alter my order's policy is rejected with "POLICY_FROZEN"

  @p1 @spec @regression
  Scenario: Partial delivery is pro-rata, never policy-based
    Given a 3-milestone session where only milestone 1 was delivered
    When the session is abandoned
    Then I am refunded two thirds
    And the refund reason code is "partial_delivery"
    And the tier was not consulted

  @p2 @db
  Scenario: Free sessions have no policy
    Given a session priced at zero
    Then no refund policy is shown
    And setting a tier on it is rejected with "CONFLICT"

  @p2 @spec @regression
  Scenario: Flag off means the most generous terms
    Given the flag "enableRefundPolicies" is off
    Then every session behaves as flexible
    And no policy selector appears to mentors
    # Failing "closed" here would mean withholding money, so this one
    # fails toward the learner instead.

  @p2 @security @spec
  Scenario: Per-user override is audited and can only narrow
    Given I am an admin with the platform scope
    When I restrict a mentor to flexible only, with a reason
    Then they cannot select standard or strict
    And an audit row records actor, target, restriction and reason
    And granting them a tier the platform has disabled has no effect

  @p1 @security @spec @rls
  Scenario: An institution's refund list must come from the projection, not the table
    # This is the one assertion the mock driver CANNOT make, because it has no
    # RLS to enforce. `payment_orders_party_read` grants select to the learner,
    # the class's mentor and admins - cohort staff are none of those, so a
    # table read returns zero rows and the screen renders empty while every
    # offline test passes. 162 exists for this reason.
    Given an institution with a cohort, an attached paid class and a learner who has paid
    And I am a coordinator who administers that cohort and is not the class's mentor
    When I open the cohort page
    Then I see the learner and the amount held
    And "cohort_refundable_orders" returned the row
    But selecting directly from "payment_orders" as me returns nothing

  @p1 @security @spec @rls
  Scenario: A learner on the same roster sees none of it
    Given I am a learner active on that cohort's roster
    When I open the same cohort page
    Then no refund control is present
    And I cannot see what any classmate paid

  @p1 @security @spec @regression
  Scenario Outline: Switching an initiator off revokes the capability, not just the button
    # Both flags existed in 160 and neither endpoint checked them: switching
    # one off removed a control from a page while a direct POST still moved
    # money. Asserted at the endpoint because that is where the money moves.
    Given the flag "<flag>" is off
    When I post directly to "<endpoint>" with a valid order and reason
    Then it is refused with "FEATURE_DISABLED"
    And the message does not name the switch
    And the learner's own route to a refund is still open

    Examples:
      | flag                                 | endpoint                            |
      | enablePartnerInitiatedRefunds        | /api/payments/refund/partner        |
      | enableInstitutionInitiatedRefunds    | /api/payments/refund/institution    |

  @p1 @money @db @regression
  Scenario: The credit expiry sweep never changes a balance
    # 159's sweep took the lapsed amount a second time out of unrelated live
    # credit, and re-expired the same entry on every run. Both surfaced on
    # first execution - it had never run anywhere, because no CRON_SECRET was
    # ever set and the endpoint correctly failed closed.
    Given a learner with credit that lapsed yesterday and credit good for a month
    Then their spendable balance already excludes the lapsed credit
    When the campaign sweep runs ten times
    Then their spendable balance is unchanged
    And exactly one expiry entry exists, naming the entry it cancels
    And the lapsed entry itself was never deleted

  @p1 @money @spec @regression
  Scenario Outline: The rail a refund takes
    # 159 shipped both halves and wired neither, so every refund was cash.
    Given the store credit rail is <rail_flag>
    And the platform default rail is "<default>"
    When a learner withdraws in good time
    Then the refund is settled as "<result>"
    And <gateway>

    Examples:
      | rail_flag | default | result | gateway                              |
      | off       | credit  | cash   | the gateway was asked for a refund   |
      | on        | cash    | cash   | the gateway was asked for a refund   |
      | on        | credit  | credit | the gateway was never contacted      |

  @p1 @money @legal @db @regression
  Scenario: A class that did not happen is refunded in money
    # The promise no configuration may override. Enforced in the database,
    # not only in the service - CASH_REQUIRED comes from Postgres.
    Given the store credit rail is on
    And the platform default rail is "credit"
    When a class is not delivered and the learner is refunded
    Then the refund is settled as "cash"
    And their credit balance is unchanged
    And the refusal came from the database, not from application code

  @p1 @money @db
  Scenario: But a learner may choose credit for themselves
    # Refusing somebody who WANTS credit is paternalism about their own money.
    Given the store credit rail is on
    And a class was not delivered
    When the learner asks for the refund as credit
    Then the refund is settled as "credit"
    And it is recorded as chosen by the learner, not by the platform

  @p1 @security @db @rls
  Scenario: Only the service role may settle a refund as credit
    # 159 grants it to finance, platform or service_role. The refund service
    # settles through the service role because a learner withdrawing holds
    # neither scope and their refund must still be able to take the rail.
    Given I am a signed-in learner
    When I call "settle_refund_as_credit" directly
    Then it is refused
    And calling "expire_lapsed_credit" is refused even as a finance admin

  @p1 @security @spec @db-found
  Scenario: A function called before it is defined breaks a fresh deploy
    # Found by the first real-Postgres run. `is_session_participant(uuid,uuid)`
    # was called eight times across 028/029/047 and defined nowhere;
    # `has_scope(uuid,text)` was defined in 112 and called from 029, 83
    # migrations earlier. Both worked on a database where the earlier
    # migration had already run, and killed a from-scratch deploy.
    Given a database with no schema at all
    When every migration is applied in order
    Then each one succeeds
    And no function is referenced before the migration that creates it

  @p1 @security @spec @db-found
  Scenario: An unqualified column name must not capture the inner table
    # The most dangerous find of the run, and it was only loud by luck.
    # `learner_credential_endorsement_party_read` read `c.id = credential_id`,
    # and `learner_credentials` has its OWN `credential_id text` — the
    # issuer's certificate number. Postgres bound the inner one.
    Given a learner holds a credential that a partner has endorsed
    When the learner reads their own endorsements
    Then the endorsement is visible to them
    # HAD BOTH COLUMNS BEEN uuid this would have compiled and matched nothing:
    # every endorsement invisible to the learner it belongs to, while the
    # partner who wrote it could still see it. The type mismatch is the only
    # reason it surfaced at all.

  @p1 @money @spec @db-found
  Scenario: A campaign's status cannot move backwards under a concurrent write
    # Migration 168. `set_status` was an unconditional UPDATE with the guard
    # in TypeScript, reading a snapshot taken before the write.
    Given a campaign that the expiry sweep has just expired
    When an invite acceptance that read the earlier state tries to open it
    Then the campaign stays expired
    And no mentor can claim it
    # ⚠️  NOT YET DEMONSTRATED. PGlite is single-connection, so the race
    #     itself cannot be reproduced offline. The transition trigger is
    #     proven; the interleaving is still reasoned.

  @p1 @money @spec @db-found
  Scenario: A seeded row must satisfy the constraints added before it
    # Three migrations were rejected for feature_flags values the CHECK did
    # not allow ('core', 'superseded', 'identity'), one for omitting a NOT
    # NULL `label` added three migrations earlier, and 158 for reading a
    # column 159 creates. The mock accepted all of them: a CSV has no
    # constraints and no column list.
    Given a fresh database
    When every migration is applied in order
    Then every seeded row satisfies the constraints in force at that point
