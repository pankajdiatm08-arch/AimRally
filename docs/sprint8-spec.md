# Sprint 8 (Updated) — All Remaining Product Work

Written against the build status of 3 Aug 2026. Testing scope revised: **one end-to-end test, not 261 step definitions.**

**Twenty-nine buildable items across six phases.** After this, what remains is only work needing an account, a card, or a chartered accountant.

---

## Part 0 — The testing decision

### Keep the 261 scenarios. Stop treating them as pending work.

They are a **specification**, and a good one. Unexecuted, they still tell the next reader what every rule is meant to do. Retag them `@spec` rather than `@pending` so nobody plans a sprint around writing them, and leave them in the repository.

### Build exactly one end-to-end test — and make it this one

**A full paid pooled session with two learners, against real Postgres.**

Not the free lifecycle (already manually verified), not a checkout smoke test. This one, because a single pass exercises:

| Step | What it proves |
|---|---|
| Two learners register, one becomes a verified mentor | identity, role memberships, verification gate |
| Learner creates a pool, invites the second | campaign creation, invite chain |
| Second accepts, floor reached | pool arithmetic, `pool_reached_floor` |
| Mentor accepts | price lock trigger |
| **Both learners check out separately** | **two orders on one session** |
| Both captured | escrow, webhook idempotency, amount verification |
| Mentor marks attendance, completes | state transition trigger, attendance gate |
| **Payout released** | **the per-order bug from 020** |
| One learner rates, mentor cannot | attendance-gated rating, self-review refusal |
| Profile shows derived stats | trigger-derived reputation |
| Second learner withdraws from a later session | refund policy, computed quote |
| A session is left to lapse | F21 auto-refund from the sweep |

**That single test would have caught the `release_payout` bug** — the one that would have paid a mentor for one learner out of five. It is the highest-value test in the project.

**It must run against real Postgres.** On the mock it proves almost nothing new, because the mock is a mirror written by the same hand as the SQL. The whole point is to make 56 triggers and 108 policies execute at least once.

**Add a second, much smaller one if there is appetite:** the admin path — verification approval adds a role without replacing the learner one, serving-government refused without acknowledgement, and a scope refusal. Those are the two rules with real legal exposure.

---

## Part 1 — Blocked on you, not on code

| # | Item | Unblocks |
|---|---|---|
| **1** | **QA Supabase + migrations** | 56+ triggers, 108+ policies, the E2E test, F51's session issuance. **Everything.** |
| **2** | **Razorpay test credentials** | The two gateway stubs (F24, F28). No rupee moves end to end without it. |
| **3** | **A chartered accountant** | GST rate, SAC code, TDS section and rate, threshold |
| **4** | Sentry DSN | `deliver()` — one function |
| **5** | PostHog key | Nothing in code |
| **6** | Supabase plan with PITR + a tested restore | The only real backup gap |
| **7** | WhatsApp Business + DLT | Real delivery. Weeks of lead time. |

---

## Part 2 — Phase F: finish the UI (6 screens)

| # | Screen | Feature | Must show |
|---|---|---|---|
| F1 | Scheduling / reschedule | F25 | Both timezones, notice hours, **reschedules remaining against the cap of 2**, each participant's accept-or-withdraw state |
| F2 | Cancellation | F20 | **Before the button:** how many learners, what each is owed under their frozen policy, and that an abandonment flag will be recorded |
| F3 | Materials | F35 | Mentor upload against a declared deliverable; learner download by signed URL; **declared-but-undelivered listed as outstanding** |
| F4 | Multi-seat picker | F50 | Beneficiaries, per-seat and total, **all-or-nothing failure** — the API creates nothing if one seat is taken, so the screen must not imply partial success |
| F5 | Tranche timeline | F22 | The learner's view of the same ledger the mentor sees: released, held, disputed, per milestone |
| F6 | Admin per-item detail | F40 | Dispute, chargeback, recovery, discrepancy detail with the evidence assembled at intake, and the one or two available actions |

---

## Part 3 — Phase G: close the partials (8 items)

| # | Feature | What is missing |
|---|---|---|
| G1 | **F32** reviews & moderation | Report a review; admin hides pending review; **one** mentor reply, after which the review locks |
| G2 | **F34** overcommitment guard | Concurrent active-session limit rising with a clean delivery record; schedule-conflict rejection |
| G3 | **F37** mentor withdrawal | Distinct from cancellation. Before any milestone → full refunds and `withdrawn_before_start`, **not** an abandonment flag. **The pool survives** and returns to `open_to_mentors` |
| G4 | **F39** language filtering | Stored per session, not filterable. A real limitation in a Hindi-first market |
| G5 | **F41** fraud controls | Add: one verified identity per person across credentials; flag when the same document appears in a **different domain** application |
| G6 | **F36** recording | Table and RLS exist. Add upload, expiring attendee-only playback, mentor removal request |
| G7 | **F11** mentor demand feed | Unmet demand terms, suggested topics, at-risk sessions — in one place |
| G8 | **F13** search fallback | Wire the zero-result state to topic creation and to "request this session" |

**Deliberately not building:** F3 demo reels (the credential carries the trust), F9 anonymous personalisation (no evidence), F10 engagement signals (weakest evidence plus a counter-signal that compulsive app-checking works against a learner's goal — model the schema, leave the ranking engine unwritten).

---

## Part 4 — Phase H: the two schema-only features

### H1 — F19 volume tiers

```gherkin
Feature: Volume tiers

  @p1
  Scenario: Crossing a tier lowers the price for everyone
    Given tiers of 1000 up to 9 learners and 800 from 10
    And 9 learners have paid 1000
    When a 10th joins
    Then the effective price for all becomes 800
    And the 9 earlier payers are each credited 200

  @p1
  Scenario: Tiers ratchet down only
    Given the 800 tier was reached
    When a learner withdraws and the count falls to 9
    Then the price remains 800
    And no learner is asked for more than they committed

  @p1
  Scenario: The mentor's pot still grows
    When the group grows from 9 to 15 across the tier boundary
    Then the pooled value grows from 9000 to 12000

  @p2
  Scenario: Tier progress is visible before committing
    Given 8 learners and the next tier at 10
    Then I see "2 more learners unlocks 800 for everyone"
```

### H2 — F45 co-teaching — the one to be careful with

`session_co_mentors.share_bps` decides how a payout splits, so this means touching **`release_payout` — the function that already carried the per-session/per-order bug.**

```gherkin
Feature: Co-teaching

  @p1 @flag
  Scenario: Shares must total exactly 100 percent
    When shares are set to 6000 and 5000 basis points
    Then it is rejected with "SHARES_MUST_TOTAL_10000"

  @p1 @flag
  Scenario: A payout splits per order AND per share
    Given two co-mentors at 6000 and 4000 basis points
    And five learners have paid 600 each as five separate orders
    When payouts are released
    Then mentor A receives 60 percent of each of the five orders
    And mentor B receives 40 percent of each
    And the total released never exceeds what was captured
    And running the release again releases nothing further

  @p1 @flag
  Scenario: Both must be verified in the session's domain
    Given a co-mentor is not verified in that domain
    Then the session cannot be published

  @p2 @flag
  Scenario: Milestones are assigned, never shared by effort
    Then each milestone belongs to exactly one co-mentor

  @p3 @flag
  Scenario: Invisible when disabled
    Given the flag is off
    Then no co-teaching option appears and the table is never written
```

**The second scenario is the critical one** — same shape as the bug 020 fixed: multiple orders, split multiple ways, run twice.

---

## Part 5 — Phase I: gaps opened by migration 026

### I1 — Topic moderation

```gherkin
Feature: Topic moderation

  @p1 @smoke
  Scenario: Topics are usable immediately, reviewed after
    When a learner creates a topic
    Then it is immediately usable
    And it appears in the admin queue as unreviewed
    And creation was not blocked waiting for a human

  @p1 @safety
  Scenario: Blocking removes it everywhere but does not break running sessions
    When an admin blocks a topic with a reason
    Then it is absent from search, pickers and the feed
    And existing sessions carrying it keep running
    And followers are notified once that it was withdrawn

  @p1
  Scenario: Blocking is audited and reversible
    Then actor, reason and timestamp are recorded
    And unblocking is a separate audited action

  @p2 @safety
  Scenario: Repeat offenders go behind review
    Given a user has had 3 topics blocked in 30 days
    Then their topic creation requires review first
    And they are told why
```

### I2 — Topic merging

```gherkin
Feature: Topic merging

  @p1
  Scenario: Near-duplicates are offered at creation
    Given "c-pointers" exists
    When I type "pointers in C"
    Then the existing topic is shown first
    And accepting it is one tap
    And I may still create mine if genuinely different

  @p1
  Scenario: An admin merges duplicates
    When "pointers-in-c" is merged into "c-pointers" with a reason
    Then sessions, followers and learner interests move across
    And the old slug redirects rather than 404s
    And the merge is audited and reversible

  @p2
  Scenario: Merging never loses a follower
    Given 4 follow the source, 6 the target, 2 both
    Then the target has exactly 8 followers
```

### I3 — Follow a topic

You can follow a mentor but not a topic. With free-text topics this is the most natural learner request **and your cheapest supply-side intelligence** — a topic with 40 followers and no sessions is a recruitment target with a number attached.

```gherkin
Feature: Follow a topic

  @p1 @smoke
  Scenario: Following a topic with no sessions yet
    Given no session exists for "forward-deployment-engineering"
    When I follow it
    Then I am notified once when the first session publishes
    And the notification is feed-class and opt-out-able

  @p1
  Scenario: Unmet demand is visible
    Then the mentor demand feed lists topics by follower and session count
    And high-follower zero-session topics are highlighted
    And admins see the same list platform-wide

  @p2
  Scenario: Following survives a merge
    Given I follow a topic later merged into another
    Then I follow the survivor
    And I am not notified twice for one session
```

### I4 — Recurring series

Weekly answer-writing practice is the most common exam-prep pattern in India, and a mentor running it must currently create, price and fill twelve separate sessions.

```gherkin
Feature: Recurring series

  @p1
  Scenario: One definition creates a series
    When I publish 8 weekly sessions from one definition
    Then 8 sessions share a series id
    And each has its own date, capacity and enrolment
    And each is independently cancellable

  @p1
  Scenario: Enrol in the series or one session
    Then I may take the whole series or a single session
    And a series enrolment is one order covering every session
    And the refund policy applies per remaining session, not to the block

  @p1
  Scenario: Cancelling one does not cancel the series
    Given a series of 8 and session 3 is cancelled
    Then sessions 1, 2 and 4-8 are unaffected
    And series enrolments are refunded for session 3 only

  @p2
  Scenario: A series appears once in discovery
    Then search shows the series with cadence and next date
    And not eight near-identical rows
```

### I5 — The platform fee on a refund

Never specified. **Recommendation: non-delivery reverses the fee too** — you delivered nothing either, and keeping it is the same argument that made "non-refundable on cancellation" unacceptable. On a policy withdrawal, keeping it is defensible.

```gherkin
Feature: Platform fee on refund

  @p1 @legal
  Scenario: Non-delivery reverses the fee
    Given a session did not happen and a full refund is due
    Then the platform fee is also reversed
    And the credit note reverses the full amount charged

  @p1
  Scenario: A policy withdrawal follows configuration
    Given a tier grants 50 percent
    Then fee treatment follows the configured rule
    And the credit note matches what was actually returned

  @p1
  Scenario: The rule is configuration
    Then fee-on-refund resolves from config
    And a unit test fails the build if it appears as a literal
```

---

## Part 6 — Phase K: the first-run experience

**This is the blind spot.** Eight sprints, and every screen has only ever been seen with the mock's six richly-populated personas. **Nobody has seen this product empty.** Good fixtures hid it — the same way the mock panel hid that real sign-in had never worked.

A real deployment on day one has no sessions, no mentors, no reviews, and no topics with followers. Every screen renders that state, and none was designed for it.

### K1 — Learner first run

```gherkin
Feature: A new learner's first minutes

  @p1 @smoke
  Scenario: Discovery with nothing to discover
    Given a fresh deployment with no published sessions
    When a new learner opens discovery
    Then they are not shown an empty grid
    And they are offered the two things that work with zero supply:
      creating a demand pool, and following a topic
    And the copy explains that mentors are being onboarded

  @p1
  Scenario: Interests with no matching sessions
    Given I chose BPSC and nothing exists for it
    Then I am told so plainly
    And offered to create a pool or follow the topic
    And I am not shown unrelated sessions as filler

  @p2
  Scenario: The first meaningful action is one tap from arrival
    Then creating a pool or following a topic is reachable from discovery
      without navigating a menu
```

### K2 — Mentor activation

Supply is the scarce side, and a newly verified mentor currently lands on `/mentor` with no guidance about what to do next.

```gherkin
Feature: A newly verified mentor knows what to do

  @p1 @smoke
  Scenario: An activation checklist on approval
    Given my verification was just approved
    When I open my mentor dashboard
    Then I see a checklist: add a profile link, publish a free session,
      set a refund tier, complete payout onboarding
    And each item states why it matters and what it unlocks
    And completed items are marked done

  @p1
  Scenario: Free-first is the recommended path
    Then publishing a free session is presented as the first step
    And it explains that free sessions build the reputation paid ones need
    And payout onboarding is marked as needed only for paid sessions

  @p2
  Scenario: Unmet demand is surfaced at activation
    Given topics in my domain have followers and no sessions
    Then they appear on the checklist as suggestions
    And each shows its follower count
```

### K3 — Mentor reminders

Reminders go to learners. **The mentor gets none** — and mentor no-show is the single worst reputational event on the platform, carrying an abandonment flag and full refunds.

```gherkin
Feature: Mentor session reminders

  @p1 @smoke
  Scenario: The mentor is reminded too
    Given I am the mentor of a session starting in 24 hours
    When the sweep runs
    Then I receive a reminder
    And the 1-hour reminder includes the joining link and the headcount

  @p1
  Scenario: The reminder is transactional
    Then it cannot be switched off
    And it is not feed-class

  @p2
  Scenario: An unstarted session is escalated
    Given my session started 10 minutes ago and I have not joined
    And at least one learner has
    Then I receive an urgent alert before the no-show grace period expires
```

That last scenario is worth more than it looks: fifteen minutes of grace and one alert may be the difference between a session running and an abandonment flag plus five refunds.

### K4 — When a mentor is suspended mid-flight

Three upheld reports suspends a mentor and "existing sessions are flagged for admin decision" — but what the affected learners see is undefined.

```gherkin
Feature: A suspended mentor's learners

  @p1 @safety
  Scenario: Learners are told and given options
    Given a mentor is suspended with a confirmed upcoming session
    Then enrolled learners are notified without disclosing the reason
    And they are offered a full refund or to wait for a decision
    And the session is flagged for admin decision, not silently cancelled

  @p1 @safety
  Scenario: A suspended mentor cannot publish or accept
    Then publishing, accepting a pool and confirming are all refused
    And existing completed sessions and their reputation are untouched

  @p2 @safety
  Scenario: An admin decides per session
    Then an admin may cancel with full refunds or reassign to a backup mentor
    And the timeline is preserved on reassignment
```

---

## Part 7 — Phase J: finish hardening

| # | Item | State | Needed |
|---|---|---|---|
| J1 | **Rate limiting** | in-process only | Shared store. **Behind multiple Render instances, in-process is close to no limiting.** Postgres is already there — a table plus a window query needs no new vendor |
| J2 | **`docs:verify`** | does not exist | Counts from the tree, fails on drift. The status document is the last hand-maintained list in the project |
| J3 | **Accessibility** | never audited, four rounds | Axe pass, keyboard path through checkout, fix findings |
| J4 | **The one E2E test** | none | Part 0. Against real Postgres |
| J5 | Invoice gaplessness | untested concurrently | Parallel issuance |

---

## Part 8 — Prompts

**Prompt A — testing scope + drift**

```
Read CLAUDE.md and docs/sprint8-spec.md Part 0.

Two changes to how testing is scoped:

1. Retag the 261 @pending Gherkin scenarios as @spec. They are a
   specification, not a backlog - nobody should plan a sprint around
   writing step definitions for them. Keep them in the repo.

2. Build exactly ONE end-to-end test: a full paid pooled session with two
   learners, AGAINST REAL POSTGRES. The step list is in Part 0. It must
   exercise TWO SEPARATE ORDERS on one session and release the payout,
   because that is the shape of the release_payout bug 020 fixed - a mentor
   paid for one learner out of five. On the mock this test proves almost
   nothing; the point is making 56 triggers and 108 policies execute once.

Then fix the six document discrepancies (one UNDERSTATES completed work -
F21 still shows partial when 027 wired it, and a §12 paragraph is
duplicated verbatim), and build npm run docs:verify so this stops
recurring. Four unit tests already scan the source for the same reason.
```

**Prompt B — finish the UI**

```
Read CLAUDE.md and docs/sprint8-spec.md Part 2.

Six screens over working APIs: scheduling/reschedule, cancellation,
materials, multi-seat picker, tranche timeline, admin per-item detail.

Specifics:
- Cancellation shows BEFORE the button: how many learners are affected and
  what each is owed under their frozen policy
- Multi-seat is all-or-nothing; the API creates nothing if one seat is
  taken, so do not imply partial success
- Materials lists declared-but-undelivered as OUTSTANDING - that is what
  makes a dispute answerable later
- Reschedule shows remaining reschedules against the cap of 2

Four rules: plain-language money states, consequence before the button,
flag-off explains rather than vanishes, a refusal names the missing
permission.
```

**Prompt C — close the partials**

```
Read CLAUDE.md and docs/sprint8-spec.md Part 3.

Build G1-G8: F32 review moderation (one mentor reply, then the review
locks) · F34 overcommitment (concurrent limit rising with a clean record,
schedule-conflict rejection) · F37 mentor withdrawal (distinct from
cancellation: withdrawn_before_start is NOT an abandonment flag, and THE
POOL SURVIVES, returning to open_to_mentors) · F39 language filtering ·
F41 one verified identity per person plus a flag when the same document
appears in a different domain application · F36 recording upload and
expiring attendee-only playback · F11 mentor demand feed · F13 zero-result
wired to topic creation and "request this session".

Do NOT build F3 demo reels, F9 anonymous personalisation, or F10
engagement signals. Reasons in the spec.
```

**Prompt D — volume tiers and co-teaching**

```
Read CLAUDE.md and docs/sprint8-spec.md Part 4.

F19 volume tiers: published ladder, RATCHET DOWN ONLY, everyone lands on
the lowest achieved tier with the difference credited to earlier payers.

F45 co-teaching needs care: share_bps decides how a payout splits, so this
means touching release_payout - THE FUNCTION THAT ALREADY CARRIED THE
PER-SESSION/PER-ORDER BUG.

The critical test must exercise that same shape: two co-mentors at
6000/4000 basis points, FIVE separate learner orders, release run TWICE.
Each gets their share of each order, the total never exceeds what was
captured, the second run releases nothing. Shares must total exactly 10000.
Both co-mentors verified in the session's domain.
```

**Prompt E — topics: moderation, merging, following**

```
Read CLAUDE.md and docs/sprint8-spec.md Part 5, I1-I3.

Migration 026 let anyone create any topic with no admin in the loop. Right
call; three gaps followed.

I1: topics are IMMEDIATELY USABLE and reviewed after - gating creation on a
human kills what 026 exists to enable. Blocking removes them from search,
pickers and feed while existing sessions keep running. 3 blocks in 30 days
puts that account behind review.

I2: near-duplicates offered at creation ("pointers in C" offers
"c-pointers" first, one tap). Admin merge moves sessions, followers and
interests; old slug redirects rather than 404s; 4 plus 6 with 2 overlapping
is exactly 8 followers afterwards.

I3: follow a TOPIC, not just a mentor. With free text this is the most
natural learner request AND the cheapest supply-side intelligence we have -
a topic with 40 followers and no sessions is a recruitment target with a
number on it. Feed-class, opt-out-able, surfaced in the mentor demand feed.
```

**Prompt F — series and fee-on-refund**

```
Read CLAUDE.md and docs/sprint8-spec.md Part 5, I4 and I5.

I4 recurring series. WEEKLY ANSWER-WRITING PRACTICE IS THE MOST COMMON
EXAM-PREP PATTERN IN INDIA and a mentor must currently create, price and
fill twelve separate sessions.

One definition creates N sessions sharing a series id, each independently
dated, enrollable and cancellable. A learner takes the series or one
session; a series enrolment is one order covering all, and the refund
policy applies PER REMAINING SESSION. Cancelling session 3 refunds session
3 only. Discovery shows the series ONCE with cadence and next date - eight
identical cards is how a good feature ruins a search page.

I5: does the platform keep its fee on a refund? Never specified.
Recommendation: NON-DELIVERY reverses the fee too - we delivered nothing
either, and keeping it is the same argument that made "non-refundable on
cancellation" unacceptable. Policy withdrawal keeping it is defensible.
Either way it is CONFIG, a test fails the build on a literal, and the
credit note must match what was actually returned.
```

**Prompt G — the first-run experience**

```
Read CLAUDE.md and docs/sprint8-spec.md Part 6.

THIS IS A BLIND SPOT. Eight sprints, and every screen has only ever been
seen with the mock's six richly-populated personas. NOBODY HAS SEEN THIS
PRODUCT EMPTY. Good fixtures hid it, the same way the mock panel hid that
real sign-in had never worked.

A real deployment on day one has no sessions, no mentors, no reviews, no
topics with followers.

K1 learner first run: discovery with nothing to discover must offer the two
things that work with ZERO SUPPLY - create a demand pool, follow a topic -
and say mentors are being onboarded. Never an empty grid, never unrelated
sessions as filler.

K2 mentor activation: a newly verified mentor lands on /mentor with no
guidance. Supply is our scarce side. Add a checklist - profile link, free
session, refund tier, payout onboarding - each stating why it matters.
Free-first is the recommended path because free sessions build the
reputation paid ones need.

K3 mentor reminders: reminders go to learners and THE MENTOR GETS NONE,
while mentor no-show is the worst reputational event on the platform. Add
24h and 1h mentor reminders as TRANSACTIONAL, plus an urgent alert if the
session has started and they have not joined - that alert may be the
difference between a session running and five refunds plus an abandonment
flag.

K4 suspended mentor: three upheld reports suspends them and what the
affected learners see is undefined. Notify without disclosing the reason,
offer a full refund or to wait, flag for admin decision rather than
silently cancelling.

Then run the app against an EMPTY database and walk every page.
```

**Prompt H — finish hardening**

```
Read CLAUDE.md and docs/sprint8-spec.md Part 7.

J1 RATE LIMITING IS IN-PROCESS ONLY - it resets on deploy and does not span
Render instances, which behind multiple instances is close to no limiting.
Move it to Postgres: a table plus a window query, no new vendor.

J2 docs:verify - count from the tree, fail on drift, wire into CI.
J3 Accessibility - axe pass, keyboard path through checkout, fix findings.
   F44 has been "partial, never audited" for four rounds.
J5 Invoice gaplessness under CONCURRENT issuance.

Then give me ONE list of everything still blocked on me rather than on
code. Nothing else should be on it when you are done.
```

---

## Part 9 — After Sprint 8

**The code is finished.** Twenty-nine items, every feature in the 53-item list except the three deliberately skipped.

What remains is the seven items in Part 1 — and one thing that is not a task.

**Nobody has used it.** One stranger paid ₹99 in July. The invite-to-unlock mechanic that this entire architecture is shaped around — the reason topics, follows, pooling and series all exist — has never been tried with a person who is not in this conversation.

I have said that before and will not labour it. But **Part 6 exists because of it**: a blind spot that survived eight sprints and 29,000 lines, and would have been caught in the first ten minutes by one real user opening an empty deployment. That is the specific, concrete cost of building without contact — worth knowing what it actually looks like rather than hearing it as a general warning.

**And the vertical.** Eight consecutive documents. Three items in this spec exist only because the default is exam prep — payer-isn't-learner, recurring series, Hindi-first filtering. All right for BPSC and BHU, largely irrelevant to a ₹7,000 professional group. The code will support either. Your weekends will not.