# Sprint 5 (Revised) — Everything Remaining

**Supersedes the earlier `sprint5-spec.md`, which was written before migration 019 existed and is now substantially obsolete.**

Written against the build status of 1 August 2026: 19 migrations, 40 tables, 51 routes, 15,131 lines.

---

## Part 0 — What changed, and what this spec is now

The previous Sprint 5 asked for a money layer. **It exists.** Migration 019 delivers orders, events, refunds, payouts, invoice series, invoices and credit notes, with the constraints that matter already in place: gapless numbering by series-row lock rather than `max()+1`, idempotency as a unique constraint rather than a handler check, `platform_fee + mentor_amount = amount` as a CHECK, and a trigger that pattern-refuses bank account numbers and PAN.

Three things in that build are better than what I specced:

- **The mock aggregator signs its own webhooks.** Signature verification is genuinely exercised offline instead of stubbed. That is a materially stronger test posture than I asked for.
- **Two unit tests scan the source rather than restate a list** — error codes and mock flag seeds. Added after hand-maintained lists drifted twice. That is the correct response to that class of bug, and it should be the pattern for any future "these two things must stay in sync" problem.
- **The rejected-webhook idempotency fix.** Storing rejections under a prefixed non-colliding key closes a denial-of-payment hole that most implementations ship with.

**So the shape of the remaining work has inverted.** The gap is no longer backend. Eight features read *"built (no UI)"*, and two more have schema and RPCs with no app layer. The largest single body of remaining work is screens for things that already work.

This spec therefore covers **all** of it, in five phases.

---

## Part 1 — Honest assessment of what remains

| Category | Items | Character |
|---|---|---|
| **A. Blocked on you** | QA Supabase + migrations | One afternoon. Gates ~40 triggers, 71 policies, all 131 scenarios. |
| **B. Money gaps** | Disputes, tax config, reconciliation, chargebacks, payout failures | Genuinely missing. Reconciliation and chargebacks were absent from my own earlier spec — that was my omission. |
| **C. UI layer** | 8 features with APIs and no screens, 2 with no app layer | Largest volume. Ordinary work, no unknowns. |
| **D. Remaining features** | F4, F12, F19, F36, F38, F42, F43, F45 | Mostly flag-gated or lower value. |
| **E. Production hardening** | CI wiring, Sentry, rate limits, backups, accessibility audit | Small individually, blocking collectively. |

**One number worth sizing honestly: 106 pending Gherkin scenarios.** Writing step definitions for those is not a small task — realistically several weekends on its own. Prioritise by the regression register rather than working through files alphabetically.

---

## Part 2 — Phase A: the blocker (unchanged, and now larger)

Nothing else in this spec is provable until this happens. Forty triggers and seventy-one policies are currently intentions.

**Sequence:** create QA project → `exec_sql` helper + `environment_marker` → private buckets `verification-documents` and `session-materials` → apply 001–019 → observe which triggers actually fire → report differences from the mock.

Then step definitions, starting with the four rules carrying real exposure:

1. `verified_title` immutability
2. Serving-government acknowledgement
3. **Payment event idempotency** — including the rejected-webhook case from §11 of the build status
4. Invoice gaplessness under concurrent issuance

That fourth one deserves emphasis: gaplessness is easy to prove single-threaded and easy to break under concurrency. Test it with parallel issuance, not sequential.

---

## Part 3 — Phase B: completing the money layer

Five genuinely missing pieces. Two of them I failed to spec earlier.

### B1 — Disputes (F23) — migration 020

The build has abandonment flags and safety reports but no dispute workflow. Without it, a contested milestone either releases wrongly or sits forever.

```gherkin
Feature: Milestone disputes

  @p1 @smoke
  Scenario: A dispute holds only its own tranche
    Given a session of 3 milestones with tranche 1 already released
    When a majority of paid learners dispute milestone 2
    Then tranche 2 is held
    And tranche 1 is unaffected
    And milestone 3 cannot begin until the dispute resolves

  @p1
  Scenario: The dispute window is bounded
    Given milestone 2 was marked complete 72 hours ago with no dispute
    Then the tranche auto-releases
    And a dispute raised afterwards becomes a recovery case, not a hold

  @p1 @security
  Scenario: Separation of duties on resolution
    Given I am an admin who is also a party to the session
    When I attempt to resolve its dispute
    Then it is rejected with "SEPARATION_OF_DUTIES"

  @p1
  Scenario Outline: Resolution both ways
    When an admin resolves the dispute "<direction>" with a reason
    Then the outcome is "<result>"
    And the decision, reason and actor are recorded immutably

    Examples:
      | direction        | result                              |
      | for the mentor   | tranche released, session continues |
      | for the learners | tranche and balance refunded, session cancelled |

  @p2
  Scenario: Dispute rate is visible to admins
    Given a mentor has disputes on 3 of their last 10 sessions
    Then their dispute rate appears in the admin view
    And it is not shown publicly
```

### B2 — Tax configuration (F30 completion) — migration 021

Invoices exist but are not compliant without tax fields. **These are configuration, never literals** — the actual numbers need a CA.

```gherkin
Feature: Tax on invoices and payouts

  @p1 @legal
  Scenario: GST appears correctly on a learner invoice
    Given a GST rate is configured with a SAC code
    When an invoice is issued
    Then it shows taxable value, rate, tax amount and total
    And it carries the platform's registration details and SAC code
    And the tax amount is computed in integer paise

  @p1 @legal
  Scenario: TDS is deducted above the configured threshold
    Given a TDS section, rate and annual threshold are configured
    And a mentor's cumulative payouts have crossed the threshold
    When a payout is prepared
    Then TDS is deducted at the configured rate
    And the deduction is recorded against the mentor and the financial year
    And the statement shows gross, fee, TDS and net

  @p1 @legal
  Scenario: Below threshold, no deduction
    Given a mentor's cumulative payouts are below the threshold
    Then no TDS is deducted
    And the statement says so explicitly

  @p1
  Scenario: Tax config is never hardcoded
    Then GST rate, SAC code, TDS section, TDS rate and threshold all resolve
      from configuration
    And a unit test fails the build if any is a literal in application code

  @p2 @legal
  Scenario: Refunds reverse tax proportionally
    Given an invoice with tax was issued and a partial refund occurs
    Then the credit note reverses tax in proportion to the refunded amount
```

### B3 — Reconciliation — migration 021 *(my earlier omission)*

**Your `payment_orders` mirrors the aggregator's state. Mirrors drift.** A webhook is missed, a network call times out after the gateway succeeded, a manual refund happens in their dashboard. Without reconciliation you discover this months later, from a mentor asking where their money is.

```gherkin
Feature: Daily reconciliation with the aggregator

  @p1 @smoke
  Scenario: A daily job compares both ledgers
    Given orders exist in our database and at the aggregator
    When the reconciliation job runs for a date
    Then every order is compared on state and amount
    And matches are recorded as reconciled
    And mismatches create a discrepancy record

  @p1
  Scenario Outline: Discrepancy classes are distinguished
    Given "<situation>"
    Then a discrepancy of type "<type>" is raised for admin attention

    Examples:
      | situation                                          | type              |
      | aggregator shows captured, we show created         | missed_webhook    |
      | we show paid_held, aggregator has no such order    | phantom_order     |
      | amounts differ on the same order                   | amount_mismatch   |
      | aggregator shows refunded, we do not               | unrecorded_refund |

  @p1
  Scenario: Reconciliation never mutates money state automatically
    Given a discrepancy is found
    Then no order state is changed by the job
    And an admin must resolve it explicitly with a reason
    And the resolution is audited

  @p2
  Scenario: Unresolved discrepancies escalate
    Given a discrepancy is older than 48 hours
    Then it is escalated in the admin queue
    And an alert is raised
```

**Design rule:** the reconciliation job **reads and reports; it never writes money state.** An automated correction that gets the direction wrong turns a reporting problem into a financial one.

### B4 — Chargebacks and recovery — migration 020 *(my earlier omission)*

The scenario nobody plans for: a learner disputes with their **bank**, not with you, and money is clawed back *after* you already released it to the mentor. Somebody eats that loss. Decide who now, in code, rather than at 11pm during the first incident.

```gherkin
Feature: Chargebacks

  @p1
  Scenario: A chargeback on unreleased funds
    Given an order is paid_held and a chargeback arrives
    Then the order becomes "charged_back"
    And the seat is released
    And no payout is made

  @p1
  Scenario: A chargeback after release creates a recovery case
    Given tranche 1 was already released to the mentor
    When a chargeback arrives for that order
    Then a recovery case is opened against the mentor
    And the mentor is notified with the reason and evidence request
    And their payouts are held pending resolution
    And the platform's exposure is recorded

  @p1
  Scenario: Evidence is assembled automatically
    Given a chargeback arrives
    Then attendance records, the session state, the chat transcript reference
      and delivered materials are attached to the case
    And an admin can submit them as representment evidence

  @p2
  Scenario: Repeated chargebacks flag a learner
    Given a learner has 2 upheld chargebacks
    Then their account is flagged for review
    And further enrolments require admin approval
```

### B5 — Payout failures

```gherkin
Feature: Payouts that fail

  @p1
  Scenario: A failed payout is retried and surfaced
    Given a payout to a mentor fails at the aggregator
    Then the failure reason is recorded
    And the mentor is notified to check their linked account
    And the payout is retried on a bounded schedule
    And it appears in the admin queue after the final retry

  @p1
  Scenario: Funds are never lost on failure
    Given a payout failed
    Then the amount remains attributable to that mentor
    And it is included in the next successful batch
    And the ledger balances
```

---

## Part 4 — Phase C: the UI layer

The largest remaining volume, and the smallest risk. Ten features have working APIs and no screens.

| Feature | Screens needed |
|---|---|
| **F8 / F22 / F24 / F30** payments | checkout, order status, invoice list + download, mentor earnings and payout history, tranche timeline |
| **F25** scheduling | reschedule modal, participant accept/withdraw, change history |
| **F20** cancellation | cancel with reason, learner withdraw, outcome messaging |
| **F31** waitlist | join, position, offer with countdown, claim |
| **F33** safety | report modal, block control, admin report queue |
| **F35** materials | mentor upload, learner download, outstanding-deliverable indicator |
| **F47** DPDP | privacy notice + consent, export request, deletion request with retention explanation |
| **F28** payout onboarding | KYC redirect, status, blocked-state explanation |
| **F23** disputes | raise, track, admin resolution |
| **F40** admin console | one unified queue replacing four screens |

### Three UI rules that carry weight

**Money screens state the current position plainly.** A learner should never wonder whether they have paid. "₹999 held — released to your mentor after the session" beats a status badge reading `paid_held`.

**Every destructive action shows its consequence before confirming.** Cancelling a confirmed session should say how many learners are affected and that an abandonment flag will be recorded — *before* the button, not after.

**Flag-off states explain rather than vanish.** With `enablePayments` off, a paid session should say payments are not yet enabled, not silently omit the button. A missing control is indistinguishable from a bug.

---

## Part 5 — Phase D: remaining features

Ordered by value, not by number.

| Feature | Do it | Reasoning |
|---|---|---|
| **F43 certificates** | yes | Attendance data exists, so it's cheap. Indian learners value them, and a shared certificate is a free acquisition loop. |
| **F4 deep search** | yes | `/discover` has title search only. Fuzzy matching across tags, milestones and mentor bios was specced long ago and materially affects discovery. |
| **F38 pre-session questions** | yes | Cheap, and it keeps "will you cover X?" out of your DMs. |
| **F19 volume tiers** | schema only | Column exists; logic when you want it. Ratchet-down only. |
| **F42 referral rewards** | yes, discount codes only | Double-sided, shown before signup, never wallet cash — that keeps it clear of stored-value questions. |
| **F45 co-teaching** | schema only | `session_mentors` as a join table now; logic later. |
| **F36 recording access** | when video is embedded | Nothing to control while meeting links are external. |
| **F12 ranking transparency** | with F4 | "Why am I seeing this" ships with search. |
| **F10 engagement feed** | **still argue against** | Weakest evidence in the research, plus a counter-signal that compulsive app-checking works against your users' goal. Model the schema; leave the ranking engine unwritten. |

---

## Part 6 — Phase E: production hardening

### Not yet done, and each blocks a real deploy

| Item | Current state | Needed |
|---|---|---|
| **Backups** | not addressed | Prod on a plan with PITR, **and one tested restore**. An untested backup is a hope. |
| **Rate limiting** | OTP, invites, free campaigns only | All public and auth endpoints. Table below. |
| **Sentry** | not wired | Per-environment, correlation id in every log line |
| **PostHog** | logs to console | Key set; the moat funnel flowing |
| **CI** | `lint:gherkin` and `@regression` exist but unwired | Both on every push |
| **Contract tests** | none | mock and supabase return identical codes and statuses |
| **Accessibility** | never audited | One pass with axe; keyboard path through checkout |
| **Runbook** | absent | `docs/RUNBOOK.md`, eight scenarios |

### Rate limits

| Endpoint class | Limit |
|---|---|
| Auth (magic link, OTP) | 3/hour per identifier |
| Registration | 5/hour per IP |
| Campaign / session creation | 10/day per user |
| Invite generation | 50/day per user |
| Checkout | 10/hour per user |
| Public reads | 100/minute per IP |
| Webhooks | unlimited, signature-verified, deduped |

### Runbook scenarios

Webhook for an unknown order · gateway down at capture · payout fails after release · **chargeback after release** · reconciliation discrepancy over 48h · mentor no-show with learners waiting · flag store unreachable · migration fails halfway on prod · restore from backup.

Each: symptom, diagnosis, action, who to tell.

---

## Part 7 — Regression register additions

| Rule | Consequence | Test | Tier |
|---|---|---|---|
| **A rejected webhook must not consume the idempotency key** | denial of payment — a guessed event id blocks the real one forever | `payments.feature` | integration |
| Invoice numbers gapless under **concurrent** issuance | non-compliant books | `invoices.feature` | integration |
| Reconciliation never mutates money state | a reporting problem becomes a financial one | `reconciliation.feature` | integration |
| Chargeback after release opens recovery, never silently absorbs | unrecorded loss | `chargebacks.feature` | integration |
| Failed payout keeps funds attributable | lost money | `payouts.feature` | integration |
| Dispute holds only its own tranche | over- or under-payment | `disputes.feature` | integration |
| Tax values resolve from config, never literals | wrong tax at scale | `tax.test.ts` | unit |
| Admin party to a session cannot resolve its dispute | conflict of interest | `disputes.feature` | integration |

---

## Part 8 — Prompts

**Prompt A — the blocker**

```
Read CLAUDE.md and docs/ENVIRONMENTS.md.

No migration has ever executed against real Postgres. 40 triggers and 71
policies are intentions. Fix that.

1. Tell me exactly what to do by hand: project creation, env vars, the
   exec_sql helper, environment_marker, and BOTH private buckets
   (verification-documents, session-materials).
2. Once credentials are set: verify:migrations, then apply 001-019 to QA.
3. Report which triggers, policies and constraints actually fired, and
   anything that behaved differently from the mock.

Do not touch prod. Do not add features.
```

**Prompt B — step definitions, prioritised**

```
Read CLAUDE.md, tests/REGRESSION.md and the @pending scenarios.

106 pending scenarios is several weekends. Work by regression-register
priority, not alphabetically. Start with the four rules carrying real
exposure:

1. verified_title immutability
2. serving-government acknowledgement
3. payment event idempotency - INCLUDING the rejected-webhook case: a
   rejected webhook must not consume the idempotency key, or a guessed
   event id permanently blocks the real payment
4. invoice gaplessness under CONCURRENT issuance - test with parallel
   issuance, not sequential. Gaplessness is easy to prove single-threaded
   and easy to break under load.

Real QA Postgres only. Update REGRESSION.md as each rule moves to automated.
```

**Prompt C — completing the money layer**

```
Read CLAUDE.md and this spec, Part 3.

Five missing pieces. Two were absent from the earlier spec and matter more
than they look:

1. Disputes (migration 020) - hold only the disputed tranche, 72h auto-
   release window, separation of duties on resolution
2. Tax config (migration 021) - GST rate, SAC, TDS section/rate/threshold
   as CONFIGURATION with a comment that they need a CA's numbers. A unit
   test must fail the build if any is a literal.
3. RECONCILIATION - a daily job comparing our ledger with the aggregator's.
   Four discrepancy types. The job READS AND REPORTS; it must never mutate
   money state automatically. An automated correction in the wrong
   direction turns a reporting problem into a financial one.
4. CHARGEBACKS - money clawed back by a learner's bank AFTER release to the
   mentor. Opens a recovery case, holds their payouts, assembles attendance
   and delivery evidence automatically. Decide this in code now, not during
   the first incident.
5. Payout failures - bounded retry, mentor notified, funds stay attributable

Add all of these to tests/REGRESSION.md.
```

**Prompt D — the UI layer**

```
Read CLAUDE.md and this spec, Part 4.

Ten features have working APIs and no screens. This is the largest gap
between "built" and "usable". Build them in this order:

1. Payments: checkout, order status, invoices, mentor earnings, tranches
2. Scheduling and cancellation: reschedule, accept/withdraw, history
3. Waitlist: join, position, offer countdown, claim
4. Safety: report, block, admin queue
5. Materials: upload, download, outstanding-deliverable indicator
6. DPDP: consent, export, deletion with retention explanation
7. Payout onboarding: KYC redirect and status
8. Disputes: raise, track, resolve
9. Unified admin queue replacing the four separate screens

Three rules:
- Money screens state the position plainly. "₹999 held - released after the
  session" beats a badge reading paid_held.
- Destructive actions show their consequence BEFORE the button. Cancelling
  says how many learners are affected and that a flag will be recorded.
- Flag-off states EXPLAIN rather than vanish. A missing control is
  indistinguishable from a bug.
```

**Prompt E — remaining features**

```
Read CLAUDE.md and this spec, Part 5.

Build, in this order: certificates (F43 - attendance data already exists,
and a shared certificate is a free acquisition loop), deep search (F4 -
fuzzy across tags, milestones and mentor bios, with F12 "why am I seeing
this"), pre-session questions (F38), referral rewards (F42 - discount codes
only, never wallet cash).

Schema only, no logic: volume tiers (F19), co-teaching (F45 - session_mentors
as a join table so it stays additive).

Skip: F36 recording access until video is embedded. F10 engagement feed -
model the schema, leave the ranking engine unwritten. The research found the
weakest evidence for it plus a counter-signal that compulsive app-checking
works against the user's actual goal.
```

**Prompt F — production hardening**

```
Read CLAUDE.md and this spec, Part 6.

1. Rate limiting on all public and auth endpoints per the table
2. Sentry per environment with a correlation id in every log line
3. PostHog key wired; confirm the moat funnel events flow
4. Wire lint:gherkin and @regression into CI on every push
5. Cross-driver contract tests: identical codes and statuses
6. Accessibility pass with axe, plus a keyboard-only path through checkout
7. docs/RUNBOOK.md covering the nine scenarios listed, including chargeback
   after release and a reconciliation discrepancy over 48h

Then tell me what I must do by hand, in order, flagging anything that
blocks a production deploy. Include the Supabase plan with PITR and a
TESTED restore - an untested backup is a hope, not a backup.
```

---

## Part 9 — The go-live gate, unchanged

Everything ships. `enablePayments` stays off in production until a ₹1 test-mode transaction completes the full round trip — order, capture, hold, release, refund — with money never touching your account, plus the reconciliation job running clean for one day and a restore drill performed.

That is four checks. They are the difference between correct code and a payment system.

---

## One thing worth deciding while the code is being written

The build status has raised it three times now, so it deserves an answer rather than another mention: **a ₹7,000 professional-topic group is roughly seventy ₹99 exam seats for the same operational effort.**

The code supports either. But the *fixtures*, the copy, the first mentors you recruit and the first invites sent all point somewhere — and right now they point at exam prep because that is where the documents point, not because anyone decided. Worth choosing deliberately before the pilot, since it determines which mentors you spend your weekends recruiting.