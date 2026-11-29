# Sprint 6 (Final) — Refund Policy Engine, Coverage Audit & Remaining Work

Written against the build status of 2 August 2026: 21 migrations, 50 tables, 18,781 lines.

---

# Part 1 — The refund policy engine

You asked for a refundable / non-refundable option, admin-controlled, applicable to everyone or to specific users. That is a good product instinct and it should be built — but it needs one boundary drawn first, because the version most people picture is the one that creates liability rather than flexibility.

## 1.1 The floor that cannot be configured

**If the session did not happen, the money goes back. That is not a policy setting.**

A cancelled campaign means the service was not delivered. Keeping payment for an undelivered service is an unfair trade practice under the Consumer Protection Act, and it is precisely the pattern that produces chargebacks — which you have just built recovery cases for. Making "non-refundable on cancellation" a toggle would mean a mentor cancels, a learner is refused their money, that learner goes to their bank, and you absorb a chargeback fee plus a recovery case plus a consumer complaint. You would be building the cause of a problem you already built the cure for.

So the rule stays exactly as it has been throughout:

> **"I chose not to come" = policy applies. "It did not happen" = money back.**

## 1.2 What *is* configurable — and it's more than it sounds

Everything on the learner-initiated side. This is the model hotels and Airbnb use: the supplier picks a policy tier, the buyer sees it before paying, and it applies automatically.

**Three policy tiers, mentor-selected, learner-visible before checkout:**

| Tier | 7+ days before | 48h–7 days | Under 48h | No-show |
|---|---|---|---|---|
| **Flexible** | 100% | 100% | 50% | 0% |
| **Standard** *(default)* | 100% | 50% | 0% | 0% |
| **Strict** | 50% | 0% | 0% | 0% |

Percentages and windows are **configuration**, not literals — the same discipline as tax rates.

**What the tier never overrides:**

| Situation | Refund | Configurable? |
|---|---|---|
| Mentor cancels | 100% | **No** |
| Pool never fills | 100% | **No** |
| Mentor no-show | 100% | **No** |
| Session not held (nobody came) | 100% | **No** |
| Platform cancels (mentor suspended) | 100% | **No** |
| Partial delivery | pro-rata by milestone | **No** |
| Learner withdraws | by tier | **Yes** |
| Learner no-show | by tier | **Yes** |

## 1.3 Admin control, including per-user

You asked for global and per-user control. Both, with the override audited:

- **`enableRefundPolicies`** — flag off means every session is Flexible. Fails safe toward the learner.
- **Global default** — which tier applies when a mentor does not choose.
- **Allowed tiers** — admin decides which tiers exist at all. Strict can be withheld from the platform entirely.
- **Per-user override** — a specific mentor can be restricted to a subset. Two real uses: a new mentor is capped at Flexible until they have a delivery record; a mentor with complaints is forced to Flexible as a corrective measure.

Overrides are a deliberate act, recorded with actor and reason, same as a role grant.

## 1.4 Acceptance criteria

```gherkin
Feature: Refund policy tiers

  Background:
    Given the flag "enableRefundPolicies" is on
    And the tiers flexible, standard and strict are allowed

  @p1 @smoke
  Scenario: The policy is visible before payment
    Given a session with the "standard" policy
    When I open it before enrolling
    Then I see the policy name and its refund schedule
    And I must acknowledge it at checkout
    And the acknowledged policy version is stored against my order

  @p1
  Scenario Outline: Learner withdrawal follows the tier
    Given I hold a paid seat under the "<tier>" policy
    When I withdraw "<timing>" before the start
    Then I am refunded "<refund>" of what I paid

    Examples:
      | tier     | timing    | refund |
      | flexible | 8 days    | 100%   |
      | flexible | 3 days    | 100%   |
      | flexible | 12 hours  | 50%    |
      | standard | 8 days    | 100%   |
      | standard | 3 days    | 50%    |
      | standard | 12 hours  | 0%     |
      | strict   | 8 days    | 50%    |
      | strict   | 3 days    | 0%     |

  @p1 @legal @smoke
  Scenario Outline: Non-delivery always refunds in full, whatever the tier
    Given I hold a paid seat under the "strict" policy
    When "<situation>" occurs
    Then I am refunded 100%
    And the refund reason records non-delivery, not policy

    Examples:
      | situation                        |
      | the mentor cancels               |
      | the pool never reaches its floor |
      | the mentor does not attend       |
      | nobody attends and it is not held|
      | the platform cancels the session |

  @p1 @legal
  Scenario: A policy cannot be set to withhold on non-delivery
    When an admin attempts to configure a tier that refunds less than 100%
      for mentor cancellation
    Then it is rejected with "NON_DELIVERY_REFUND_IS_MANDATORY"
    And the attempt is audited

  @p1
  Scenario: The policy is frozen at purchase
    Given I paid under the "flexible" policy
    When the mentor later changes the session to "strict"
    Then my order retains flexible
    And new enrolments get strict
    And each order records the policy version it was sold under

  @p1
  Scenario: Partial delivery is pro-rata, never policy-based
    Given a 3-milestone session where only milestone 1 was delivered
    When the session is abandoned
    Then I am refunded two thirds
    And the refund reason records partial delivery
    And the policy tier is not consulted

  @p2
  Scenario: Free sessions have no policy
    Given a session priced at zero
    Then no refund policy is shown
    And withdrawal simply releases the seat

  @p2
  Scenario: Flag off means the most generous terms
    Given the flag "enableRefundPolicies" is off
    Then every session behaves as flexible
    And no policy selector appears to mentors

  @p2 @security
  Scenario: Per-user override is audited
    Given I am an admin
    When I restrict a mentor to flexible only, with a reason
    Then they cannot select standard or strict
    And an audit row records actor, target, restriction and reason
```

## 1.5 Migration 022

```
refund_policies          tier, label, windows and percentages, effective_from
session_refund_policy    session_id → tier, version frozen at publish
order_refund_policy      order_id → the tier and version sold under
user_policy_overrides    user_id, allowed_tiers[], granted_by, reason
refund_reasons           enum: policy_withdrawal | non_delivery | partial_delivery
                              | chargeback | admin_discretion
```

**Two constraints worth enforcing in the database rather than in code:**

- A `refund_policies` row whose non-delivery percentage is anything but 100 fails a CHECK. The floor is structural, not a convention someone can edit later.
- `order_refund_policy` is immutable once written. What a learner agreed to at checkout cannot be revised afterwards.

---

# Part 2 — Coverage audit

You asked whether every persona, journey, use case and business scenario is covered. I went through them properly. Most are. **Six genuine gaps**, in order of how much they matter.

## 2.1 Personas

| Persona | Covered | Note |
|---|---|---|
| Learner | ✅ | |
| Mentor | ✅ | |
| Learner who becomes a mentor | ✅ | The lifecycle case, deliberately built |
| Admin (internal) | ✅ | |
| Anonymous visitor | ✅ | Landing, public profiles, invite by token |
| **Payer who is not the learner** | ❌ | **Gap 1 — see below** |
| **Support agent** | ⚠️ | `admin_profiles.scopes` exists but is not enforced |
| **Finance operator** | ⚠️ | Same — reconciliation and payouts need a scoped role |

### Gap 1 — the parent problem

**In Indian exam prep, the person paying is very often not the person learning.** A class-12 student preparing for BHU or CUET does not have a card; a parent pays. Your model assumes payer = learner throughout: the order belongs to the learner, the invoice is issued to the learner, refunds return to the learner's payment method.

Concretely, today: a father pays with his card, the invoice carries his son's name, and if a refund is due it goes to a payment method that is not the son's. That is awkward at best and blocks the transaction at worst.

This matters most for exactly the vertical the fixtures and copy currently point at.

**Minimum viable fix** — not a full multi-party billing system:
- An order records `payer_user_id` and `beneficiary_user_id`, which are usually the same
- A "pay for someone else" flow using an invite link, so the payer never needs an account
- Invoice carries the payer's name; enrolment carries the learner's
- Refunds return to the **payer's** original method — this is both legally correct and the only thing the gateway will do
- The learner sees "paid by <name>", the payer sees the session and its status

### Gap 2 — admin scopes are declared but not enforced

`admin_profiles.scopes` exists with a default of `{verification, disputes, payouts, safety, flags}`, and nothing checks it. Every admin can do everything.

That is tolerable while you are the only admin. It stops being tolerable the moment you hire someone to clear the verification queue — because that person can also release payouts, resolve disputes and toggle flags. For a platform holding government IDs and moving money, an unscoped admin role is the wrong default.

**Fix:** `requireScope()` alongside `requireRole()`, four scoped roles (`verification`, `finance`, `safety`, `platform`), enforced in the RPCs so it holds at the database.

## 2.2 Journeys

| Journey | Covered |
|---|---|
| Discover → join → attend → review | ✅ |
| Create demand → invite → mentor accepts → runs | ✅ |
| Apply → verified → publish → deliver → paid | ✅ |
| Verification review and approval | ✅ |
| Cancel, reschedule, withdraw | ✅ (API) |
| Dispute → resolution | ✅ (API) |
| Chargeback → recovery | ✅ (API) |
| **Account recovery** | ❌ **Gap 3** |
| **What happens after a session ends** | ⚠️ **Gap 4** |

### Gap 3 — account recovery

Sign-in is a magic link to email. **There is no path for someone who loses access to that email**, and no support tooling to help them. The phone number is verified and could serve as a second factor, but nothing uses it that way.

For a platform holding a learner's payment history and a mentor's earnings, "I can't get into my account" needs an answer that is not "create a new one."

**Fix:** phone as an alternative sign-in where verified; an admin-initiated recovery that requires identity confirmation, is rate-limited, and writes an audit row naming the admin.

### Gap 4 — the loop closes nowhere

A learner completes a session, leaves a review, and the journey ends. There is no next step, no "mentors you might like", no progress view (F46 has an API and no page). A mentor delivers a session and nothing prompts the next one.

That is not a correctness problem; it is the difference between a transaction and a product. It is also the cheapest retention work available, since all the data already exists.

## 2.3 Business scenarios

| Scenario | Covered |
|---|---|
| Free and paid sessions | ✅ |
| Pooled campaign with invites | ✅ |
| Mentor cancels, learner withdraws | ✅ |
| No-show on either side | ✅ |
| Disputes, chargebacks, recovery | ✅ |
| Refunds, payouts, payout failures | ✅ |
| Reconciliation, tax | ✅ |
| **Refund policy tiers** | ❌ Part 1 |
| **Buying more than one seat** | ❌ **Gap 5** |
| **Mentor availability, not session availability** | ❌ **Gap 6** |

### Gap 5 — one seat at a time

Every flow assumes one learner buys one seat. Two real cases break that: a parent with two children preparing for the same exam, and a learner booking alongside a friend in one transaction. Both are common, and both currently require two separate purchases.

This shares its schema with Gap 1: once an order carries a payer and a beneficiary, multiple beneficiaries on one order is a small extension rather than a redesign.

### Gap 6 — following a mentor rather than a session

Learners can waitlist a **session** that is full. They cannot express "tell me when this mentor runs anything." Given your supply is the scarce side, and given the result-day timing pattern in the research — demand spikes and new qualifiers appear on published government dates — a mentor-follow list is a genuinely useful demand signal *and* the cheapest re-engagement hook you have.

---

# Part 3 — Consolidated remaining work

Everything left, in one view.

## Phase A — blocked on you *(unchanged, still the gate)*

QA Supabase, migrations 001–022, step definitions. §15 of the build status has the exact steps. **43 triggers and 81 policies remain intentions until this happens.**

## Phase B — the gaps in this document

| # | Item | Size |
|---|---|---|
| B1 | Refund policy engine (Part 1, migration 022) | medium |
| B2 | Payer ≠ learner, and multi-seat orders (Gaps 1 and 5, migration 023) | medium |
| B3 | Admin scopes enforced (Gap 2, migration 024) | small |
| B4 | Account recovery (Gap 3) | small |
| B5 | Progress page and next-step prompts (Gap 4) | small |
| B6 | Follow a mentor (Gap 6) | small |

## Phase C — the UI layer *(largest volume, no unknowns)*

Ten features with working APIs and no screens: payments/checkout, invoices, mentor earnings, scheduling, cancellation, waitlist, safety, materials, DPDP, disputes, chargebacks, reconciliation, payout onboarding, plus a unified admin queue.

**Three rules, unchanged:** money screens state the position plainly; destructive actions show their consequence before the button; flag-off states explain rather than vanish.

**One addition for the refund policy:** the withdrawal screen must show the learner the exact amount they will get back *before* they confirm — computed, not described.

## Phase D — remaining features

Certificates (F43), deep search (F4 with F12), pre-session questions (F38), referral rewards as discount codes (F42). Schema only: volume tiers (F19), co-teaching (F45). Skip: recording access until video is embedded, and the engagement feed (F10) — model the schema, leave the ranking engine unwritten.

## Phase E — production hardening

Backups with a tested restore · rate limiting everywhere · Sentry · PostHog key · `lint:gherkin` and `@regression` in CI · **cross-driver contract tests** · concurrent invoice-gaplessness test · accessibility audit · runbook.

**On cross-driver contract tests:** the build status calls this the highest-value testing gap and that is correct. The mock and the SQL were written by the same hand on the same day, so their agreement is not evidence. A test that asserts both return identical codes and statuses for the same failure is the only thing that turns a mirror into a check.

---

# Part 4 — Prompts

**Prompt A — refund policy engine**

```
Read CLAUDE.md and this spec, Part 1.

Build the refund policy engine. Migration 022.

THE FLOOR IS NOT CONFIGURABLE. If the session did not happen, the refund is
100%, whatever the policy. Mentor cancels, pool never fills, mentor no-show,
not held, platform cancels - all 100%, always. Enforce it with a CHECK
constraint: a refund_policies row whose non-delivery percentage is anything
but 100 must fail to insert. Keeping money for an undelivered service is an
unfair trade practice and is exactly what produces the chargebacks we
already built recovery cases for.

What IS configurable: learner-initiated withdrawal and no-show, by tier
(flexible / standard / strict), with windows and percentages as CONFIG, not
literals - same discipline as tax rates.

Admin control: a global flag, a default tier, which tiers are allowed at
all, and per-user overrides that are audited with actor and reason.

Two database rules: the non-delivery CHECK above, and order_refund_policy
immutable once written - what a learner agreed to at checkout cannot be
revised afterwards.

Partial delivery stays pro-rata by milestone and never consults the tier.
```

**Prompt B — payer, beneficiary, multi-seat**

```
Read CLAUDE.md and this spec, Gaps 1 and 5.

In Indian exam prep the payer is often not the learner - a parent pays for a
class-12 student. Our model assumes payer = learner everywhere, so today the
invoice carries the wrong name and a refund goes to a payment method that is
not the payer's.

Migration 023:
- Orders record payer_user_id and beneficiary_user_id (usually equal)
- A "pay for someone else" flow via invite link, so the payer needs no account
- Invoice carries the PAYER's name; enrolment carries the LEARNER's
- Refunds return to the PAYER's original method - legally correct and the
  only thing the gateway will do
- Learner sees "paid by <name>"; payer sees the session and its status

Then extend to multiple beneficiaries per order - a parent with two children,
or two friends booking together. Once payer and beneficiary are separate this
is a small extension, not a redesign.
```

**Prompt C — admin scopes, recovery, retention loop**

```
Read CLAUDE.md and this spec, Gaps 2, 3, 4 and 6.

1. ADMIN SCOPES (migration 024). admin_profiles.scopes exists and nothing
   checks it - every admin can do everything. Add requireScope() alongside
   requireRole(), with verification / finance / safety / platform, enforced
   inside the RPCs so it holds at the database. Someone hired to clear the
   verification queue must not also be able to release payouts.

2. ACCOUNT RECOVERY. Sign-in is a magic link to email and there is no path
   for someone who loses that email. Add phone as an alternative sign-in
   where verified, plus an admin-initiated recovery that requires identity
   confirmation, is rate-limited, and audits the admin who performed it.

3. RETENTION LOOP. F46 has an API and no page. Build the learner progress
   page, a "what next" prompt after completion, and let learners follow a
   MENTOR rather than only waitlisting a session. Supply is our scarce side
   and demand spikes on published result dates - a mentor-follow list is
   both a demand signal and the cheapest re-engagement we have.
```

**Prompt D — UI layer**

```
Read CLAUDE.md and this spec, Phase C.

Build screens for the features that already have working APIs, in this
order: payments and checkout, invoices, mentor earnings and payouts,
scheduling and cancellation, waitlist, safety, materials, DPDP, disputes,
chargebacks, reconciliation, payout onboarding, unified admin queue.

Four rules:
- Money screens state the position plainly. "₹999 held - released to your
  mentor after the session" beats a badge reading paid_held.
- Destructive actions show their consequence BEFORE the button. Cancelling
  says how many learners are affected and that a flag will be recorded.
- Flag-off states EXPLAIN rather than vanish. A missing control is
  indistinguishable from a bug.
- The withdrawal screen shows the exact refund amount before confirming -
  computed from the policy, not described in prose.
```

**Prompt E — production hardening**

```
Read CLAUDE.md and this spec, Phase E.

Highest value first: CROSS-DRIVER CONTRACT TESTS. The mock and the SQL were
written by the same hand on the same day, so their agreement is not
evidence. Assert both drivers return identical error codes and HTTP statuses
for the same failure - that is what turns a mirror into a check.

Then: invoice gaplessness under CONCURRENT issuance (parallel, not
sequential). Rate limiting on all public and auth endpoints. Sentry per
environment with a correlation id in every log line. PostHog key wired, moat
funnel confirmed flowing. lint:gherkin and @regression in CI on every push.
Accessibility pass with axe plus a keyboard-only path through checkout.
docs/RUNBOOK.md.

Then tell me what I must do by hand, in order, including a Supabase plan
with PITR and a TESTED restore. An untested backup is a hope.
```

---

# Part 5 — Two decisions that are yours, not the code's

**The tax numbers.** Migration 021's rates are placeholders and the build status is right to flag them loudly. GST rate, SAC code, TDS section, TDS rate and the annual threshold all need a CA before `enableTaxOnInvoices` goes on. The *shape* is settled and effective-dated, so getting the numbers later costs nothing — but they are not something to guess.

**The vertical.** This has now been raised in four consecutive status documents without an answer. Your fixtures, your copy, your seeded identities and the mentors you will spend weekends recruiting all currently point at exam prep — because that is where the documents point, not because anyone chose. A ₹7,000 professional-topic group is roughly seventy ₹99 exam seats for the same operational effort.

Gap 1 in this document only exists because of that default: the payer-is-not-the-learner problem is acute for class-12 entrance exams and almost absent for working professionals. So the vertical decision is not downstream of the code — it changes what you build next.

Worth deciding before Phase B, not after.