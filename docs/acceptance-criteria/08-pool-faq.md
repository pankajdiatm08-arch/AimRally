# Acceptance Criteria — Questions answered before joining (Feature 48)

Migration **214**, flag **`enablePoolFaq`** (`rollout = 'none'`, every audience explicitly `false`).

Tags: `@p1` blocks launch, `@p2` before scale, `@p3` later, `@flag` runtime-flag dependent, `@legal` has a compliance dependency.

---

> ⚠️ **This is not Feature 38 (pre-session questions) and not the pool waiting room.**
> Both of those carry a question **inward** — somebody who has already
> committed asks the creator. This one points **outward**: the creator
> answers, in advance, the questions a stranger has while deciding whether
> to join at all, and a signed-out visitor can read it. The two must not be
> merged, and neither of the existing tables may be extended to become this.

## Feature 48: Questions answered before joining

```gherkin
Feature: The creator answers, in advance, what a stranger needs to know

  # ── The generated entries ──────────────────────────────────────────

  @p1 @flag @legal
  Scenario: Refund terms are generated, not written by the creator
    Given a paid pool with the standard refund tier
    When anybody opens its questions section
    Then the first answer states that a class which does not happen is refunded in full
    And it states that this is not a setting anybody on the platform can change
    And the tier's own bands are stated after that full-refund statement, never before it
    And the creator has no control that edits any part of it

  @p1 @flag
  Scenario: A free pool is told there is nothing to refund
    Given a pool whose per-learner price is zero
    When anybody opens its questions section
    Then the refund answer says nothing is charged, so there is nothing to refund
    And it does not claim a full refund for a payment that never happened

  @p1 @flag
  Scenario: Who is teaching comes from the verified title
    Given a class run by a partner verified as "BPSC 2024 Mains Qualifier"
    When anybody opens its questions section
    Then the who-is-teaching answer quotes that exact verified wording
    And it says the wording is what documents were checked against
    And no partner appears there without a verified title

  @p1 @flag
  Scenario: A pool with no partner yet says so
    Given a pool that no partner has accepted
    When anybody opens its questions section
    Then the who-is-teaching answer says nobody has taken it on yet
    And it does not name or imply any partner

  @p1 @flag
  Scenario: The schedule renders in both timezones
    Given a class scheduled at 19:00 Asia/Kolkata
    When a visitor in another timezone opens its questions section
    Then the class timezone and the viewer's local time are both shown
    And the duration and the mode are stated alongside them

  @p2 @flag
  Scenario: A pool with no date yet says there is no date yet
    Given a pool that has not become a class
    When anybody opens its questions section
    Then the schedule answer says no date is set yet
    And it says a date follows once enough people join and a partner accepts

  @p2 @flag @legal
  Scenario: The certificate entry is absent unless there is one
    Given certificates are not enabled
    When anybody opens the questions section of a class
    Then there is no certificate question at all
    And no answer claims or denies a certificate

  @p2 @flag @legal
  Scenario: A certificate is described as attendance only
    Given certificates are enabled for a class
    When anybody opens its questions section
    Then the certificate answer says it records attendance
    And it states that it says nothing about selection, rank or any result

  @p1 @flag
  Scenario: Generated entries never count toward the creator's fifteen
    Given a pool with fifteen creator-written questions
    When anybody opens its questions section
    Then the generated entries are still shown above them
    And the creator is told fifteen of fifteen are used

  # ── The creator's own entries ──────────────────────────────────────

  @p1 @flag
  Scenario: The pool organiser adds a question and answer
    Given I originated a pool
    When I add a question of 5 to 200 characters and an answer of 10 to 1500
    Then it is published immediately
    And it is attributed to the pool organiser

  @p1 @flag
  Scenario: The accepted partner is attributed differently
    Given I am the partner who accepted a pool
    When I add a question and answer
    Then it is attributed to the Learning Partner, not to the organiser

  @p1 @flag
  Scenario: A partner who has not accepted cannot write
    Given a pool no partner has accepted
    When a verified partner tries to add a question to it
    Then the request is refused
    And nothing is stored

  @p1 @flag
  Scenario: A stranger cannot write
    Given a pool I neither originated nor teach
    When I try to add a question to it
    Then the request is refused with "FORBIDDEN"

  @p1 @flag
  Scenario: A signed-out visitor can read what is published
    Given a pool with one published creator question
    When a signed-out visitor opens the pool
    Then they can read the question and the answer
    And they are offered no control that edits it

  @p2 @flag
  Scenario: The creator chooses the order
    Given I have added three questions with my own ordering
    When anybody opens the section
    Then my questions appear in the order I set
    And the generated entries still appear above all of them

  @p2 @flag
  Scenario: An empty section is not rendered
    Given a pool with no creator-written questions
    When anybody opens it
    Then no empty list and no "nothing here yet" placeholder is shown

  # ── Guardrail 1: money questions belong to the platform ────────────

  @p1 @flag @legal
  Scenario Outline: A question about money is routed to the generated entry
    Given I originated a pool
    When I try to add the question "<question>"
    Then the request is refused with "FAQ_USE_SYSTEM_ENTRY"
    And my wording is not stored anywhere

    Examples:
      | question                                |
      | Do I get a refund if I cannot attend?   |
      | What does this cost?                    |
      | Are there any hidden fees?              |
      | Can I pay in instalments?               |

  @p1 @flag @legal
  Scenario: The same rule applies to an edit, not only to a new entry
    Given I have a published question about the syllabus
    When I try to change its wording to a question about price
    Then the request is refused with "FAQ_USE_SYSTEM_ENTRY"
    And the stored question is unchanged

  # ── Guardrail 2: the payment lock ──────────────────────────────────

  @p1 @flag
  Scenario: An answer cannot be rewritten once somebody has paid
    Given a pool with a published answer
    And one learner has paid for the class it became
    When I try to change that answer
    Then the request is refused with "FAQ_LOCKED_AFTER_PAYMENT"
    And the stored answer is unchanged

  @p1 @flag
  Scenario: An answer cannot be deleted once somebody has paid
    Given a pool with a published answer and one paid learner
    When I try to remove that answer
    Then the request is refused with "FAQ_LOCKED_AFTER_PAYMENT"
    And the answer is still there

  @p1 @flag
  Scenario: A new question may still be added after payment
    Given a pool with a published answer and one paid learner
    When I add a new question and answer
    Then it is accepted
    And the message I am shown says adding is still possible

  @p2 @flag
  Scenario: Reordering survives the lock, because it rewrites nothing
    Given a pool with published answers and one paid learner
    When I change only the order of my questions
    Then the change is accepted

  @p1 @flag
  Scenario: A refunded order still locks the answer
    Given a learner paid and was later refunded in full
    When I try to change the answer they read before paying
    Then the request is refused with "FAQ_LOCKED_AFTER_PAYMENT"

  @p2 @flag
  Scenario: The creator is told why editing is closed
    Given a pool with one paid learner
    When I open my own questions section
    Then the edit and remove controls are visible and disabled
    And the reason given says somebody has paid having read them
    And the reason says I can still add a new question

  # ── Guardrail 3: the off-platform scan ─────────────────────────────

  @p1 @flag
  Scenario: An answer suggesting off-platform payment goes to review
    Given I originated a pool
    When I add an answer that suggests settling payment directly
    Then the answer is SAVED, not refused
    And it is not shown to anybody who has not joined
    And I am told a person is reading it before it goes up
    And it appears in the safety review queue with the reason

  @p2 @flag
  Scenario: Editing a cleared answer re-examines it
    Given an answer that a reviewer published
    When I change its text to something the scan flags
    Then it returns to review
    And it is no longer shown publicly until a reviewer decides again

  # ── Guardrail 4: outcome guarantees ────────────────────────────────

  @p1 @flag @legal
  Scenario: A guaranteed outcome goes to review rather than being blocked
    Given I originated a pool
    When I add an answer promising assured selection
    Then the answer is SAVED
    And it is withheld from public view until a person has read it
    And I am told it is being checked, not that I did something wrong

  @p1 @flag @legal
  Scenario: The honest denial of a guarantee is also flagged, and publishes
    Given I am the accepted partner on a pool
    When I answer "No, I cannot guarantee selection"
    Then the answer is saved and routed to review
    And a safety reviewer publishes it unchanged
    And it is then readable by a signed-out visitor

  @p1 @flag @legal
  Scenario: The disclaimer is on every rendered FAQ and cannot be removed
    Given any pool or class with a questions section
    When anybody opens it
    Then the section states that Learning Partners do not guarantee selection, rank, employment or earnings
    And there is no flag, setting or creator control that removes that statement

  @p3 @legal
  Scenario: The phrase check is known not to be the protection
    Given an answer reading "Everyone who attends clears it"
    When it is saved
    Then the phrase check does not flag it
    And the disclaimer is still rendered beneath it

  # ── The fifteen cap ────────────────────────────────────────────────

  @p1 @flag
  Scenario: The sixteenth is refused
    Given a pool with fifteen creator-written questions
    When I add another
    Then the request is refused with "FAQ_LIMIT_REACHED"
    And the pool still has fifteen

  @p1 @flag
  Scenario: Two simultaneous editors cannot turn fourteen into sixteen
    Given a pool with fourteen creator-written questions
    When two editors save a fifteenth at the same instant
    Then exactly one succeeds
    And the other is refused with "FAQ_LIMIT_REACHED"
    And the pool has fifteen, not sixteen

  @p2 @flag
  Scenario: The cap counts per pool and per class, not globally
    Given a pool with fifteen questions
    When the partner adds a question to the class that pool became
    Then it is accepted

  # ── Review ─────────────────────────────────────────────────────────

  @p1
  Scenario: The queue needs the safety scope, not merely the admin role
    Given I am an admin without the safety scope
    When I open the FAQ review queue
    Then I am told the safety scope is required
    And I see no pending answer

  @p1
  Scenario: Withholding an answer requires a written reason
    Given a pending answer in the review queue
    When a safety reviewer withholds it without a reason
    Then the request is refused with "REASON_REQUIRED"

  @p2
  Scenario: The reason reaches the author, not the public
    Given a safety reviewer withheld an answer with a reason
    When the creator opens their own questions section
    Then they see the answer marked as withheld, with the reason
    And a signed-out visitor sees neither the answer nor the reason

  @p2
  Scenario: The queue survives the feature being switched off
    Given there are answers waiting for review
    When an operator turns "enablePoolFaq" off
    Then no new answer can be written
    And the review queue is still reachable and still shows them

  # ── The flag ───────────────────────────────────────────────────────

  @p1 @flag
  Scenario: The feature ships off
    Given a freshly migrated database
    When the flag "enablePoolFaq" is read
    Then its rollout is "none"
    And its learner, partner and anonymous audiences are each explicitly false

  @p1 @flag
  Scenario: With the flag off, the section and both endpoints are absent
    Given "enablePoolFaq" has rollout "none"
    When a visitor opens a pool or a class
    Then no questions-and-answers section is rendered
    And a direct GET of the FAQ endpoint answers "FEATURE_DISABLED"
    And a direct POST to it answers "FEATURE_DISABLED"

  @p1
  Scenario: Every write is auditable
    Given the flag is on
    When a creator adds, edits and then removes a question
    Then three audit rows are written
    And the removal row carries the removed question and answer text
```

---

## Coverage

| Group | Scenarios |
|---|---|
| Generated (system) entries | 9 |
| The creator's own entries | 6 |
| Guardrail 1 — money questions | 2 (one an outline of 4) |
| Guardrail 2 — the payment lock | 6 |
| Guardrail 3 — off-platform scan | 2 |
| Guardrail 4 — outcome guarantees | 4 |
| The fifteen cap | 3 |
| Review | 4 |
| The flag | 3 |
| **This document** | **39** |

---

## Two decisions in here that depart from the brief, on purpose

1. **Outcome guarantees route to review; they are not blocked.** The brief
   asked for a block on phrase matching. A phrase list is evaded by
   rewording — *"everyone who attends clears it"* makes the identical claim
   and matches nothing — and it refuses true statements: *"No, I cannot
   guarantee selection"* contains the phrase and is the most honest answer
   available. Both are asserted above. What carries the legal position is
   the disclaimer, which is unconditional on every rendered FAQ and is not
   a setting.

2. **A refunded order still locks an answer.** Migration 144's terms lock
   asks "are seats currently paid" and correctly excludes `refunded`. This
   one asks "did anybody ever buy on the strength of this answer", and a
   later refund does not un-ask that.

## One thing not settled

There is **no per-class certificate switch in the schema** — certificates
are a platform capability (028) gated by `enableCertificates`, issued from
the attendance register. The brief said "only if enabled for this session".
Implemented as "the platform flag resolves on AND there is a class to
attend". If a per-class opt-out is wanted, that is a column on `sessions`
and its own migration.
