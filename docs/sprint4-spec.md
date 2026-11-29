# Sprint 4 — Make the Free Pilot Safe to Run With Real Humans

Written against the canonical build status of 1 August 2026.

---

## Part 0 — The strategic call, made explicitly

The build status offers two directions. Here is the recommendation and the reasoning, because this is the decision that matters most in the whole project.

### Take the pilot path. Do not build payments yet.

**Three reasons:**

**1. The thing you don't know is not "can we take money" — it's "will learners invite peers."** That is the moat. Every other assumption in this business has external evidence behind it; that one has none. And it is testable **free**, which removes price as a confounding variable. If learners won't invite peers to unlock a *free* session with a verified qualifier, they certainly won't for a paid one — and you would know in weeks rather than after building an escrow system.

**2. The free lifecycle already works end to end.** Publish → invite → enrol → attend → complete → review → reputation. That is a pilotable product *today*, at ₹0 running cost. Payments would add months and require a licensed-aggregator relationship, GST registration, TDS handling and invoice sequencing before a single learner benefits.

**3. Building payments before proving demand is the exact failure mode in your own research.** The edtech graveyard is full of companies with excellent infrastructure and no validated demand.

**What that means for Sprint 4:** the theme is not "more features." It is **operational safety** — the things that break when real strangers, real calendars and real mishaps enter the system, plus the instrumentation to actually learn something from the pilot.

### One thing the build status underweights

**You now store government IDs and verified phone numbers.** That crosses a line: DPDP obligations (consent notice, deletion rights, grievance officer, retention limits) stop being a future item the moment real users are in the system. Running a pilot without them is the same class of risk as the wallet/PPI issue — it is not a coding gap, it is a legal one. F47 is therefore **in this sprint**, not deferred.

---

## Part 1 — Sprint 4 stories

Twelve stories, sequenced. Roughly six to eight weekends.

| # | Story | Feature | Why it's here |
|---|---|---|---|
| **S4.0** | QA Supabase + run migrations 001–014 | — | Converts ~30 intentions into guarantees. Blocks everything. |
| **S4.1** | Step definitions: the two legally-exposed rules first | — | `verified_title` immutability and serving-govt acknowledgement have never fired. |
| **S4.2** | Session reminders (24h + 1h) | F26 | Templates exist and now have something to fire from. Single biggest lever on no-show rate. |
| **S4.3** | Rescheduling | F25 | Mentors reschedule far more often than they cancel. Unspecced, this becomes manual WhatsApp chaos. |
| **S4.4** | Cancellation + non-delivery handling | F20, F21 | Things happen. Without this, a cancelled session just rots. |
| **S4.5** | Mentor no-show detection | F21, F27 | A mentor who never joins is your worst reputational event. |
| **S4.6** | Waitlist | F31 | Capacity turns learners away today with nothing offered. |
| **S4.7** | Safety: report, block, leave | F33 | You are putting strangers in live video calls. |
| **S4.8** | Session materials | F35 | The card promises "you'll leave with X" and nothing delivers it. |
| **S4.9** | Mentor at-risk alerts | F26 | Completes notifications. Protects the flexible floor. |
| **S4.10** | DPDP: consent, export, deletion, retention | F47 | Legal obligation now that IDs and phones are stored. |
| **S4.11** | Observability + the moat funnel | — | Without this you run a pilot and learn nothing. |
| **S4.12** | CI hardening | — | Gherkin lint, cross-driver contract tests, `@regression` on push. |

---

## Part 2 — Acceptance criteria

### S4.2 — Session reminders

```gherkin
Feature: Session reminders

  @p1 @smoke
  Scenario Outline: Reminders fire once at each window
    Given I am enrolled in a session starting in "<window>"
    When the sweep runs
    Then I receive exactly one "<event>" notification
    And a second sweep in the same window sends nothing further

    Examples:
      | window   | event        |
      | 24 hours | reminder_24h |
      | 1 hour   | reminder_1h  |

  @p1
  Scenario: The 1-hour reminder carries the joining link
    Given a session starts in 1 hour and has a meeting link
    When the reminder is sent
    Then it includes the joining link
    And it states the mode and language
    And the time is shown in my timezone with the session's canonical zone

  @p1
  Scenario: Reminders are computed in UTC
    Given a session starts at "2026-08-09T13:30:00Z"
    And my profile timezone is "Europe/London"
    When the 24-hour reminder fires
    Then it fires 24 hours before the UTC instant
    And the displayed time is correct in both zones

  @p2
  Scenario: Cancelled sessions stop reminding
    Given a session is cancelled 30 hours before it starts
    When the sweep runs at the 24-hour window
    Then no reminder is sent

  @p2
  Scenario: Withdrawn participants stop reminding
    Given I withdrew from a session
    When reminders fire for that session
    Then I receive none
```

### S4.3 — Rescheduling

```gherkin
Feature: Rescheduling a session

  @p1 @smoke
  Scenario: Mentor reschedules with adequate notice
    Given I am the mentor of a session starting in 72 hours
    When I reschedule it to a new time with a reason
    Then all participants receive "session_rescheduled" with old and new times
    And each participant may accept or withdraw
    And a schedule-change record captures old, new, reason and notice hours

  @p1
  Scenario: Late reschedule is marked on the mentor's history
    Given a session starts in less than 24 hours
    When the mentor reschedules it
    Then a "late_reschedule" mark is recorded against the mentor
    And the count is visible to admins
    And repeated late reschedules affect ranking

  @p1
  Scenario: Participant withdraws after a reschedule
    Given a session was rescheduled and I cannot make the new time
    When I withdraw
    Then my seat is released
    And the waitlist is offered the seat
    And for a free session no money is involved

  @p1 @security
  Scenario Outline: Only the mentor may reschedule, and only a live session
    Given a session in state "<state>"
    When "<actor>" attempts to reschedule it
    Then the request is rejected with "<code>"

    Examples:
      | state     | actor            | code                    |
      | scheduled | an enrolled learner | FORBIDDEN            |
      | completed | the mentor       | SESSION_ALREADY_COMPLETED |
      | cancelled | the mentor       | SESSION_CANCELLED       |

  @p1
  Scenario: Cannot reschedule into the past
    When the mentor sets a new start time earlier than now
    Then the request is rejected with "INVALID_SCHEDULE"

  @p2
  Scenario: Reschedule limit
    Given a session has already been rescheduled twice
    When the mentor reschedules a third time
    Then the request is rejected with "RESCHEDULE_LIMIT_REACHED"
    And the mentor is told to cancel instead
```

### S4.4 — Cancellation

```gherkin
Feature: Cancelling a session

  @p1 @smoke
  Scenario: Mentor cancels a confirmed session
    Given I am the mentor of a confirmed session
    When I cancel it with a reason
    Then the session status becomes "cancelled"
    And all participants receive "session_cancelled" with the reason
    And all seats are released
    And an abandonment flag is recorded against me

  @p1
  Scenario: Cancelling before confirmation carries no penalty
    Given a session has not yet reached its floor
    When the mentor cancels it
    Then no abandonment flag is recorded
    And participants are notified and shown similar sessions

  @p1
  Scenario: A completed session cannot be cancelled
    Given a session is completed
    When the mentor attempts to cancel it
    Then the request is rejected with "SESSION_ALREADY_COMPLETED"

  @p1
  Scenario: Learner withdraws from a free session
    Given I hold a confirmed seat in a free session
    When I withdraw before it starts
    Then my seat is released and offered to the waitlist
    And no penalty applies to me
    And the mentor sees the updated headcount

  @p2
  Scenario: Session falling below floor after withdrawals still runs
    Given a confirmed session has exactly its floor of 5 seats
    When 1 learner withdraws
    Then the session remains confirmed and runs with 4
    And the mentor is notified of the change

  @p2
  Scenario: Admin may cancel on a mentor's behalf
    Given I am an admin and a mentor is unreachable
    When I cancel their session with a reason
    Then participants are notified
    And the audit log records me as the actor, not the mentor
```

### S4.5 — Mentor no-show

```gherkin
Feature: Mentor does not attend

  @p1 @smoke
  Scenario: No-show is detected automatically
    Given a session start time has passed by the 15-minute grace period
    And at least one learner has joined
    And the mentor has not joined
    Then the session is flagged "mentor_no_show"
    And all attendees receive the "mentor_no_show" notification
    And an abandonment flag is recorded against the mentor

  @p1
  Scenario: No-show blocks completion and reputation
    Given a session is flagged "mentor_no_show"
    When the mentor attempts to mark it complete
    Then the request is rejected with "SESSION_NO_SHOW"
    And it does not count toward sessions delivered
    And no learner may rate it positively by default

  @p2
  Scenario: A mentor may contest a no-show
    Given my session was flagged "mentor_no_show"
    When I submit a contest with an explanation
    Then an admin case is created
    And the flag remains until an admin resolves it

  @p2
  Scenario: Nobody attended, so it is not a no-show
    Given no learner joined a session
    And the mentor did not join
    Then the session is marked "not_held"
    And no abandonment flag is recorded
```

### S4.6 — Waitlist

```gherkin
Feature: Waitlist

  @p1 @smoke
  Scenario: Full session offers the waitlist
    Given a session is at capacity
    When I try to enrol
    Then I am offered a waitlist place instead of a seat
    And I am shown my position

  @p1
  Scenario: A released seat is offered in order
    Given a session is full with 3 people waitlisted
    When a participant withdraws
    Then the first waitlisted person is notified and given 12 hours
    And nobody else can take that seat during the window

  @p1
  Scenario: An unclaimed offer passes down the list
    Given a waitlist offer expires unclaimed
    When the sweep runs
    Then the offer passes to the next person
    And the previous person returns to the end of the list

  @p2
  Scenario: The waitlist closes with the session
    Given I am waitlisted
    When the session starts or is cancelled
    Then my waitlist entry closes
    And I am notified and shown similar sessions

  @p2
  Scenario: One waitlist entry per person per session
    Given I am already waitlisted for a session
    When I join the waitlist again
    Then my position is unchanged and no duplicate is created
```

### S4.7 — Safety

```gherkin
Feature: Safety controls

  @p1 @smoke
  Scenario: Report a participant
    Given I am in or have attended a session
    When I report a participant with a category and detail
    Then an admin case is created with session, timestamp and reporter
    And the reported party is not automatically told who reported them

  @p1
  Scenario: Leave a live session and report
    Given I am in a live session and feel unsafe
    When I choose "leave and report"
    Then I exit immediately
    And my attendance up to that moment is preserved
    And the report is filed

  @p1
  Scenario: Blocking prevents all future contact
    Given I block a mentor
    Then I cannot enrol in their sessions
    And their sessions do not appear in my feed or search
    And they cannot invite me to a pool
    And existing enrolments are flagged for admin attention

  @p1 @security
  Scenario: Reports cannot be self-filed or forged
    When I report myself
    Then the request is rejected with "INVALID_REPORT"
    When I report someone from a session I never joined
    Then the request is rejected with "NOT_A_PARTICIPANT"

  @p1
  Scenario: Three upheld reports suspend a mentor
    Given a mentor has 3 upheld reports within 90 days
    Then their mentor membership status becomes "suspended"
    And they cannot publish or accept anything
    And their existing sessions are flagged for admin decision
    And affected learners are notified of their options

  @p2
  Scenario: Admin resolves a report either way
    Given a safety report is open
    When an admin upholds or dismisses it with a reason
    Then the outcome and reason are recorded immutably
    And the reporter is told an outcome was reached
```

### S4.8 — Session materials

```gherkin
Feature: Promised deliverables are actually delivered

  @p1 @smoke
  Scenario: Mentor declares deliverables at creation
    Given I am creating a session
    When I add deliverables such as "30-day plan" and "error-log template"
    Then they appear on the session page before anyone enrols

  @p1
  Scenario: Mentor uploads a material after delivery
    Given my session is completed
    When I upload a file against a declared deliverable
    Then attendees can download it via a short-lived signed URL
    And non-attendees receive 403

  @p1 @security
  Scenario: Materials are stored as paths, never public URLs
    When a material is uploaded
    Then the database stores a storage path
    And every download issues a fresh signed URL
    And a tampered or expired signature is refused

  @p2
  Scenario: Undelivered promises are visible
    Given a session completed with a declared deliverable never uploaded
    When an admin views the session
    Then the outstanding deliverable is listed
    And it is visible in any dispute about that session

  @p2
  Scenario: Materials remain available after completion
    Given a session completed 30 days ago
    Then attendees can still download its materials
```

### S4.9 — Mentor at-risk alerts

```gherkin
Feature: Warn the mentor before a session fails

  @p1
  Scenario: Below floor near the deadline
    Given my session is 2 seats below its floor with 24 hours remaining
    When the sweep runs
    Then I receive a "session_at_risk" notification
    And it offers sharing, lowering the floor, or extending the deadline
    And a second sweep in the same window sends nothing further

  @p2
  Scenario: Reaching the floor cancels the alert
    Given an at-risk alert was sent
    When the session reaches its floor
    Then no further at-risk alert is sent
    And I receive "session_confirmed" instead
```

### S4.10 — DPDP data rights

```gherkin
Feature: Data rights and retention

  @p1 @smoke @legal
  Scenario: Consent is captured before personal data is collected
    Given I am registering
    Then I am shown the privacy notice and its version
    And I must accept it explicitly to continue
    And the accepted version and timestamp are stored against my profile

  @p1 @legal
  Scenario: Export my data
    When I request an export
    Then I receive profile, roles, interests, sessions, notifications,
      reviews and verification metadata in a machine-readable format
    And the export excludes other people's personal data

  @p1 @legal
  Scenario: Delete my account
    When I request deletion
    Then my profile, interests, phone, notifications and uploaded documents
      are deleted
    And my reviews are anonymised rather than removed
    And I am shown exactly what is deleted and what is retained, and why

  @p1 @legal
  Scenario: Verification documents expire on schedule
    Given a verification was decided more than the retention period ago
    When the retention job runs
    Then the uploaded government ID and result documents are deleted
    And only the decision, the verified title and the evidence class remain
    And the deletion is recorded in the audit log

  @p1 @legal
  Scenario: A grievance contact is published and reachable
    Then the privacy page names a grievance officer with a contact route
    And a submitted grievance is acknowledged within the stated period

  @p2 @legal
  Scenario: Deleting an account does not erase safety history
    Given I have an upheld safety report against me
    When I delete my account
    Then the report is retained in anonymised form
    And the retention reason is disclosed to me
```

### S4.11 — Observability and the moat funnel

```gherkin
Feature: Learn something from the pilot

  @p1 @smoke
  Scenario Outline: Every moat funnel step emits an event
    When "<action>" happens
    Then the analytics event "<event>" is emitted with the campaign or session id

    Examples:
      | action                          | event               |
      | a learner sends an invite       | invite_sent         |
      | an invitee accepts              | invite_accepted     |
      | a pool reaches its floor        | pool_floor_reached  |
      | a mentor accepts a pool         | mentor_accepted     |
      | a session is confirmed          | session_confirmed   |
      | a learner attends               | session_attended    |
      | an attendee leaves a review     | session_reviewed    |

  @p1
  Scenario: Invite conversion is computable end to end
    Given invites were sent, some accepted, and a session ran
    Then invite→accept and accept→attend conversion can be computed per campaign
    And the originator of each invite chain is identifiable

  @p1
  Scenario: Errors reach the tracker with environment and correlation id
    Given an unhandled error occurs in an API route
    Then it is reported with the environment tag and a correlation id
    And the correlation id appears in the structured log for that request

  @p2 @privacy
  Scenario: Analytics carry no personal data
    Then no emitted event contains a phone number, email address or document path
    And user identifiers are opaque
```

---

## Part 3 — Technical and architecture guidance

### New tables (migrations 015–018)

Keep them small and separate; forward-only as always.

| Migration | Tables | Key constraints |
|---|---|---|
| **015 scheduling** | `session_schedule_changes` | reschedule count per session capped at 2; `new_starts_at > now()`; cannot change a completed or cancelled session |
| **016 waitlist** | `session_waitlist` | unique `(session_id, user_id)`; offer window has an expiry; only one active offer per session at a time |
| **017 safety** | `safety_reports`, `user_blocks` | reporter ≠ reported; block is directional and unique `(blocker, blocked)`; upheld-report count drives suspension |
| **018 materials + consent** | `session_materials`, `session_deliverables`, `policy_versions`, `policy_acceptances` | materials store paths not URLs; acceptance records version + timestamp, append-only |

### Design decisions worth making deliberately

**1. Session state machine — enforce it in the database.** You now have enough states that ad-hoc checks will drift:

```
draft → open → confirmed → live → completed
                    ↓         ↓
                cancelled  mentor_no_show / not_held
```

A `check` constraint plus a transition-guard trigger prevents "completed then cancelled" and its cousins. Application code gives good errors; the trigger is the backstop.

**2. Reschedule and cancellation must be one code path with the money layer stubbed.** Free sessions have no refunds — but write the participant-response flow (accept / withdraw) now, with a `refund_required` boolean that is always false today. When payments arrive, that boolean becomes the trigger rather than a rewrite of the flow. Do **not** build a free-only path you will have to unpick.

**3. The waitlist offer needs a lock.** Two participants withdrawing simultaneously must not produce two offers for one seat. Use a transactional claim on the seat — `update ... where seat_available = true returning *` — not a read-then-write.

**4. No-show detection belongs in the sweep, not in a request.** It fires on a timer, not on someone visiting a page. It also needs the `not_held` case (nobody came at all) so an empty session does not brand a mentor.

**5. Blocking has to apply at query level, not in the UI.** A block that only hides cards is not a block. Filter in the repository so a blocked mentor's sessions cannot be enrolled in even by direct URL.

**6. DPDP deletion cannot be a hard delete of everything.** Financial and safety records have retention obligations that outlive an account. Implement it as: hard-delete personal identifiers and documents, anonymise reviews and reports, retain what the law requires, and **tell the user precisely which is which at the moment they ask**. A deletion that silently keeps things is worse than one that explains itself.

**7. Retention periods are parameters, not literals.** Put them in config with a comment saying they need a CA's number. Do not hardcode 24 months because it sounds right.

### Constraint additions for `docs/constraints`

Append to the list in §10 of the build status:

16. **Session state transitions are enforced by trigger**, not by application checks alone.
17. **A block filters at the repository layer**, never only in the UI.
18. **Analytics events carry no personal data** — opaque identifiers only.
19. **Retention periods are configuration**, and every deletion writes an audit row.

---

## Part 4 — Regression register additions

Add these rows to `tests/REGRESSION.md`:

| Rule | Consequence if broken | Test | Tier |
|---|---|---|---|
| Only the mentor may reschedule or cancel | learners disrupt each other's sessions | `scheduling.feature` | integration |
| Cannot reschedule into the past | nonsensical calendar state | `scheduling.feature` | integration |
| Completed sessions cannot be cancelled or rescheduled | reputation and history corruption | `scheduling.feature` | integration |
| One waitlist offer per released seat | two learners promised one seat | `waitlist.feature` | integration |
| Block prevents enrolment by direct URL | safety failure | `safety.feature` | integration |
| Report requires participation | harassment vector | `safety.feature` | integration |
| Three upheld reports suspend a mentor | repeat-offender exposure | `safety.feature` | integration |
| Mentor no-show blocks completion | fake delivery credit | `sessions.feature` | integration |
| Reminders fire exactly once per window | notification spam | `reminders.feature` | integration |
| Materials download requires attendance | private material leak | `materials.feature` | integration |
| Deletion removes IDs but retains financial records | DPDP + statutory conflict | `data-rights.feature` | integration |
| Analytics events contain no PII | privacy breach | `analytics.test.ts` | unit |

---

## Part 5 — Prompts for Claude Code

**Prompt A — the blocker (do this first, with a human)**

```
Read CLAUDE.md and docs/ENVIRONMENTS.md.

Migrations 001-014 have never executed against real Postgres. About 30
enforcement rules are currently intentions, not guarantees. Fix that.

1. Tell me exactly what I need to do by hand: Supabase project creation,
   which env vars, the private storage bucket name, the exec_sql helper and
   the environment_marker row. Ask me for anything you cannot do yourself.
2. Once I confirm credentials are set, run npm run verify:migrations, then
   apply 001-014 to QA.
3. Report which triggers, policies and constraints actually took effect,
   and anything that behaved differently from the mock driver.

Do not touch prod. Do not add features. This story is done when the QA
database matches the intended schema and you have told me what differed.
```

**Prompt B — prove the rules with legal exposure**

```
Read CLAUDE.md, tests/REGRESSION.md and the @pending scenarios.

QA Postgres is now live. Write step definitions, starting with the two rules
that carry real legal exposure:

1. verified_title immutability — re-approve a verified mentor with a
   different claimed title and assert the original survives
2. serving-government acknowledgement — approval refused without it,
   accepted with it, and the acknowledging admin recorded

Then work through the rest of the @pending set by regression-register
priority. Use real QA Postgres, never the mock: these are RLS, trigger and
constraint assertions the mock cannot prove.

Update tests/REGRESSION.md as each rule moves from pending to automated.
```

**Prompt C — reminders and scheduling**

```
Read CLAUDE.md and docs/sprint4-spec.md sections S4.2, S4.3, S4.4, S4.5.

Implement session reminders, rescheduling, cancellation and no-show
detection as one coherent piece, since they share a state machine.

Key decisions from the spec, which are not negotiable:
- Enforce session state transitions with a trigger, not just app checks
- Reschedule and cancel share ONE participant-response path (accept /
  withdraw) with a refund_required boolean that is always false today.
  Do not build a free-only path we have to unpick when payments arrive.
- No-show detection fires from the sweep, not from a page visit, and must
  distinguish mentor_no_show from not_held (nobody came at all)
- Reminders compute from the UTC instant and render in both zones

Migration 015. Add the scheduling rows to tests/REGRESSION.md.
```

**Prompt D — waitlist and safety**

```
Read CLAUDE.md and docs/sprint4-spec.md sections S4.6 and S4.7.

Implement the waitlist and safety controls.

Two things the spec calls out that are easy to get subtly wrong:
- The waitlist offer needs a transactional claim on the seat. Two
  simultaneous withdrawals must not produce two offers for one seat. Use
  update ... where seat_available = true returning *, not read-then-write.
- A block must filter at the REPOSITORY layer. A block that only hides
  cards in the UI is not a block — enrolment by direct URL must fail.

Also: three upheld reports set the mentor membership status to suspended,
and their existing sessions are flagged for admin decision.

Migrations 016 and 017. Update tests/REGRESSION.md.
```

**Prompt E — materials, at-risk alerts, DPDP**

```
Read CLAUDE.md and docs/sprint4-spec.md sections S4.8, S4.9, S4.10.

Three pieces:
1. Session deliverables declared at creation, materials uploaded after,
   downloads restricted to attendees via short-lived signed URLs
2. Mentor at-risk alert from the sweep, once per window
3. DPDP data rights — this one has legal teeth now that we store
   government IDs and phone numbers

For DPDP specifically:
- Consent notice with a version, accepted explicitly, version + timestamp
  stored
- Export in machine-readable form, excluding other people's data
- Deletion that hard-deletes identifiers and documents, anonymises reviews
  and safety reports, retains what the law requires — and tells the user
  precisely which is which
- Retention periods are CONFIG values with a comment that they need a CA's
  number. Do not hardcode a period because it sounds right.
- A retention job that deletes expired verification documents and audits it

Migration 018. Update tests/REGRESSION.md.
```

**Prompt F — observability and CI hardening**

```
Read CLAUDE.md and docs/sprint4-spec.md sections S4.11 and S4.12.

Wire Sentry and PostHog, then harden CI.

The analytics work matters more than it looks: the entire point of the
pilot is measuring whether invite-to-unlock works. Emit these events with
campaign or session id attached:
  invite_sent, invite_accepted, pool_floor_reached, mentor_accepted,
  session_confirmed, session_attended, session_reviewed

Invite→accept and accept→attend conversion must be computable per campaign,
and the originator of each invite chain identifiable.

No event may carry a phone number, email, or document path. Add a unit test
asserting that.

CI hardening:
- Gherkin lint: exactly one Feature: per file, every scenario tagged, no
  scenario without a Then
- Cross-driver contract tests: mock and supabase return identical error
  codes and HTTP statuses for the same failure
- @regression runs on every push
```

---

## Part 6 — What Sprint 5 looks like, so you can plan

Once Sprint 4 lands you have a **pilot-safe free product with instrumentation**. Sprint 5 is then a genuine fork, and the pilot data should decide it:

**If invite conversion is healthy (say 25%+ of invites accepted):** the moat is real. Sprint 5 is **payments** — gateway, escrow, staged payouts, invoices — because now you are monetising something proven.

**If invite conversion is poor:** the moat assumption is wrong and payments would be building on sand. Sprint 5 is instead **distribution** — why aren't people inviting, is the topic wrong, is the ask too large, would a mentor-led session with no invite requirement convert better? That is a product question, not an engineering one, and it is far cheaper to discover in month three than month twelve.

Either way, **do not start payments until the funnel has told you which world you are in.** That is the entire reason S4.11 is in this sprint rather than deferred.

One further note for whoever writes Sprint 5: the ₹99 exam seat and the ₹7,000 professional group are the same mechanic at seventy times the revenue per unit of operational effort. If the pilot works, the *vertical* decision is worth more than any feature on the roadmap.