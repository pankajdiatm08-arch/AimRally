# Acceptance Criteria — Milestone-Based Mentor Payouts (BDD)

Continues from Features 1–21. 16 scenarios covering staged payouts: the learner pays once into escrow, and the mentor is released **per completed milestone** rather than in a single lump.

Worked example: a ₹999 session with 3 milestones priced ₹333 / ₹333 / ₹333, and a ₹7,000 FDE pot across the same 3 phases.

Tags: `@p1` launch-blocking, `@p2` important, `@p3` later, `@flag` runtime-flag dependent.

---

## Feature 22: Staged release of mentor payment

```gherkin
Feature: Mentor is paid per milestone, not in one lump

  Background:
    Given a confirmed session priced at 999 per learner
    And it has 3 milestones priced 333, 333 and 333
    And 7 learners have paid, giving a pooled value of 6993

  @p1 @smoke
  Scenario: Learner pays once, mentor is released in stages
    When all 7 learners complete payment
    Then the full 6993 is held in escrow
    And the mentor payout schedule shows 3 tranches of 2331 less fees
    And no tranche is released before its milestone is delivered

  @p1
  Scenario: Milestone prices must equal the session price
    Given I am a mentor creating a session priced at 999
    When I define milestones priced 333, 333 and 500
    Then the request is rejected with reason "milestone_sum_mismatch"
    And I am shown the expected total of 999

  @p1
  Scenario: Completing a milestone releases only that tranche
    Given no milestones have been delivered
    When the mentor marks milestone 1 complete
    And the learner confirmation window closes with no disputes
    Then tranche 1 of 2331 less fees is released to the mentor
    And 4662 remains held in escrow
    And milestone 2 becomes the active phase

  @p1
  Scenario: Learners confirm delivery before release
    Given the mentor marked milestone 1 complete
    Then each paid learner is asked to confirm the milestone was delivered
    And the confirmation window is 72 hours
    And a learner who does not respond is counted as an auto-confirm

  @p1
  Scenario: Milestones must be completed in order
    Given milestone 1 is still active
    When the mentor attempts to mark milestone 3 complete
    Then the request is rejected with reason "milestone_out_of_order"

  @p1
  Scenario: Final milestone closes the session
    Given milestones 1 and 2 have been released
    When milestone 3 is confirmed
    Then the final tranche is released
    And the escrow balance for the session becomes 0
    And the session status becomes "completed"
    And the mentor's completed-session count increases by 1
```

---

## Feature 23: Abandonment and disputes under staged payouts

```gherkin
Feature: Undelivered work is not paid for

  Background:
    Given a confirmed session at 999 per learner with 3 equal milestones
    And 7 learners have paid, giving 6993 held in escrow

  @p1 @smoke
  Scenario: Mentor abandons after one milestone
    Given milestone 1 was delivered and released
    When the mentor abandons the session
    Then the mentor keeps the released tranche for milestone 1
    And the remaining 4662 is returned to learners as wallet credit
    And each learner is offered a bank refund of their undelivered portion
    And an abandonment flag is recorded on the mentor's public history

  @p1
  Scenario: Undelivered portion is calculated per learner, not in aggregate
    Given a learner paid 999 and only milestone 1 was delivered
    Then that learner's returned amount is 666
    And the returned amount is identical for every learner who paid 999

  @p1
  Scenario: Disputed milestone holds only its own tranche
    Given the mentor marked milestone 2 complete
    When a majority of paid learners dispute the delivery
    Then tranche 2 is held pending admin review
    And already-released tranche 1 is unaffected
    And milestone 3 does not begin until the dispute resolves

  @p2
  Scenario: Dispute resolved in the mentor's favour
    Given tranche 2 is held under dispute
    When an admin resolves the dispute in the mentor's favour
    Then tranche 2 is released
    And the resolution and reasoning are recorded
    And the session continues to milestone 3

  @p2
  Scenario: Dispute resolved in the learners' favour
    Given tranche 2 is held under dispute
    When an admin resolves the dispute in the learners' favour
    Then tranche 2 is returned to learners as wallet credit
    And the remaining milestones are cancelled
    And any further undelivered tranches are also returned

  @p2
  Scenario: Backup mentor takes over mid-session
    Given milestone 1 was released to the original mentor
    And the session was abandoned at milestone 2
    When an admin transfers the session to a backup mentor
    Then the remaining 4662 stays in escrow for the backup mentor
    And the milestone timeline is preserved, not reset
    And the backup mentor's payout schedule covers milestones 2 and 3 only
```

---

## Feature 24: Payout mechanics and transparency

```gherkin
Feature: Payout scheduling, fees and visibility

  @p1
  Scenario: Mentor sees the payout schedule before accepting
    Given a demand campaign has a pooled value of 7000 across 3 milestones
    When I view it as a verified mentor
    Then I see the per-milestone gross amount
    And I see the platform fee and the expected net per tranche
    And I see when each tranche becomes payable

  @p1
  Scenario: Learner sees release status transparently
    Given I paid 999 for a session with 3 milestones
    When I open the session page
    Then I see which milestones are delivered, released, held or pending
    And I see how much of my payment is still in escrow

  @p2
  Scenario: Small tranches are batched to avoid fee erosion
    Given the minimum payout threshold is 500
    And a tranche of 231 becomes payable
    Then the tranche is marked "payable" but not disbursed
    And it is batched with the next payable tranche
    And the mentor is shown the accrued payable balance

  @p2
  Scenario: Platform fee is applied once per tranche, transparently
    Given the platform fee is 10 percent
    When a tranche of 2331 is released
    Then 233 is retained as platform fee
    And 2098 is credited to the mentor's payable balance
    And the fee is itemised on the mentor's statement

  @p2
  Scenario: Mid-campaign joiner enters at their own milestone
    Given a learner hops on at milestone 3 with a pro-rated payment of 333
    Then their 333 is held in escrow against milestone 3 only
    And it is released with the milestone 3 tranche
    And it does not affect milestones already released

  @p2
  Scenario: Price and milestones are frozen after the first release
    Given tranche 1 has been released
    When the mentor attempts to change the session price or milestone structure
    Then the request is rejected with reason "session_locked_after_first_release"
```

---

## Coverage summary (Features 22–24)

| Area | Scenarios | Key cases |
|---|---|---|
| Staged release | 6 | Pay once / release in stages, milestone sum validation, per-tranche release, learner confirmation with 72h auto-confirm, ordered completion, final close |
| Abandonment & disputes | 6 | Abandon pays only delivered work, per-learner undelivered calculation, dispute holds one tranche only, both resolution directions, backup mentor inherits remaining escrow |
| Payout mechanics | 6 | Schedule visible pre-acceptance, learner-side transparency, minimum-threshold batching, itemised fees, hop-on tranche isolation, structure frozen after first release |
| **Total** | **18** | Combined with Features 1–21: **150 scenarios** |

---

## Why this is a genuinely good decision

**It fixes the worst scenario in your earlier spec.** Feature 21 had "partial delivery is reviewed, not auto-refunded" — a vague, manual, argument-prone process where you'd be adjudicating "how much of a 3-part session did they really get?" With milestone payouts, that becomes arithmetic: one milestone delivered out of three means the mentor keeps a third and two-thirds goes back. No judgement call, no dispute, no goodwill burned. That's a real reduction in your operational load, and you're solo — that matters.

**It also protects you from the mentor side.** A mentor who takes the whole ₹7,000 upfront and disappears after session one is your worst reputational event. Staged release makes that structurally impossible.

## Two practical things to watch

**1. Payout fees can eat small tranches.** Splitting a ₹99 session into three ₹33 tranches means paying gateway payout fees three times on trivial amounts. The batching scenario above handles it — accrue below a minimum threshold and disburse together — but set that threshold deliberately. For the ₹99 exam sessions, staged payout may not be worth it at all; consider single release below a certain session value, and staged release above it. That's a config value, not a code change.

**2. Auto-confirm is what makes this workable.** If every tranche needed active learner approval, you'd have mentors waiting on unresponsive learners forever and chasing you about it. The 72-hour auto-confirm window means silence releases the money, and only an active dispute holds it. Without that, staged payouts become a support burden rather than a safeguard.
