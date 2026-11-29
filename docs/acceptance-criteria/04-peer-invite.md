# Acceptance Criteria — Peer-Invite Pooling & Unified Discovery (BDD)

Continues from Features 1–15. 21 further scenarios covering the flow where a learner wants a niche topic no mentor has listed, gathers a paying peer group by invitation, and only then recruits a mentor — plus discovery that shows mentor-created and student-created campaigns side by side.

Worked example used throughout: **"Forward Deployment Engineer (FDE)"** — a niche, higher-ticket professional topic with a market rate around **₹7,000 total** for a small group.

Tags: `@p1` launch-blocking, `@p2` important, `@p3` later, `@flag` runtime-flag dependent.

---

## Feature 16: Peer-invite pooling for a niche topic

```gherkin
Feature: A learner gathers a paying peer group, then recruits a mentor

  Background:
    Given the flag "enableConsumerPoolingAndInvites" is on
    And I am a signed-in student
    And no live session exists for "Forward Deployment Engineer"

  @p1 @smoke
  Scenario: Learner creates a demand campaign for an unserved topic
    When I search for "Forward Deployment Engineer" and see no results
    And I create a demand campaign for that topic in vertical "Tech"
    Then the campaign is created with status "gathering_learners"
    And it shows "no mentor yet" and "0 learners joined"
    And I am prompted to invite peers to make it viable

  @p1
  Scenario: Market-rate guidance is shown at creation
    When I create a demand campaign for "Forward Deployment Engineer"
    Then I am shown indicative market rate guidance of about 7000 for the group
    And I am shown the resulting per-learner price for group sizes 5, 7 and 10
    And I can accept the suggested per-learner price or set my own

  @p1
  Scenario: Learner invites peers at creation time
    Given I am creating a demand campaign for "Forward Deployment Engineer"
    When I generate an invite link and send it to 10 peers
    Then each invite is tracked with status "sent"
    And the campaign records me as the originator

  @p1
  Scenario: Learner invites more peers after creation
    Given my demand campaign is "gathering_learners" with 3 learners joined
    When I generate a fresh invite link
    Then the new link is valid
    And previously joined learners are unaffected

  @p1
  Scenario: Invited peer accepts and joins the pool
    Given I have received an invite link for "Forward Deployment Engineer" at 1000 per learner
    When I accept the invite
    Then I am added to the pool as a committed learner
    And the pool count increases by 1
    And the pooled value increases by 1000
    And no payment is captured yet

  @p2
  Scenario: Invited peer declines or the link expires
    Given I have received an invite link
    When I decline the invite
    Then the invite status becomes "declined"
    And the pool count does not change
    And an unused invite link expires after 14 days

  @p1
  Scenario: Pooled value is visible and rises as peers join
    Given a demand campaign at 1000 per learner
    When 7 learners have joined
    Then the campaign shows "7 learners · pooled value 7000"
    And the per-learner price remains 1000 for everyone
    And prospective mentors see the pooled value, not individual identities

  @p1
  Scenario: Campaign becomes mentor-claimable once it is viable
    Given a demand campaign has a viability marker of 7000
    And the pooled value is 6000 with 6 learners
    When a 7th learner joins and the pooled value reaches 7000
    Then the campaign status becomes "open_to_mentors"
    And matching verified mentors in vertical "Tech" are notified once
    And the campaign appears in the mentor demand feed

  @p1
  Scenario: Learner invites mentors directly
    Given my demand campaign is "open_to_mentors" with pooled value 7000
    When I invite 3 named verified mentors
    Then each receives one invitation showing topic, pooled value and learner count
    And I cannot see their contact details, only their public profiles

  @p1
  Scenario: Mentor accepts and the pot locks
    Given a demand campaign is "open_to_mentors" with 7 learners and pooled value 7000
    And I am a verified mentor in vertical "Tech"
    When I accept it and submit a 3-milestone outline
    Then the campaign status becomes "mentor_accepted"
    And the per-learner price is locked at 1000
    And all 7 learners are notified to complete payment

  @p1
  Scenario: Learners convert to paid seats and the session confirms
    Given a campaign is "mentor_accepted" at 1000 per learner with 7 committed
    When 6 of the 7 complete payment and the floor is 5
    Then the session becomes "confirmed"
    And it runs with 6 learners
    And the unpaid learner loses their seat after the payment window closes

  @p2
  Scenario: Late joiner pays the same locked price
    Given a session confirmed from a demand campaign at 1000 per learner
    When an additional learner joins before the deadline
    Then they pay exactly 1000
    And the mentor's pooled payout increases accordingly

  @p2
  Scenario: Campaign never reaches viability
    Given a demand campaign has been "gathering_learners" for 30 days
    And the pooled value is below the viability marker
    Then the campaign expires
    And all committed learners are notified
    And no payment was ever captured

  @p2
  Scenario: Joined learner can also invite others
    Given I joined a demand campaign via an invite link
    When I generate my own invite link for the same campaign
    Then the link works
    And the campaign records the invite chain up to 3 levels deep

  @p2
  Scenario: Invite abuse guard
    Given I have sent 50 invites in the last 24 hours
    When I attempt to generate another invite link
    Then the request is rejected with reason "invite_limit_reached"

  @p2
  Scenario: Prospective joiner can see who is already in the pool
    Given a demand campaign has 5 committed learners
    When I open the campaign from an invite link
    Then I see the count, the aggregate background mix and the pooled value
    And I do not see individual names unless a learner has opted to be visible
```

---

## Feature 17: Unified discovery across both origins

```gherkin
Feature: Search returns mentor-created and student-created campaigns together

  Background:
    Given a mentor-created confirmed session exists for "Forward Deployment Engineer" at 1499
    And a student-created demand campaign exists for "Forward Deployment Engineer" at 1000 per learner
      with 7 learners and status "open_to_mentors"

  @p1 @smoke
  Scenario: One search shows both origins
    When I search for "FDE"
    Then I see both the mentor-created session and the student-created campaign
    And each result is labelled with its origin
    And each shows its current state clearly

  @p1
  Scenario: States are distinguishable at a glance
    When I search for "Forward Deployment Engineer"
    Then the mentor-created result shows "confirmed · mentor assigned · starts on a date"
    And the student-created result shows "gathering · no mentor yet · 7 learners pooled"
    And I understand which one I can start immediately

  @p1
  Scenario Outline: Learner chooses either origin by preference
    Given both a mentor-created session and a student-created campaign match my search
    When I join the "<choice>" option
    Then I am enrolled in that one only
    And the other remains available to me

    Examples:
      | choice            |
      | mentor_created    |
      | student_requested |

  @p2
  Scenario: Filter results by origin
    When I search for "FDE" and filter by origin "student requested"
    Then only student-created campaigns are shown
    And the mentor-created session is excluded

  @p2
  Scenario: Default ranking favours actionable results
    Given a confirmed mentor session and a gathering student campaign both match equally
    When results are ranked by default relevance
    Then the confirmed session ranks above the gathering campaign
    And the gathering campaign still appears on page 1 when the text match is stronger

  @p2
  Scenario: Joining a gathering campaign notifies on mentor acceptance
    Given I joined a student-created campaign with no mentor yet
    When a verified mentor accepts it
    Then I am notified with the mentor's profile and the milestone outline
    And I am asked to complete payment at the locked price
```

---

## Coverage summary (Features 16–17)

| Area | Scenarios | Key cases |
|---|---|---|
| Peer-invite pooling | 15 | No-mentor start, market-rate guidance, invite at creation and after, accept/decline/expiry, rising pooled value at fixed per-head price, viability marker unlocks mentors, direct mentor invites, mentor accept locks the pot, conversion to paid seats, late joiner same price, expiry with no money taken, invite chain depth, abuse guard, pool visibility with privacy |
| Unified discovery | 6 | Both origins in one search, distinguishable states, learner choice, origin filter, actionable-first ranking, notification when a mentor accepts |
| **Total** | **21** | Combined with Features 1–15: **110 scenarios** |

---

## Two things this flow decides for you

**1. It fixes the cold-start problem, and that's the real win here.** No mentor will speculatively create an FDE session — the audience is invisible to them. But a mentor *will* accept a group of 7 learners already committed at ₹1,000 each, because the pooled value is visible and the work is de-risked. So demand aggregation happens before supply is asked to commit. That inverts the usual marketplace chicken-and-egg, and it's the strongest structural idea in the whole design.

**2. It opens a much better price tier than exam prep.** The ₹99 exam session and the ₹7,000 FDE group are the same mechanic at very different economics. A ₹7k pot on one session is roughly 70 exam seats' worth of revenue for the same operational effort. Whichever way you launch, worth knowing that the professional/tech verticals carry far better unit economics per session — which matters given that thin margins are what killed most edtech.

**One rule kept intact:** the per-learner price stays **fixed for everyone** and locks when the mentor accepts; the *pot* grows as more people join, the *price* doesn't move. That preserves your no-disputes rule and keeps late joiners from feeling penalised or advantaged.
