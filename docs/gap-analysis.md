# Gap Analysis — What the 132 Scenarios Never Covered

I went back through all 24 features. There are **25 things never specced**, and one of them is a genuine hole: **we never specified how a session gets a date and time.** 132 scenarios about pooling, pricing, payouts and feeds — and no scheduling. That's the kind of gap that only shows up when you try to run session one.

Rated by whether it blocks a first real session.

---

## Tier 1 — Blocks launch. A session cannot happen without these.

| # | Missing | Why it blocks |
|---|---|---|
| 1 | **Scheduling and calendar** | No AC defines how a date/time is set, how mentor availability is declared, or what learners see before joining. This is the single biggest gap — and it's the *core* of what Topmate actually sells. |
| 2 | **Notifications** | Nothing specced across email, WhatsApp or push. In India WhatsApp is the channel that works. Without reminders, no-show rates will be brutal — and your no-refund policy makes an unreminded no-show a support fight. |
| 3 | **Join / attendance mechanism** | `no_show` is referenced in the drop-out policy but nothing defines how joining is recorded. Attendance gates ratings, milestone confirmation and dispute evidence — three things that depend on it. |
| 4 | **Mentor bank details and KYC** | Split settlement requires mentor KYC and account details at the gateway. Unspecced friction on your scarce side. |
| 5 | **Free-session mechanics** | Your entire first six months is free onboarding — and there is not one scenario for a ₹0 session. No payment, no escrow, no milestone release, but still needs verification, scheduling, attendance and ratings. |
| 6 | **Receipts and GST invoices** | Legally required once you're registered. Learner needs an invoice, mentor needs a payout statement. Not specced. |
| 7 | **Reschedule flow** | Cancellation is covered; rescheduling isn't. In practice mentors reschedule far more often than they cancel, and an unspecced reschedule becomes a manual mess. |
| 8 | **Capacity cap vs pool size** | Floors and targets exist, but nothing stops a pool growing past what a mentor can actually teach. A 60-person "small group session" is a refund event. |

### AC sketches for Tier 1

```gherkin
Feature: Scheduling

  @p1 @smoke
  Scenario: Mentor declares availability at session creation
    Given I am a verified mentor creating a session
    When I set the session date, start time, duration and timezone
    Then learners see the exact date, time and duration before joining
    And the session cannot be created without them

  @p1
  Scenario: Learner sees the time in their own timezone
    Given a session is scheduled for 19:00 IST
    When a learner in a different timezone views it
    Then the time is shown in their local timezone with the IST original alongside

  @p1
  Scenario: Session mode is declared and frozen
    Given a mentor creates a session with mode "video"
    Then the mode is shown on the session card before joining
    And after the first learner pays, the mode cannot be changed

  @p1
  Scenario: Mentor reschedules with notice
    Given a confirmed session is 48 hours away
    When the mentor reschedules it
    Then all paid learners are notified with old and new times
    And each learner may accept or take a full refund
    And a reschedule inside 24 hours is recorded on the mentor's history

  @p1
  Scenario: Capacity cap blocks oversubscription
    Given a session has a maximum capacity of 15
    When the 15th learner pays
    Then further learners are offered the waitlist, not a seat
```

```gherkin
Feature: Notifications

  @p1 @smoke
  Scenario Outline: Lifecycle notifications are sent once per event
    Given I am a learner in a session
    When the event "<event>" occurs
    Then I receive one notification on my preferred channel
    And I do not receive duplicates across channels

    Examples:
      | event                    |
      | pool_reached_floor       |
      | mentor_accepted          |
      | payment_due              |
      | session_24h_reminder     |
      | session_1h_reminder      |
      | session_rescheduled      |
      | milestone_confirmation   |
      | refund_processed         |

  @p1
  Scenario: WhatsApp is the default channel where opted in
    Given I opted into WhatsApp notifications
    When a session reminder is due
    Then it is sent on WhatsApp with email as fallback on failure

  @p2
  Scenario: Learner controls notification channels
    When I open notification settings
    Then I can enable or disable each channel independently
    And transactional payment and refund notices cannot be disabled
```

```gherkin
Feature: Attendance

  @p1 @smoke
  Scenario: Join is recorded
    Given a session is live
    When I join
    Then my join time is recorded
    And my attendance status becomes "attended"

  @p1
  Scenario: Attendance gates rating
    Given a session has ended
    When a learner who never joined attempts to rate it
    Then the rating is rejected
    And only learners with recorded attendance may rate

  @p2
  Scenario: Mentor sees the attendance list
    Given a session has ended
    Then the mentor sees who attended and who did not
    And the list is available as dispute evidence
```

```gherkin
Feature: Free sessions during onboarding

  @p1 @smoke
  Scenario: Zero-price session skips payment entirely
    Given the flag "enableFreeSessions" is on
    And a mentor creates a session priced at 0
    When a learner joins
    Then no payment order is created
    And no escrow or milestone release applies
    And the seat is reserved immediately

  @p1
  Scenario: Free sessions still require verification and scheduling
    Given a session is priced at 0
    Then the mentor must still be verified
    And the session must still have a date, time and mode
    And attendance and ratings still apply

  @p1
  Scenario: Free session no-show is recorded but not penalised financially
    Given I reserved a free seat and did not attend
    Then my attendance is "no_show"
    And no money is involved
    And repeated no-shows may limit future free reservations

  @p2
  Scenario: Invite-to-unlock works on free sessions
    Given a free session has a floor of 5
    When I invite peers and 5 commit
    Then the session confirms with no payment step
    And the invite conversion is recorded for analysis
```

**Note on that last one:** this is how you test the invite mechanic during the free period without the price variable confounding it. Worth building deliberately, with the conversion tracked.

---

## Tier 2 — Needed before scale, not before session one

| # | Missing | Note |
|---|---|---|
| 9 | **Review text, not just star ratings** | You have rating arithmetic but no written reviews, no moderation, no reporting of abusive reviews. Written reviews are what actually convert new learners. |
| 10 | **Abuse, blocking and safety** | No scenario for a learner harassing a mentor or vice versa, blocking, or reporting. You're putting strangers in live video calls — this will happen. |
| 11 | **Mentor capacity and overcommitment** | Nothing stops a mentor accepting eight concurrent sessions and abandoning six. |
| 12 | **Session materials** | "You will leave with a 30-day plan" is promised on the card, but nothing specs uploading or delivering it. |
| 13 | **Recording access control** | Recordings are promised for hop-on catch-up. Unspecced: who may view, for how long, whether learners can download, who owns it. |
| 14 | **Waitlist** | Referenced above but never designed — notify on seat release, expiry, ordering. |
| 15 | **Mentor withdraws before start** | Distinct from mid-session abandonment. Different penalty, different refund path. |
| 16 | **Pre-session Q&A** | Learners want to ask "will you cover X" before paying. Currently no channel, so it'll land in your DMs. |
| 17 | **Language matching** | Hindi/English/Bangla appear on the landing page but no session-language field or filter. For BPSC this matters a lot. |
| 18 | **Admin ops dashboard** | You have a verification queue only. Missing: dispute queue, payout queue, at-risk sessions, daily metrics. |
| 19 | **Verification fraud controls** | Duplicate accounts, reused rank cards, tampered PDFs. One fake qualifier who gets caught publicly is an existential event for a trust-first product. |
| 20 | **Referral rewards** | Your invite mechanic has no incentive. The India referral research is explicit that double-sided incentives, shown before signup, are what drive K-factor. Currently you have the mechanic without the fuel. |

---

## Tier 3 — Later or optional

| # | Missing | Note |
|---|---|---|
| 21 | **Completion certificates** | Indian learners value them; cheap to generate; good sharing/marketing loop. |
| 22 | **Accessibility** | Captions, screen-reader labels, keyboard navigation. No ACs at all. |
| 23 | **Mentor co-teaching / co-ops** | Flagged off in config but never specced. |
| 24 | **Learner progress across sessions** | A learner's history and progression as a first-class view. |
| 25 | **Data export and deletion** | DPDP gives users these rights. Referenced in the feed privacy scenarios but not specced as an actual capability. |

---

## Revised evidence ratings, after your corrections

| Feature | Old rating | Revised | Why |
|---|---|---|---|
| **Best-shot demo recording** | Weak — defer | **Moderate-strong — launch** | Not a reel. It's a work sample, and work samples are exactly what a market with a documented fake-credentials problem needs. Optional, one recording, helps newcomers earn first bookings. |
| **360 / immersive mode** | Zero signal — drop | **Dormant with gym vertical** | Form correction from multiple angles is a real fitness use case. Stays off until gym switches on. |
| **Session modes** | Launch video + chat only | **Launch as declared-and-agreed field** | Better as a session property both sides see and agree to upfront than a platform-level menu. Also directly prevents the €302-style "I expected a live call" dispute. |

---

## The one thing I'd fix first

Of all 25 gaps, **scheduling** is the one that stops session one from happening. Everything else can be worked around manually for the first few sessions — you can WhatsApp people yourself, invoice by hand, track attendance on paper. But you cannot run a session without a date, a time, a duration and a mode that both sides agreed to and can see.

It's also the least glamorous thing on the list, which is probably why 132 scenarios went by without it.
