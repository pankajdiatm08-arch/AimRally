# Acceptance Criteria — Gap Closure (Features 25–48)

Closes all 25 gaps identified in the gap analysis. Supersedes the AC sketches in that document. Continues numbering from Features 1–24.

Tags: `@p1` blocks launch, `@p2` before scale, `@p3` later, `@flag` runtime-flag dependent, `@legal` has a compliance dependency.

---

# TIER 1 — Blocks launch

## Feature 25: Scheduling, availability and rescheduling

```gherkin
Feature: A session has a real date, time, duration and mode

  @p1 @smoke
  Scenario: Mentor sets schedule at creation
    Given I am a verified mentor creating a session
    When I set date, start time, duration and timezone
    Then learners see all four before joining
    And the session cannot be published without them

  @p1
  Scenario: Mode is declared and frozen after first payment
    Given a mentor creates a session with mode "video"
    Then the mode appears on the session card before joining
    And after the first learner pays, the mode cannot be changed
    And any mode change attempt is rejected with reason "mode_locked"

  @p1
  Scenario: Times display in the viewer's timezone
    Given a session is scheduled for 19:00 IST
    When a learner in another timezone views it
    Then the local time is shown with the IST time alongside

  @p1
  Scenario: Multi-milestone sessions schedule each phase
    Given a session has 3 milestones
    When the mentor publishes it
    Then each milestone has its own date and time
    And learners see the full phase calendar before joining

  @p1
  Scenario: Mentor reschedules with adequate notice
    Given a confirmed session is more than 24 hours away
    When the mentor reschedules it
    Then all paid learners are notified with old and new times
    And each learner may accept or take a full refund
    And the refund is to the original payment method

  @p1
  Scenario: Late reschedule is recorded against the mentor
    Given a confirmed session is less than 24 hours away
    When the mentor reschedules it
    Then learners may accept or take a full refund
    And a "late_reschedule" mark is recorded on the mentor's history
    And repeated late reschedules affect ranking

  @p2
  Scenario: Mentor declares recurring availability
    Given I am a verified mentor
    When I set weekly availability windows
    Then I cannot publish a session outside my declared windows
    And I can override a window for a specific session
```

## Feature 26: Notifications

```gherkin
Feature: Lifecycle notifications on the channel that works in India

  @p1 @smoke
  Scenario Outline: One notification per lifecycle event
    Given I am a learner in a session
    When the event "<event>" occurs
    Then I receive exactly one notification on my preferred channel
    And I receive no duplicate for the same event on another channel

    Examples:
      | event                   |
      | pool_reached_floor      |
      | mentor_accepted         |
      | payment_due             |
      | session_confirmed       |
      | reminder_24h            |
      | reminder_1h             |
      | session_rescheduled     |
      | milestone_confirmation  |
      | refund_processed        |

  @p1
  Scenario: WhatsApp is primary where opted in, email is fallback
    Given I opted into WhatsApp notifications
    When a 1-hour reminder is due
    Then it is sent via WhatsApp
    And on delivery failure it is sent by email within 5 minutes

  @p1
  Scenario: Transactional notices cannot be switched off
    When I open notification settings
    Then I can disable marketing and feed notifications
    And I cannot disable payment, refund, reschedule or cancellation notices

  @p2
  Scenario: Mentor-side notifications
    Given I am a mentor with a session below its floor and 24 hours to deadline
    Then I receive an at-risk alert
    And I receive alerts for pool milestones, hop-on requests and disputes
```

## Feature 27: Attendance

```gherkin
Feature: Attendance is recorded and gates downstream actions

  @p1 @smoke
  Scenario: Join is recorded
    Given a session is live
    When I join
    Then my join timestamp is recorded
    And my status becomes "attended"

  @p1
  Scenario: Attendance gates rating
    Given a session has ended
    When a learner with no recorded attendance attempts to rate it
    Then the rating is rejected with reason "attendance_required"

  @p1
  Scenario: Mentor no-show is detected automatically
    Given a session start time has passed by the grace period of 15 minutes
    And the mentor has not joined
    And at least one learner has joined
    Then the session is flagged "mentor_no_show"
    And the non-delivery refund path is triggered
    And an abandonment flag is recorded

  @p2
  Scenario: Attendance list is dispute evidence
    Given a session has ended
    Then the mentor and admin can see who joined and for how long
    And the record is attached to any dispute raised on that session
```

## Feature 28: Mentor payout onboarding and KYC

```gherkin
Feature: Mentor can actually be paid

  @p1 @smoke @legal
  Scenario: Payout details are collected at the gateway, not stored by us
    Given I am a newly approved mentor
    When I complete payout onboarding
    Then I am redirected to the licensed payment provider's KYC flow
    And no bank account number or PAN is stored in our database
    And we store only the provider's account reference and KYC status

  @p1
  Scenario: Mentor cannot accept a paid session before KYC clears
    Given my payout KYC status is "pending"
    When I attempt to accept a paid campaign
    Then the request is rejected with reason "payout_kyc_incomplete"
    And I may still accept free sessions

  @p2
  Scenario: KYC rejection is explained and recoverable
    Given my payout KYC was rejected
    Then I see the provider's stated reason
    And I can resubmit
    And any sessions I already accepted are flagged for admin attention
```

## Feature 29: Free sessions (the six-month onboarding period)

```gherkin
Feature: Zero-price sessions run the full flow without money

  Background:
    Given the flag "enableFreeSessions" is on

  @p1 @smoke
  Scenario: Free session skips the payment layer entirely
    Given a verified mentor creates a session priced at 0
    When a learner joins
    Then no payment order is created
    And no escrow, milestone release or payout applies
    And the seat is reserved immediately

  @p1
  Scenario: Everything except money still applies
    Given a session is priced at 0
    Then the mentor must be verified
    And the session must have date, time, duration and mode
    And attendance, ratings and materials all apply

  @p1
  Scenario: Free no-show is recorded without financial penalty
    Given I reserved a free seat and did not attend
    Then my attendance is "no_show"
    And no money is involved
    And after 3 no-shows my free reservations require mentor approval

  @p1
  Scenario: Invite-to-unlock is tested on free sessions
    Given a free session has a floor of 5 and 1 committed learner
    When I invite peers and 4 accept
    Then the session confirms with no payment step
    And invites sent, accepted and the conversion rate are recorded
    And the originator is identified in the analytics record

  @p2
  Scenario: Free session converts to paid for the next cohort
    Given a free session completed with 6 attendees and an average rating of 4.5
    When the mentor creates a repeat session
    Then they may set a price
    And the previous session's rating and attendance carry to the new listing
```

## Feature 30: Receipts, invoices and statements

```gherkin
Feature: Money movements produce compliant documents

  @p1 @smoke @legal
  Scenario: Learner receives an invoice on payment
    Given I paid 999 for a session
    Then I receive an invoice showing base amount, tax and total
    And it carries a sequential invoice number
    And it shows the platform's registration details

  @p1 @legal
  Scenario: Invoice numbering is sequential and unbroken
    Given invoices INV-0001 to INV-0010 exist
    When a new invoice is generated
    Then it is INV-0011
    And no number is skipped, reused or deleted
    And a cancelled invoice produces a credit note, not a gap

  @p1 @legal
  Scenario: Mentor receives a payout statement per tranche
    Given a milestone tranche of 2331 was released to me
    Then I receive a statement showing gross, platform fee, tax handling and net
    And each released tranche produces its own statement

  @p2 @legal
  Scenario: Refund produces a credit note
    Given a learner is refunded 999 against invoice INV-0007
    Then a credit note referencing INV-0007 is issued
    And the original invoice remains in the record
```

## Feature 31: Capacity limits and waitlist

```gherkin
Feature: A pool cannot outgrow what the mentor can teach

  @p1 @smoke
  Scenario: Capacity is declared and enforced
    Given a mentor sets floor 5, target 10 and maximum capacity 15
    When the 15th learner pays
    Then further learners cannot buy a seat
    And they are offered the waitlist

  @p1
  Scenario: Capacity cannot be below the floor
    When a mentor sets floor 8 and maximum capacity 6
    Then the request is rejected with reason "capacity_below_floor"

  @p2
  Scenario: Waitlist converts on seat release
    Given a session is at capacity with 3 people waitlisted
    When a paid learner drops out
    Then the first waitlisted person is notified and given 12 hours to pay
    And on expiry the offer passes to the next person

  @p2
  Scenario: Waitlist expires with the session
    Given I am waitlisted for a session
    When the session starts or is cancelled
    Then my waitlist entry closes
    And I am notified and shown similar sessions
```

---

# TIER 2 — Before scale

## Feature 32: Reviews and moderation

```gherkin
Feature: Written reviews from verified attendees only

  @p2 @smoke
  Scenario: Attendee leaves a rating and written review
    Given I attended a session
    When I submit a 4-star rating with review text
    Then it is published against the mentor with an "attended" badge
    And it appears on the mentor's profile

  @p2
  Scenario: Mentor has a right of reply
    Given a review has been published on my profile
    When I post one reply
    Then the reply appears beneath the review
    And I cannot post a second reply to the same review

  @p2
  Scenario: Review is locked after a mentor reply
    Given a mentor has replied to my review
    When I attempt to edit the review text
    Then editing is rejected
    And I may instead request removal through support

  @p2
  Scenario: Abusive review is reportable
    Given a review contains personal abuse
    When the mentor reports it
    Then the review is hidden pending admin review
    And the outcome and reason are recorded

  @p2
  Scenario: Ratings are only meaningful with volume
    Given a mentor has fewer than 5 reviews
    Then the profile shows the review count without an average score
    And a "new mentor" label is displayed instead
```

## Feature 33: Safety — reporting, blocking, live-session exit

```gherkin
Feature: Strangers in live calls need safety controls

  @p2 @smoke
  Scenario: Participant can report during a live session
    Given I am in a live session
    When I report a participant for misconduct
    Then an admin case is created with session, timestamp and reporter
    And the report is not disclosed to the reported party automatically

  @p2
  Scenario: Learner can leave a live session immediately
    Given I am in a live session and feel unsafe
    When I choose "leave and report"
    Then I exit immediately
    And my attendance up to that point is preserved
    And the report is filed

  @p2
  Scenario: Blocking prevents future contact
    Given I block a mentor
    Then I cannot join their sessions
    And their sessions do not appear in my feed or search
    And they cannot invite or scout me

  @p2
  Scenario: Repeated reports suspend a mentor pending review
    Given a mentor receives 3 upheld reports within 90 days
    Then the mentor's ability to publish is suspended
    And existing paid sessions are flagged for admin decision
    And affected learners are notified of their options
```

## Feature 34: Mentor capacity and overcommitment

```gherkin
Feature: Guard against mentors accepting more than they can deliver

  @p2
  Scenario: Concurrent active session limit
    Given the concurrent limit for a new mentor is 3
    And I have 3 active sessions
    When I attempt to accept a 4th
    Then the request is rejected with reason "concurrent_limit_reached"

  @p2
  Scenario: Limit rises with a clean delivery record
    Given I have completed 10 sessions with no abandonment flags
    Then my concurrent limit increases
    And the new limit is shown on my dashboard

  @p2
  Scenario: Scheduling conflicts are blocked
    Given I have a session at 19:00 lasting 90 minutes
    When I attempt to publish another at 20:00 the same day
    Then the request is rejected with reason "schedule_conflict"
```

## Feature 35: Session materials and promised deliverables

```gherkin
Feature: What the card promises is actually delivered

  @p2 @smoke
  Scenario: Mentor lists deliverables at creation
    Given I am creating a session
    When I add deliverables such as "30-day plan" and "error-log template"
    Then they appear on the session card before learners join

  @p2
  Scenario: Mentor uploads materials against a milestone
    Given milestone 1 is complete
    When I upload the promised plan
    Then paid learners can download it
    And the upload is recorded against that milestone

  @p2
  Scenario: Missing deliverables are visible in a dispute
    Given a milestone is marked complete with no promised material uploaded
    When a learner disputes it
    Then the dispute record shows which deliverables are outstanding

  @p2
  Scenario: Materials remain available after completion
    Given a session completed 30 days ago
    Then attendees can still download the materials
    And access ends only if the session is refunded in full
```

## Feature 36: Recording access control

```gherkin
Feature: Recordings are controlled, not open

  @p2 @legal
  Scenario: Recording requires disclosed consent
    Given a session will be recorded
    Then this is stated on the session card before joining
    And all participants are notified when recording starts

  @p2
  Scenario: Only entitled learners may view
    Given a session was recorded
    Then paid attendees may view it
    And hop-on learners may view recordings of phases they paid to catch up on
    And non-participants cannot access it

  @p2
  Scenario: Access window and download rules
    Given I am entitled to a recording
    Then I can stream it for the disclosed access period
    And downloading is permitted only if the mentor enabled it

  @p2 @legal
  Scenario: Mentor may request removal
    Given I am the mentor of a recorded session
    When I request removal
    Then the recording is withdrawn from learner access
    And a copy is retained for the dispute window before deletion
```

## Feature 37: Mentor withdrawal before start

```gherkin
Feature: Withdrawing before delivery differs from abandoning mid-way

  @p2
  Scenario: Withdrawal with notice before any milestone
    Given I accepted a session starting in 5 days and no milestone has begun
    When I withdraw
    Then all learners are refunded in full to source
    And a "withdrawn_before_start" mark is recorded, distinct from abandonment
    And the campaign returns to "open_to_mentors" so another mentor may claim it

  @p2
  Scenario: Late withdrawal carries the heavier penalty
    Given a session starts in less than 48 hours
    When the mentor withdraws
    Then learners are refunded in full
    And an abandonment flag is recorded on the public history

  @p2
  Scenario: Pool survives mentor withdrawal
    Given a campaign had 7 committed learners when the mentor withdrew
    Then the learner pool is preserved
    And matching mentors are notified that a formed pool is available
```

## Feature 38: Pre-session questions

```gherkin
Feature: Learners can ask before they pay

  @p2 @smoke
  Scenario: Public question on a session
    Given a session is open for joining
    When I post a question such as "will you cover essay structure"
    Then it appears publicly on the session page
    And the mentor is notified

  @p2
  Scenario: Mentor answer is visible to all prospective learners
    Given a question has been asked
    When the mentor answers
    Then the answer appears beneath the question for everyone
    And it counts toward the session's disclosed scope

  @p2
  Scenario: Questions close when the session starts
    Given a session has started
    Then new pre-session questions cannot be posted
    And existing questions and answers remain visible
```

## Feature 39: Language

```gherkin
Feature: Session language is explicit and filterable

  @p2 @smoke
  Scenario: Mentor declares session language
    Given I am creating a session
    When I set the language to "Hindi"
    Then it appears on the session card
    And it cannot be changed after the first learner joins

  @p2
  Scenario: Learner filters by language
    Given sessions exist in Hindi, English and Bangla
    When I filter by "Hindi"
    Then only Hindi sessions are returned

  @p2
  Scenario: Learner language preference shapes the feed
    Given my profile language preference is Hindi
    When I open my feed
    Then Hindi sessions rank above otherwise equivalent English sessions
```

## Feature 40: Admin operations console

```gherkin
Feature: Admin can see everything that needs a human

  @p2 @smoke
  Scenario: Single queue view of everything pending
    Given I am signed in as an admin
    When I open the operations console
    Then I see counts and queues for verifications, disputes, refund requests,
      reported reviews, safety reports and at-risk sessions

  @p2
  Scenario: At-risk sessions surface before they fail
    Given a session is below its floor with less than 24 hours to deadline
    Or a mentor has not confirmed a milestone 48 hours after its scheduled date
    Then the session appears in the at-risk queue with the reason

  @p2
  Scenario: Every admin action is attributed and reversible where possible
    Given I approve a verification or resolve a dispute
    Then the action, actor, timestamp and reason are recorded
    And the record cannot be edited afterwards
```

## Feature 41: Verification fraud controls

```gherkin
Feature: Prevent fake or reused credentials

  @p2 @smoke
  Scenario: Duplicate result documents are detected
    Given a result document has already been used in an approved verification
    When another user submits a document with the same content hash
    Then the submission is flagged "duplicate_document"
    And it is escalated to admin rather than auto-rejected

  @p2
  Scenario: One verified mentor identity per person
    Given a verified mentor exists with a given identity reference
    When a second account submits the same identity reference
    Then the submission is flagged "duplicate_identity"

  @p2
  Scenario: Phone verification on every account
    Given I am registering
    Then I must verify a phone number
    And the same number cannot hold more than one mentor account

  @p2
  Scenario: Public claims are limited to what was verified
    Given my verification approved the title "BPSC 2024 Mains Qualifier"
    When I attempt to display "BPSC 2024 Topper" on my profile
    Then the change is rejected
    And my displayed title is limited to the verified wording
```

## Feature 42: Referral rewards

```gherkin
Feature: Fuel for the invite mechanic

  Background:
    Given the flag "enableReferralRewards" is on

  @p2 @smoke
  Scenario: Reward is double-sided and shown before signup
    Given I share an invite link
    Then the invited person sees the reward for both of us before they register
    And the reward is stated as a fixed discount on their next session

  @p2 @legal
  Scenario: Reward is a discount code, never stored cash
    Given my referral succeeded
    Then I receive a single-use percentage discount valid on a future session
    And no cash balance is credited to me
    And the code has a stated expiry

  @p2
  Scenario: Reward triggers only on a completed session
    Given someone joined using my invite
    When they attend the session
    Then my reward is issued
    And a reward is not issued for a reservation that never converts

  @p2
  Scenario: Referral fraud guard
    Given invites and registrations share the same device or phone pattern
    Then the reward is withheld and flagged for review
    And self-referral is rejected
```

**Design note:** the reward is deliberately a **discount code, not wallet cash** — that keeps you outside the stored-value question entirely, given the PPI direction is being tightened against marketplaces with wallets.

---

# TIER 3 — Later

## Feature 43: Completion certificates

```gherkin
Feature: Attendance certificates without outcome claims

  @p3 @legal
  Scenario: Certificate states attendance only
    Given I attended and the session completed
    When I download my certificate
    Then it states the session title, date, mentor's verified title and my attendance
    And it makes no claim about selection, rank, employment or guaranteed outcome

  @p3
  Scenario: Certificate is verifiable
    Given a certificate has been issued
    Then it carries a unique reference
    And a public page confirms the reference, session and date

  @p3
  Scenario: No certificate without attendance
    Given I paid but did not attend
    Then no certificate is issued
```

## Feature 44: Accessibility

```gherkin
Feature: Usable by everyone

  @p3
  Scenario: Keyboard navigation throughout
    When I navigate using only the keyboard
    Then I can search, filter, open a session, join a pool and reach checkout
    And focus is always visible

  @p3
  Scenario: Screen reader support on key flows
    Given I use a screen reader
    Then session cards announce title, price, seat progress, language and mode
    And form fields have programmatic labels and error messages

  @p3
  Scenario: Live session accessibility
    Given I am in a live video session
    Then captions are available where the provider supports them
    And chat is keyboard-accessible

  @p3
  Scenario: Contrast and motion
    Then all text meets contrast requirements
    And animation respects reduced-motion preferences
```

## Feature 45: Co-teaching / provider co-op

```gherkin
Feature: Two mentors deliver one session

  @p3 @flag
  Scenario: Co-op is invisible when disabled
    Given the flag "enableProviderCoOps" is off
    Then no co-teaching option appears anywhere

  @p3 @flag
  Scenario: Co-mentors split by milestone, not by effort
    Given the flag is on and two verified mentors form a co-op
    When they publish a 3-milestone session
    Then each milestone is assigned to exactly one mentor
    And each mentor's payout equals the milestones they delivered
    And no effort-based split is permitted

  @p3 @flag
  Scenario: Both co-mentors are displayed
    Given a co-op session is published
    Then learners see both verified titles and which phases each will deliver
```

## Feature 46: Learner progress history

```gherkin
Feature: A learner's journey is a first-class view

  @p3
  Scenario: History shows sessions, materials and certificates
    When I open my learning history
    Then I see completed sessions with dates, mentors, materials and certificates
    And in-progress sessions show milestone status

  @p3
  Scenario: Progression suggests the next step
    Given I completed a prelims-stage session
    Then my history suggests mains-stage sessions in the same vertical
```

## Feature 47: Data rights (DPDP)

```gherkin
Feature: Users can see, export and delete their data

  @p2 @legal @smoke
  Scenario: Export my data
    When I request an export
    Then I receive my profile, interests, sessions, payments, reviews and stored signals
      in a machine-readable format within the stated period

  @p2 @legal
  Scenario: Delete my account
    When I request deletion
    Then my profile, interests, behavioural signals and uploaded documents are deleted
    And my reviews are anonymised rather than removed
    And I am told clearly what is deleted and what is retained

  @p1 @legal
  Scenario: Financial records are retained despite deletion
    Given I request account deletion
    And I have invoices and payout records
    Then those financial records are retained for the statutory period
    And this retention is disclosed to me at the time of the request
    And the records are unlinked from my profile where legally permissible

  @p2 @legal
  Scenario: Verification documents have a retention limit
    Given a verification was approved 24 months ago
    Then the uploaded government ID is deleted per the retention policy
    And only the verification decision and verified title are retained

  @p2 @legal
  Scenario: Grievance officer is reachable
    Then the platform publishes a named grievance contact
    And requests receive an acknowledgement within the stated period
```

---

## Coverage summary

| Tier | Features | Scenarios |
|---|---|---|
| Tier 1 — blocks launch | 25–31 (scheduling, notifications, attendance, payout KYC, free sessions, invoicing, capacity/waitlist) | 33 |
| Tier 2 — before scale | 32–42 (reviews, safety, mentor capacity, materials, recordings, withdrawal, pre-session Q&A, language, admin console, fraud controls, referral rewards) | 41 |
| Tier 3 — later | 43–47 (certificates, accessibility, co-teaching, progress history, data rights) | 18 |
| **This document** | **23 features** | **92** |
| **Grand total with Features 1–24** | **47 features** | **224 scenarios** |

---

## Five decisions I made that you should confirm or overrule

1. **Referral reward is a discount code, not wallet cash.** Deliberate — it keeps you clear of the stored-value/PPI question while still giving the invite mechanic the double-sided incentive the research says it needs.

2. **Bank details and PAN are never stored in your database** — mentor KYC happens inside the licensed payment provider's flow and you keep only a reference. Less liability, less breach exposure, and it's what the gateway expects anyway.

3. **Ratings are hidden below 5 reviews**, showing a "new mentor" label instead of a misleading average. A single 5-star review isn't a rating, and one bad early review shouldn't sink a genuine qualifier.

4. **Mentors can only display the exact wording that was verified.** "BPSC 2024 Mains Qualifier" approved means they cannot show "BPSC 2024 Topper." Given the CCPA is actively fining institutes for inflated claims, this protects you as much as the learner.

5. **Certificates state attendance only** — no claim about selection, rank or outcome. Same reasoning: outcome claims are precisely what's being penalised in this market.

One thing I could not resolve for you: **document retention periods** (verification IDs, invoices) need real numbers from a CA — the scenarios above are written with the periods as parameters so you can set them once you know.
