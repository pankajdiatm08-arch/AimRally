# Acceptance Criteria — Pricing Model & Drop-Out Policy (BDD)

Continues from Features 1–17. Locks the pricing decision (**fixed per-head, growing pot**), adds volume tiers as a later phase, and specifies drop-out and cancellation handling.

Tags: `@p1` launch-blocking, `@p2` important, `@p3` later phase, `@flag` runtime-flag dependent.

---

## Feature 18: Pricing model — fixed per-head price, growing pot

```gherkin
Feature: Per-learner price is fixed; the pot grows with the group

  Background:
    Given a demand campaign for "Forward Deployment Engineer" at 1000 per learner
    And the viability marker is 7000

  @p1 @smoke
  Scenario: Pot grows while the per-head price stays fixed
    When 7 learners join
    Then each learner's price is 1000
    And the pooled value is 7000
    When 7 more learners join
    Then each learner's price is still 1000
    And the pooled value is 14000

  @p1
  Scenario: Mentor payout scales with the group
    Given a campaign reached 14 learners at 1000 each
    When a mentor accepts it
    Then the mentor sees an expected payout based on 14000 less platform fees
    And the mentor is not penalised for the group being larger

  @p1
  Scenario: Price locks when the mentor accepts
    Given a campaign has 7 learners at 1000 each
    When a verified mentor accepts
    Then the per-learner price is locked at 1000
    And the price cannot be changed by the mentor or the originator afterwards

  @p1
  Scenario: Late joiner pays the locked price
    Given a session confirmed from a campaign at a locked price of 1000
    When an additional learner joins before the join deadline
    Then they pay exactly 1000
    And the mentor's payout increases by 1000 less fees

  @p1
  Scenario: Campaign below the viability marker never notifies mentors
    Given a campaign has 4 learners and a pooled value of 4000
    Then its status remains "gathering_learners"
    And no mentor notification is sent
    And no payment has been captured

  @p2
  Scenario: Originator cannot set a price below the platform floor
    Given the platform minimum per-learner price is 99
    When I create a demand campaign at 20 per learner
    Then the request is rejected with reason "below_minimum_price"
```

---

## Feature 19: Volume tiers (later phase)

```gherkin
Feature: Published volume tiers reward group growth

  Background:
    Given the flag "enableVolumeTiers" is on
    And a campaign publishes tiers: 1000 up to 9 learners, 800 from 10, 700 from 15

  @p3
  Scenario: Crossing a tier lowers the price for everyone
    Given 9 learners have joined at 1000
    When a 10th learner joins
    Then the effective price for all learners becomes 800
    And learners who already paid 1000 receive 200 each as wallet credit
    And every learner in the session has paid the same effective price

  @p3
  Scenario: Tiers only ratchet downward
    Given a campaign reached 10 learners and the 800 tier was applied
    When a learner drops out and the count falls to 9
    Then the price remains 800 for everyone
    And no learner is asked to pay more than they committed

  @p3
  Scenario: Mentor pot still grows across tiers
    Given tiers of 1000 up to 9, and 800 from 10
    When the group grows from 9 to 15 learners
    Then the pooled value grows from 9000 to 12000
    And the mentor payout increases despite the lower per-head price

  @p3
  Scenario: Tier progress is visible to prospective joiners
    Given a campaign has 8 learners and the next tier begins at 10
    When I open the campaign
    Then I see "2 more learners unlocks 800 for everyone"
    And I see the published tier table before I commit

  @p3
  Scenario: Tiers are disabled by default
    Given the flag "enableVolumeTiers" is off
    When I create a demand campaign
    Then no tier options are offered
    And a single fixed per-learner price applies
```

---

## Feature 20: Drop-out and cancellation policy

```gherkin
Feature: What happens when a learner leaves or a session fails

  @p1 @smoke
  Scenario: Learner who drops out after paying is not refunded
    Given I have paid 1000 for a confirmed session
    When I choose to leave the session before it runs
    Then my seat is forfeited
    And no refund or wallet credit is issued
    And the cancellation policy I accepted at checkout is shown as the reason

  @p1
  Scenario: A drop-out does not shrink the pot
    Given a confirmed session has 7 paid learners and a pooled value of 7000
    When 1 learner drops out
    Then the pooled value remains 7000
    And the mentor payout is unaffected

  @p1
  Scenario: Session still runs when drop-outs take attendance below the floor
    Given a session confirmed with exactly 5 paid learners and a floor of 5
    When 1 learner drops out before the session date
    Then the session still runs with 4 attendees
    And the mentor is still paid for 5 seats

  @p1
  Scenario: No-show is treated as a drop-out
    Given I paid for a confirmed session
    When I do not attend
    Then no refund is issued
    And my attendance is recorded as "no_show"
    And I cannot rate the session

  @p1
  Scenario: Policy is shown and accepted before payment
    Given I am about to pay for a session
    Then the cancellation policy is displayed before the payment step
    And I must explicitly accept it to continue
    And the accepted version and timestamp are recorded against my order

  @p2
  Scenario: Learner leaves before paying
    Given I am a committed learner in a "gathering_learners" campaign
    And I have not paid
    When I withdraw my commitment
    Then the pooled value decreases by my price
    And the campaign status recalculates against the viability marker
    And no money is involved
```

---

## Feature 21: The carve-out — when the session does not happen

```gherkin
Feature: Money returns when the platform or mentor fails to deliver

  @p1 @smoke
  Scenario: Session never reaches its floor
    Given I paid 1000 and the session floor was never met by the deadline
    Then the session status becomes "unfilled"
    And my 1000 is credited to my wallet
    And I am offered the option to request a bank refund instead

  @p1
  Scenario: Mentor cancels a confirmed session
    Given I paid 1000 for a confirmed session
    When the mentor cancels before it runs
    Then my 1000 is credited to my wallet
    And I may request a bank refund instead
    And an abandonment flag is recorded on the mentor's public history

  @p1
  Scenario: Mentor does not show up
    Given a session was scheduled and I attended
    When the mentor fails to join within the grace period
    Then the session is marked "mentor_no_show"
    And all paid learners receive a full refund path, not just wallet credit
    And an abandonment flag is recorded on the mentor's history

  @p1
  Scenario: Grievance route for larger amounts
    Given I paid 7000 for a session that did not run
    When I submit a grievance through the portal
    Then a refund request is created for admin review
    And the decision, reason and outcome are recorded
    And I am informed of the outcome within the stated response window

  @p2
  Scenario: Partial delivery is reviewed, not auto-refunded
    Given a 3-milestone session completed only 1 milestone
    When learners submit a grievance
    Then an admin reviews it against the delivered milestones
    And any resolution is recorded with its reasoning
```

---

## Coverage summary (Features 18–21)

| Area | Scenarios | Key cases |
|---|---|---|
| Pricing model (locked) | 6 | Fixed per-head, growing pot, mentor payout scales, price locks on acceptance, late joiner parity, below-viability silence, minimum price floor |
| Volume tiers (later) | 5 | Tier crossing credits early payers, ratchet-down only, mentor pot still grows, tier progress visible, disabled by default |
| Drop-out policy | 6 | No refund on voluntary exit, pot unaffected, session runs below floor, no-show handling, policy accepted pre-payment, unpaid withdrawal |
| Delivery-failure carve-out | 5 | Unfilled, mentor cancels, mentor no-show, grievance for large amounts, partial delivery review |
| **Total** | **22** | Combined with Features 1–17: **132 scenarios** |

---

## The one line that matters most in all of this

Your no-refund rule is **correct and standard for voluntary drop-outs**. Keep it.

But it has to stop at one boundary: **if the session never happened, the money is not yours to keep.** Unfilled pool, mentor cancellation, mentor no-show — those aren't drop-outs, they're non-delivery, and the money must go back (wallet by default, bank refund on request). That's not just good practice; charging for a service you didn't deliver is where consumer-protection complaints and payment-aggregator disputes actually come from, and it's the one version of this policy that could cause you real trouble.

So the clean rule, in one sentence: **"You chose not to come" = no refund. "It didn't happen" = money back.** Features 20 and 21 encode exactly that split.

Two practical notes on making it stick:
- The policy must be **displayed and explicitly accepted before payment**, with the version and timestamp stored against the order. An unaccepted policy is very hard to enforce later.
- **Mentor no-show gets a real refund path, not wallet credit.** Someone who showed up and got nothing shouldn't be handed store credit — that's the complaint that escalates.
