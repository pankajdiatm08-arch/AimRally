# Sprint 7 — The UI Layer, Remaining Gaps & Production

Written against the build status of 2 Aug 2026: 25 migrations, 60 tables, 22,765 lines, all of Sprint 6 Phase B complete.

---

## Part 0 — Document drift to fix first

The status document is now describing an older codebase in four places. Worth ten minutes, because these numbers are what everyone plans against.

| Location | Says | Actually |
|---|---|---|
| §6 header | 24 built / 14 partial / 9 not started | Not recounted since Sprint 6 Phase B. F46 still reads "no page" but `/progress` exists. |
| §7 | "19 pages", list omits `/progress` | §1 says 20 |
| §8 | "50 tables" seeded | §1 says 60 |
| §9 | REGRESSION.md registers 105 rules | §1 says 145 |
| §14.5 | Recommends building Sprint 6 (refund policy 022, payer≠learner 023, scopes 024) | **All three are done**, with 023 and 024 swapped |

**Also:** the six Sprint 6 Phase B items have no feature numbers. They are real capabilities that will otherwise vanish from every coverage count. Suggest **F48 refund policies · F49 admin scopes · F50 payer & multi-seat · F51 account recovery · F52 follow a mentor**, with F46 marked built.

---

## Part 1 — Phase A: still the gate, now larger

**49 triggers and 93 policies remain unexecuted.** 240 Gherkin scenarios cannot run. Every rule in §4 of the status document is an intention.

Unchanged from §15, plus one addition the switchover audit surfaced: **add `<domain>/auth/callback` to the Supabase redirect allowlist** while in the dashboard, or the magic link bounces — and that path has never been exercised against a real project.

---

## Part 2 — Phase C: the UI layer

Thirteen features with working APIs and no screens. **Organise this by journey, not by feature** — a feature list of thirteen is a shopping list, three journeys is a plan, and each journey is independently demonstrable when it lands.

### Journey 1 — A learner pays, attends, and can get their money back

*Screens: checkout · order status · invoice list and download · withdrawal · pay-for-me · multi-seat*

| Screen | Must show |
|---|---|
| **Checkout** | Price, what is included, the refund policy tier **with its schedule**, and an explicit acknowledgement. The order records the acknowledged policy version. |
| **Order status** | Where the money is, in plain words. "₹999 held — released to your mentor after the session" beats a badge reading `paid_held`. |
| **Withdrawal** | The **computed refund figure before the confirm button**. `quoteRefund` already returns the amount and a plain-language basis; render both. Never describe a policy in prose where a number is available. |
| **Invoices** | List, download, and credit notes shown against their original invoice rather than as separate rows. |
| **Pay-for-me** | The unauthenticated view shows session, price and learner display name — nothing else. Sign-in required to pay. |
| **Multi-seat** | Choose beneficiaries, see per-seat and total, and a clear failure if any seat is already paid for — the API creates nothing in that case, so the screen must not imply partial success. |

### Journey 2 — A mentor gets paid

*Screens: payout onboarding · earnings · payout history · tranche timeline · refund tier selector*

| Screen | Must show |
|---|---|
| **Payout onboarding** | KYC redirect, current status, and precisely what is blocked while it is pending — paid sessions, not free ones. |
| **Earnings** | Gross, platform fee, TDS if deducted, net. Per session and cumulative. |
| **Payout history** | Paid, pending, failed with its retry state, and `exhausted` ones surfaced rather than buried. |
| **Tranche timeline** | Which milestones released, which are held, which are disputed — the mentor's view of the same ledger the learner sees. |
| **Refund tier selector** | The three tiers with their schedules, which are allowed for this mentor, and why one is unavailable if an override applies. `TIER_NOT_ALLOWED` must render as an explanation, not a dead control. |

### Journey 3 — An admin operates the platform

*One unified queue (F40), replacing four separate screens*

Verifications · profile links · disputes · chargebacks and recovery cases · reconciliation discrepancies · safety reports · account recovery requests.

**Scope-aware:** a `verification`-only admin sees the verification queue and not the finance one. `SCOPE_REQUIRED` renders as "you do not have finance access" — the whole reason that code is distinct from `FORBIDDEN`.

**Every queue item shows:** what it is, who is waiting, how long, and the one or two actions available. Sorted by age, oldest first, because the oldest thing is nearly always the one hurting someone.

### Shared screens

Scheduling and reschedule · cancellation · waitlist join and offer claim · safety report and block · materials upload and download · DPDP consent, export and deletion · follow button.

### Four rules for all of it

1. **Money screens state the position plainly.** No raw state names in front of a learner.
2. **Destructive actions show their consequence before the button.** Cancelling says how many learners are affected and that an abandonment flag will be recorded.
3. **Flag-off states explain rather than vanish.** With `enableRefundPolicies` off the API already returns tiers with `allowed: false` — render them greyed with the reason, not absent.
4. **A refused action explains which permission is missing.** Never a bare 403.

---

## Part 3 — Gaps found in this pass

Three, and the first is the one that will bite soonest.

### G1 — A mentor can only ever be verified in one domain

`mentor_profiles` carries a single `domain` and a single immutable `verified_title`. There is no path for someone qualified in two things.

That is not an edge case for your market. A BPSC qualifier who also cleared CUET; an SDET who is also a BHU postgraduate; the person in your own research who cleared prelims twice in different services. And it collides directly with the vertical question — a mentor who wants to move from exam prep into the professional tier currently cannot.

`verified_title` immutability is correct and should stay. The fix is that a mentor holds **verified credentials**, plural, one per domain.

```gherkin
Feature: Multiple verified credentials

  @p1 @smoke
  Scenario: A verified mentor applies in a second domain
    Given I am verified as "BPSC 2024 Mains Qualifier" in "bpsc"
    When I submit verification for "cuet"
    Then a second submission is created
    And my existing credential is unaffected
    And I may continue publishing in "bpsc" while it is reviewed

  @p1
  Scenario: Each credential is immutable in its own right
    Given I hold verified credentials in "bpsc" and "cuet"
    When an admin re-approves the cuet one with a different title
    Then both original titles survive unchanged

  @p1
  Scenario: Publishing is gated per domain
    Given I am verified in "bpsc" only
    When I publish a session in "cuet"
    Then it is refused with "NOT_VERIFIED_IN_DOMAIN"

  @p2
  Scenario: The public profile shows every credential
    Then each verified title appears with its domain
    And a pending application is not shown publicly

  @p2
  Scenario: One open application per domain, not per person
    Given I have an open application in "cuet"
    When I apply again in "cuet"
    Then it is refused
    But an application in "tech" is allowed
```

**Migration 026:** `mentor_credentials (user_id, domain, verified_title, evidence_class, approved_by, approved_at)`. Existing rows migrate across; `mentor_profiles.verified_title` stays as the primary for display compatibility.

### G2 — A mentor cannot get an earnings statement

`tds_ledger` records deductions per payout and there is no annual summary. Every mentor filing a return needs gross earnings, TDS deducted and the platform's TAN for the financial year. Asking them to add up payout emails is the kind of friction that loses a good mentor quietly.

```gherkin
Feature: Annual earnings statement

  @p1
  Scenario: A mentor downloads a financial-year statement
    Given I received payouts across a financial year
    When I request the statement for that year
    Then it shows gross, platform fees, TDS deducted and net
    And it lists each payout with its date and session
    And it carries the platform's registration and TAN details

  @p1
  Scenario: The statement matches the ledger exactly
    Then the total TDS equals the sum of tds_ledger rows for that mentor and year
    And a discrepancy raises rather than rendering

  @p2
  Scenario: Only the mentor and finance admins can read it
    When another mentor requests my statement
    Then it is refused
```

### G3 — Deleting an account with money in flight

DPDP deletion and financial retention are both specified, and their **interaction** is not. What happens when a learner requests deletion while holding a `paid_held` order, or a mentor does while a payout is pending or a recovery case is open?

```gherkin
Feature: Deletion while money is in flight

  @p1 @legal
  Scenario: A learner with held funds
    Given I have an order in "paid_held"
    When I request deletion
    Then the request is accepted but queued, not executed
    And I am told which obligations must settle first
    And the session either runs or is refunded before deletion proceeds

  @p1 @legal
  Scenario: A mentor with a pending payout
    Given I have an unpaid payout or an open recovery case
    When I request deletion
    Then it is queued
    And my payout details survive until settlement
    And I am told exactly what is outstanding and why

  @p1 @legal
  Scenario: Deletion proceeds once money is settled
    Given a queued deletion and all obligations closed
    When the retention job runs
    Then identifiers and documents are deleted
    And reviews and safety reports are anonymised
    And invoices and the TDS ledger are retained with the reason disclosed

  @p2 @legal
  Scenario: A queued deletion is visible to the user
    Then I can see my request is queued, what is blocking it, and a
      realistic settlement date
```

**A queued deletion is not a refused one** — the distinction matters both legally and for trust. Say "queued until your held payment settles, roughly the 14th", never "cannot delete".

---

## Part 4 — Phase D: remaining features

| Do now | Why |
|---|---|
| **F43 certificates** | Attendance data exists; a shared certificate is a free acquisition loop |
| **F4 deep search + F12 ranking transparency** | `/discover` is title-only; fuzzy match across tags, milestones and bios was specced long ago |
| **F38 pre-session questions** | Cheap, and keeps "will you cover X?" out of your DMs |
| **F42 referral rewards** | Discount codes only, double-sided, shown before signup. Never wallet cash. |
| **F28 KYC onboarding flow** | Journey 2 needs it |
| **F21 auto-refund wiring** | `not_held` and `mentor_no_show` exist and do not yet trigger the refund they mandate |
| **F32 moderation queue** | Journey 3 absorbs it |
| **F37 mentor withdrawal** | Distinct from cancellation: different penalty, pool preserved |
| **F39 language filtering** | Stored per session, not filterable — a real limitation for a Hindi-first market |

| Schema only | Skip for now |
|---|---|
| F19 volume tiers | F36 recording access — nothing to control while links are external |
| F45 co-teaching (`session_mentors` join table) | F10 ranking engine — weakest evidence, model the schema only |
| | F3 demo reels — the credential half is what matters |

**F21 deserves emphasis:** the session states exist, the refund rules exist, and nothing connects them. A mentor no-show today records the flag and does not refund anyone. That is the gap between a policy and a product.

---

## Part 5 — Phase E: production hardening

Unchanged and still outstanding. In value order:

1. **Cross-driver contract tests.** Still the highest-value gap: the mock and the SQL were written by the same hand on the same day, so their agreement is not evidence.
2. **Invoice gaplessness under concurrent issuance.** Parallel, not sequential.
3. **Sentry**, per environment, correlation id in every log line.
4. **PostHog key**, and confirm the moat funnel flows.
5. **CI:** `lint:gherkin`, `@regression`, and `preflight` as a deploy gate.
6. **Rate limiting** beyond OTP, invites and free campaigns.
7. **Backups with a tested restore.**
8. **Accessibility audit** — axe pass plus a keyboard-only path through checkout.
9. **`docs/RUNBOOK.md`** — including chargeback after release, and a reconciliation discrepancy over 48 hours.

**The half-built item:** issuing a Supabase session after phone recovery needs `auth.admin.generateLink` and cannot be written blind. It resolves the moment QA exists. Right now the route says so in its response, which is the correct behaviour for something honestly incomplete.

---

## Part 6 — Prompts

**Prompt A — document drift + feature numbers**

```
Read CLAUDE.md and docs/sprint7-spec.md Part 0.

The status document has drifted from the code in five places. Fix it:

1. Recount §6 against the working tree. F46 says "no page" but /progress
   exists. Several F-numbers changed with Sprint 6 Phase B.
2. §7 says 19 pages; §1 says 20. The list omits /progress.
3. §8 says 50 mock tables; §1 says 60.
4. §9 says REGRESSION.md has 105 rules; §1 says 145.
5. §14.5 recommends building Sprint 6 items that are already done, with
   the migration numbers swapped.

Then give the six Sprint 6 Phase B capabilities feature numbers - suggest
F48 refund policies, F49 admin scopes, F50 payer & multi-seat, F51 account
recovery, F52 follow a mentor - and add them to the coverage table. Right
now they are real capabilities invisible to every count.
```

**Prompt B — Journey 1: the learner pays**

```
Read CLAUDE.md and docs/sprint7-spec.md Part 2, Journey 1.

Build the learner money journey: checkout, order status, invoices,
withdrawal, pay-for-me, multi-seat.

Four rules:
- Money screens state the position PLAINLY. "₹999 held - released to your
  mentor after the session", never a badge reading paid_held.
- The withdrawal screen shows the COMPUTED refund before the confirm
  button. quoteRefund already returns the amount and a plain-language
  basis - render both. Never describe a policy where a number is available.
- Checkout shows the refund tier WITH its schedule and records the
  acknowledged version on the order.
- Multi-seat: if any seat is already paid for the API creates NOTHING, so
  the screen must not imply partial success.

The pay-for-me view shows session, price and learner display name to an
unauthenticated caller and nothing else.
```

**Prompt C — Journey 2: the mentor gets paid**

```
Read CLAUDE.md and docs/sprint7-spec.md Part 2, Journey 2, and Part 3 G2.

Build the mentor money journey: payout onboarding and KYC status, earnings,
payout history, tranche timeline, refund tier selector.

Then G2 - the annual earnings statement. tds_ledger records deductions per
payout with no annual summary. Every mentor filing a return needs gross,
TDS and our TAN for the financial year. The statement total must equal the
sum of tds_ledger rows for that mentor and year, and a discrepancy must
raise rather than render.

The tier selector must render TIER_NOT_ALLOWED as an explanation, not a
dead control - a mentor capped by an override should see why.

Payout history must surface "exhausted" retries rather than burying them.
```

**Prompt D — Journey 3: the admin console**

```
Read CLAUDE.md and docs/sprint7-spec.md Part 2, Journey 3.

Build ONE unified admin queue (F40) replacing the four separate screens:
verifications, profile links, disputes, chargebacks and recovery,
reconciliation discrepancies, safety reports, account recovery requests.

It must be SCOPE-AWARE. A verification-only admin sees the verification
queue and not the finance one, and SCOPE_REQUIRED renders as "you do not
have finance access" - that is the entire reason the code is distinct from
FORBIDDEN.

Every item shows what it is, who is waiting, how long, and the one or two
available actions. Sort by age, oldest first: the oldest item is nearly
always the one hurting someone.

Also fold in the F32 moderation queue rather than building it separately.
```

**Prompt E — multi-domain mentors and deletion-with-money**

```
Read CLAUDE.md and docs/sprint7-spec.md Part 3, G1 and G3.

G1: mentor_profiles carries ONE domain and ONE immutable verified_title, so
a mentor can only ever be verified in one thing. A BPSC qualifier who also
cleared CUET, or an SDET who is also a BHU postgraduate, has no path - and
neither does a mentor moving from exam prep into the professional tier.

Migration 026: mentor_credentials, one row per domain. verified_title
immutability stays and applies per credential. Publishing is gated per
domain (NOT_VERIFIED_IN_DOMAIN). One open application per DOMAIN, not per
person.

G3: DPDP deletion and financial retention are both specified and their
interaction is not. A learner requesting deletion while holding a paid_held
order, or a mentor with a pending payout or open recovery case, must have
the request QUEUED - not refused - with a clear statement of what must
settle first and a realistic date. "Queued until your held payment settles,
roughly the 14th" - never "cannot delete".
```

**Prompt F — remaining features**

```
Read CLAUDE.md and docs/sprint7-spec.md Part 4.

Build: F43 certificates, F4 deep search with F12 ranking transparency,
F38 pre-session questions, F42 referral rewards (discount codes only, never
wallet cash), F28 KYC onboarding flow, F37 mentor withdrawal as distinct
from cancellation, F39 language filtering.

F21 first, and it deserves emphasis: not_held and mentor_no_show already
exist as session states, the refund rules already exist, and NOTHING
CONNECTS THEM. A mentor no-show today records the flag and refunds nobody.
That is the gap between a policy and a product, and it is a promise we
currently break.

Schema only: F19 volume tiers, F45 co-teaching (session_mentors as a join
table so it stays additive).

Skip: F36 recording access until video is embedded; F10's ranking engine -
model the schema, leave it unwritten.
```

**Prompt G — production hardening**

```
Read CLAUDE.md and docs/sprint7-spec.md Part 5.

In value order:
1. Cross-driver contract tests - still the highest-value gap. The mock and
   the SQL were written by the same hand on the same day, so their
   agreement is not evidence. Assert identical codes and statuses.
2. Invoice gaplessness under CONCURRENT issuance - parallel, not sequential
3. Sentry per environment, correlation id in every log line
4. PostHog key wired, moat funnel confirmed flowing
5. CI: lint:gherkin, @regression, and preflight as a deploy gate
6. Rate limiting beyond OTP, invites and free campaigns
7. Accessibility: axe pass plus a keyboard-only path through checkout
8. docs/RUNBOOK.md including chargeback after release and a reconciliation
   discrepancy over 48 hours

Then tell me what I must do by hand, including a Supabase plan with PITR
and a TESTED restore.
```

---

## Part 7 — What is actually left after this

If Sprint 7 lands, the remaining list is short and each item is blocked on something outside the code:

- **Real tax numbers** — needs a CA
- **Live gateway verification** — needs a Razorpay account and ₹1 test-mode transactions
- **WhatsApp and DLT approval** — needs applications submitted and waiting
- **The restore drill** — needs a paid Supabase plan
- **The vertical decision** — needs you

That last one has now appeared in six consecutive status documents. It is worth noting *why* it keeps surfacing: it is not an oversight, it is that the code has been deliberately built to support either, so nothing has forced the choice. But G1 in this spec exists precisely because a mentor cannot currently move between verticals — and the moment you recruit your first ten mentors, you will have chosen, whether deliberately or not.