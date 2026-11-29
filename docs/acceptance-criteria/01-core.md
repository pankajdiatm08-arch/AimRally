# Acceptance Criteria — BDD / Gherkin

30 scenarios across 8 feature areas. Written to be pasted into Cucumber / Behave / SpecFlow with minimal edits. Tags: `@p1` = launch-blocking, `@p2` = important, `@p3` = later. `@flag` = depends on a runtime feature flag.

---

## Feature 1: Student profile & interests

```gherkin
Feature: Student profile and interest selection

  Background:
    Given the platform has the verticals "BPSC", "BHU-Entrance" and "CUET" enabled
    And the verticals "Gym", "Dietician" and "GATE" are dormant

  @p1 @smoke
  Scenario: Student creates a profile with a single interest
    Given I am a signed-in user with no profile
    When I create a student profile with name "Ravi" and interest "BPSC"
    Then my profile is saved with role "consumer"
    And my interests contain "BPSC"
    And my home feed shows only sessions from enabled verticals

  @p1
  Scenario: Student selects multiple interests across subjects
    Given I am a signed-in student
    When I set my interests to "BPSC" and "Biology"
    Then both interests are saved
    And my feed shows sessions matching either interest
    And sessions matching both rank above sessions matching one

  @p2
  Scenario: Student cannot select a dormant vertical
    Given the vertical "Gym" is dormant
    When I open the interest picker
    Then "Gym" is not listed as a selectable interest

  @p2
  Scenario Outline: Interest drives personalised recommendations
    Given I am a student with interest "<interest>"
    When I open my home feed
    Then the top recommended session belongs to category "<expected_category>"

    Examples:
      | interest | expected_category |
      | BPSC     | BPSC              |
      | Biology  | BHU-Entrance      |
      | CUET     | CUET              |
```

---

## Feature 2: Mentor profile & verification

```gherkin
Feature: Mentor profile creation and verification

  @p1 @smoke
  Scenario: Mentor submits a profile with proof of rank
    Given I am a signed-in user with role "consumer"
    When I submit a mentor profile with claimed title "BPSC 2024 Mains Qualifier"
    And I upload a result document and a government ID
    And I declare my service status as "selected_not_joined"
    Then a verification submission is created with status "pending"
    And my documents are stored in a private bucket
    And I cannot publish a session yet

  @p1
  Scenario: Unverified mentor is blocked from publishing
    Given I am a mentor with verification status "pending"
    When I attempt to publish a session
    Then the request is rejected with reason "verification_pending"
    And no session is created

  @p1
  Scenario: Admin approval promotes the mentor
    Given a verification submission exists with status "pending"
    And I am signed in as an admin
    When I approve the submission
    Then the submitting user's role becomes "provider"
    And a verified mentor record is created
    And the mentor can publish sessions

  @p1
  Scenario: Serving government employee is flagged for review
    Given a mentor submits verification with service status "serving"
    When an admin opens the review queue
    Then the submission shows a conduct-rule compliance warning
    And approval requires an explicit acknowledgement

  @p2
  Scenario: Rejected mentor keeps consumer role
    Given a verification submission exists with status "pending"
    When an admin rejects it with note "result document unreadable"
    Then the submitter's role remains "consumer"
    And the rejection note is visible to the submitter
```

---

## Feature 3: Hyper-profile view (LinkedIn + Instagram + YouTube style)

```gherkin
Feature: Rich mentor profile page

  @p1
  Scenario: Profile shows credential and outcome summary
    Given a verified mentor "S. Devi" with title "CUET 2025 99.2 percentile"
    When I view her profile
    Then I see her verified credentials
    And I see completed session count, average rating and total learners taught
    And I see a verified badge

  @p2
  Scenario: Profile shows short demo clips
    Given a mentor has uploaded 3 demo clips
    When I view the profile
    Then the clips render in a scrollable reel
    And each clip shows duration and view count
    And I can play a clip without leaving the profile

  @p2
  Scenario: Newcomer must upload a demo to gain traction
    Given I am a newly verified mentor with 0 completed sessions
    When I open my profile dashboard
    Then I am prompted to upload at least one demo clip
    And my profile is marked "New — demo available" once uploaded

  @p2
  Scenario: Established mentor may skip the demo requirement
    Given I am a verified mentor with credential tier "top_institution"
    When I open my profile dashboard
    Then the demo upload is optional
    And my profile shows my institution credential instead of a demo prompt

  @p2
  Scenario: Rating updates after a completed session
    Given a mentor has an average rating of 4.6 from 10 sessions
    When a learner who attended submits a rating of 5
    Then the mentor's average rating recalculates to 4.64
    And the rating count becomes 11
    And only learners with verified attendance can rate
```

---

## Feature 4: Deep search with cross-pollination recommendations

```gherkin
Feature: Search and recommendation engine

  Background:
    Given sessions exist for "Kubernetes for SDETs", "Docker fundamentals",
      "Helm and CI pipelines", "BPSC mains answer writing" and "BHU UET biology"

  @p1 @smoke
  Scenario: Deep fuzzy search matches beyond the title
    When I search for "kubernetes"
    Then the results include "Kubernetes for SDETs"
    And results also match against mentor bios, milestone text and syllabus tags

  @p1
  Scenario: Search surfaces same-category and related recommendations
    When I search for "kubernetes"
    Then I see a "same category" group containing "Docker fundamentals"
    And I see a "related" group containing "Helm and CI pipelines"
    And the related group is ranked by shared syllabus tags

  @p2
  Scenario: Result preview shows how the session will run
    When I open the search result "Kubernetes for SDETs"
    Then I see the milestone outline of what will be covered
    And I see the session mode, duration and seat progress
    And I see what I will leave the session with

  @p2
  Scenario: No-match search suggests adjacent topics
    When I search for "zzzznotopic"
    Then I see an empty-state message
    And I am shown up to 5 popular sessions from my interests

  @p2
  Scenario Outline: Filter and paginate results
    Given 30 sessions match my search
    When I filter by pool size "<pool>" and difficulty "<difficulty>"
    And I set page size to 10 and open page 2
    Then I see at most 10 results
    And every result matches the selected filters

    Examples:
      | pool           | difficulty   |
      | Small (1-20)   | intermediate |
      | Medium (21-50) | advanced     |
```

---

## Feature 5: Campaign creation and the flexible floor

```gherkin
Feature: Mentor creates a session with a target and a minimum floor

  @p1 @smoke
  Scenario: Mentor creates a session with target 10 and floor 5
    Given I am a verified mentor
    When I create a session with seat target 10 and minimum floor 5 at price 99
    Then the session is created with status "open"
    And learners see "0 of 10 joined, runs at 5"

  @p1
  Scenario: Session confirms when the floor is reached
    Given a session has target 10 and floor 5
    And 4 learners have paid
    When a 5th learner pays
    Then the session status becomes "confirmed"
    And all joined learners are notified that the session will run

  @p1
  Scenario: Session runs at the floor even if the target is not met
    Given a session is "confirmed" with 6 of 10 seats filled
    When the join deadline passes
    Then the session still runs with 6 learners
    And no learner is refunded

  @p1
  Scenario: Session below the floor does not run
    Given a session has floor 5
    And only 3 learners have paid when the deadline passes
    Then the session status becomes "unfilled"
    And each learner receives their amount as wallet credit
    And each learner is told they may request a bank refund instead

  @p2
  Scenario: Mentor cannot set a floor above the target
    Given I am a verified mentor
    When I create a session with seat target 8 and minimum floor 10
    Then the request is rejected with reason "floor_exceeds_target"

  @p2 @flag
  Scenario: Mentor applies a discount when the flag is enabled
    Given the flag "enableMentorDiscounts" is on
    And I am a verified mentor with a session priced at 199
    When I apply a 25 percent discount
    Then new learners see the price 149
    And learners who already paid 199 are unaffected
```

---

## Feature 6: Session delivery modes

```gherkin
Feature: Multi-mode session delivery

  @p1 @smoke
  Scenario Outline: Session runs in the selected mode
    Given a confirmed session with mode "<mode>"
    When the scheduled time arrives and I join
    Then the "<mode>" interface loads
    And I can see the participant list

    Examples:
      | mode       |
      | video      |
      | audio      |
      | chat       |
      | whiteboard |

  @p1
  Scenario: Group video call shows all participants
    Given a confirmed session with mode "video" and 6 joined learners
    When the session starts
    Then I see a participant grid with the mentor pinned
    And I can mute my microphone and toggle my camera

  @p2
  Scenario: Whiteboard is shared live with all participants
    Given a session with mode "whiteboard" is live
    When the mentor draws on the board
    Then all learners see the update within 2 seconds
    And the mentor can grant a learner permission to draw

  @p2
  Scenario: Chat is available in every mode
    Given a live session in any mode
    When I send a chat message
    Then all participants see it with my display name and timestamp

  @p2
  Scenario: Low bandwidth degrades gracefully
    Given I am in a "video" session
    When my connection drops below the video threshold
    Then I am switched to audio-only with a notice
    And I remain in the session

  @p3
  Scenario: 360 or immersive mode is gated by a flag
    Given the flag "enable360Sessions" is off
    When a mentor creates a session
    Then "360 video" is not offered as a mode option

  @p2
  Scenario: Session recording is available for catch-up
    Given a session has ended and recording was enabled
    Then attendees can access the recording
    And a learner who joins a later phase sees the recording as catch-up material
```

---

## Feature 7: Dormant verticals via runtime feature flags

```gherkin
Feature: Verticals switch on and off at runtime

  @p1
  Scenario: Dormant vertical is invisible to learners
    Given the vertical "Dietician" is dormant
    When a learner browses categories
    Then "Dietician" does not appear
    And no session can be created in it

  @p1
  Scenario: Enabling a vertical requires no redeploy
    Given the vertical "GATE" is dormant
    And I am signed in as an admin
    When I switch "GATE" on
    Then "GATE" appears in the learner category list on next load
    And mentors can create GATE sessions
    And no deployment was required

  @p2
  Scenario: Disabling a vertical preserves existing sessions
    Given the vertical "CUET" is enabled with 2 live sessions
    When an admin switches "CUET" off
    Then the 2 live sessions continue for enrolled learners
    And "CUET" is hidden from new browsing and creation
```

---

## Feature 8: Wallet, refunds and escrow

```gherkin
Feature: Money handling

  @p1 @smoke
  Scenario: Payment is held until the session is confirmed
    Given I join a session priced at 99
    When my payment is captured
    Then my order status becomes "paid_held"
    And the amount is not yet released to the mentor

  @p1
  Scenario: Duplicate payment events never double count
    Given my payment for a session has already been recorded
    When the same gateway event is received again
    Then the event is ignored
    And the seat count does not change

  @p1
  Scenario: Cancelled session credits the wallet
    Given I paid 99 for a session
    When the mentor cancels the session
    Then 99 is credited to my wallet
    And I am shown the option to request a bank refund instead

  @p2
  Scenario: Large amount or grievance routes to a real refund
    Given I paid 1499 for a session that was cancelled
    When I submit a grievance through the portal
    Then a refund request is created for admin review
    And the outcome and reason are recorded

  @p2
  Scenario: Wallet credit can pay for another session
    Given my wallet balance is 99
    When I join a session priced at 149
    Then 99 is taken from my wallet
    And I am asked to pay the remaining 50

  @p1
  Scenario: Funds release only after the session runs
    Given a session ran with 6 learners at 99 each
    When an admin releases the funds
    Then all 6 orders become "released"
    And the mentor payout is recorded
```

---

## Coverage summary

| Area | Scenarios | Notes |
|---|---|---|
| Student profile & interests | 4 | Multi-interest, dormant-vertical guard, feed ranking |
| Mentor profile & verification | 5 | Proof upload, publish block, promotion, serving-govt flag |
| Hyper-profile view | 5 | Credentials + reels + demo rules + verified-attendance ratings |
| Deep search & recommendations | 5 | Fuzzy deep match, same-category vs related, filters, empty state |
| Campaign & flexible floor | 6 | Target 10 / floor 5, runs at floor, unfilled → wallet, discounts |
| Session delivery modes | 7 | Video, audio, chat, whiteboard, degradation, recording, 360 gated |
| Dormant verticals | 3 | Runtime on/off, no redeploy, live sessions preserved |
| Wallet & escrow | 6 | Held funds, idempotency, wallet credit, grievance refund, release |
| **Total** | **41** | |

### Suggested test order for launch
1. All `@p1 @smoke` first — profile creation, verification, session creation, join-and-pay, one delivery mode.
2. Then `@p1` — the floor logic and the money paths (these carry the most risk).
3. `@p2` and `@p3` after the first real sessions have run.
