# Acceptance Criteria — Feed & Recommendation Engine (BDD)

Continues the numbering from `acceptance-criteria.md` (Features 1–8). 22 further scenarios covering the landing page, signal-driven personalisation for students, the mentor-side demand feed, and ranking guardrails.

Tags: `@p1` launch-blocking, `@p2` important, `@p3` later, `@flag` runtime-flag dependent, `@privacy` touches personal data.

---

## Feature 9: Landing page for anonymous visitors (cold start)

```gherkin
Feature: Landing page recommendations before sign-in

  @p1 @smoke
  Scenario: First-time visitor sees trending sessions
    Given I am an anonymous visitor with no history
    When I open the landing page
    Then I see up to 6 trending sessions from enabled verticals
    And trending is ranked by seats filled in the last 7 days
    And each card shows price, seat progress and mentor verified badge

  @p1
  Scenario: Anonymous searches shape the same-visit feed
    Given I am an anonymous visitor
    When I search for "kubernetes" and then return to the landing page
    Then the feed places container and DevOps sessions above general trending
    And the feed shows a "based on your search" label

  @p2
  Scenario: Visitor location and language shape the default vertical
    Given I am an anonymous visitor from Bihar
    When I open the landing page
    Then BPSC and BHU sessions appear above unrelated verticals
    And the language toggle defaults to Hindi with English available

  @p2 @privacy
  Scenario: Anonymous signals are session-scoped only
    Given I searched for "kubernetes" as an anonymous visitor
    When my browser session ends and I return later
    Then no personalised history is applied
    And I see the default trending feed
```

---

## Feature 10: Student feed driven by engagement signals

```gherkin
Feature: Personalised student feed

  Background:
    Given I am a signed-in student with interests "BPSC" and "Biology"
    And sessions exist across BPSC, BHU-Entrance, CUET and QA verticals

  @p1 @smoke
  Scenario: Feed blends interests, recency and popularity
    When I open my feed
    Then sessions matching my interests appear first
    And each ranked group is ordered by seat momentum and mentor rating
    And no more than 2 consecutive cards come from the same mentor

  @p1
  Scenario: Like boosts similar sessions
    Given my feed contains "BPSC mains answer writing"
    When I like that session
    Then sessions sharing its syllabus tags rank higher on my next feed load
    And the liked session is added to my saved list

  @p1
  Scenario: Dislike suppresses similar sessions
    Given my feed contains "CUET crash revision"
    When I dislike that session
    Then that session is removed from my feed
    And sessions sharing its primary tags are down-ranked for 30 days
    And I am asked an optional one-tap reason

  @p2
  Scenario: Recent searches feed the recommendation set
    Given I searched for "answer writing" and "biology diagrams" this week
    When I open my feed
    Then a "from your recent searches" row appears
    And it contains sessions matching those queries
    And the row disappears once I clear my search history

  @p2
  Scenario: Demo-clip watch behaviour is a positive signal
    Given a mentor demo clip is 60 seconds long
    When I watch more than 30 seconds of it
    Then that mentor's sessions rank higher in my feed
    And watching under 5 seconds records no signal

  @p2
  Scenario: Completing a session recommends the next step
    Given I completed "BPSC prelims strategy"
    When I open my feed
    Then a "continue your preparation" row appears
    And it recommends mains-stage sessions before prelims-stage ones

  @p2
  Scenario: Following a mentor surfaces their new sessions
    Given I follow the mentor "S. Devi"
    When she publishes a new session in an enabled vertical
    Then it appears in a "from mentors you follow" row
    And I receive one notification, not one per channel

  @p2
  Scenario: Explicit not-interested hides a topic
    Given my feed contains QA automation sessions
    When I choose "not interested in this topic"
    Then QA automation sessions no longer appear in my feed
    And the choice is reversible from my feed settings

  @p1
  Scenario: Cold-start student with no signals
    Given I am a newly registered student with interests but no activity
    When I open my feed
    Then I see interest-matched sessions plus trending sessions
    And the feed is never empty

  @p2
  Scenario: Feed excludes sessions I cannot join
    Given a session is full and already running
    And another session is in a dormant vertical
    When I open my feed
    Then neither session appears
    And sessions closing soon are labelled "closing soon"
```

---

## Feature 11: Mentor-side feed (demand signals)

```gherkin
Feature: Mentor sees demand, not just their own listings

  Background:
    Given I am a verified mentor in the "BPSC" vertical

  @p1
  Scenario: Mentor sees unmet demand in their vertical
    When I open my mentor dashboard
    Then I see the top learner search terms in my vertical for the last 30 days
    And each term shows search volume and how many sessions currently serve it
    And terms with high volume and low supply are highlighted

  @p2
  Scenario: Mentor gets a suggested session topic
    Given "essay structure" has high search volume and no live session
    When I open my mentor dashboard
    Then I see a suggested topic card for "essay structure"
    And I can create a session pre-filled from that suggestion

  @p2
  Scenario: Mentor sees the matching learner pool
    Given 40 learners have interest "BPSC" and intent marked high
    When I open the learner discovery panel
    Then I see the count and aggregate skill breakdown of that pool
    And I do not see personal contact details of individual learners

  @p2
  Scenario: Mentor sees performance benchmarks
    When I open my mentor dashboard
    Then I see my fill rate, average rating and completion rate
    And each is compared against the vertical median
    And peer data is aggregated, never named

  @p2
  Scenario: Mentor feed reflects their own session health
    Given one of my sessions is 2 seats below its floor with 24 hours left
    When I open my dashboard
    Then that session is surfaced first with an "at risk" label
    And I am offered actions to share it or lower the floor
```

---

## Feature 12: Ranking transparency and guardrails

```gherkin
Feature: Recommendation guardrails

  @p2
  Scenario: Verified mentors outrank unverified ones
    Given two sessions have identical tags and seat momentum
    And one mentor is verified and the other is not
    When the feed ranks them
    Then the verified mentor's session ranks higher

  @p2
  Scenario: Learner can see why a session was recommended
    Given a session appears in my feed
    When I open its "why am I seeing this" hint
    Then I see the signal that surfaced it, such as an interest, search or follow

  @p2 @flag
  Scenario: Ranking weights are tunable at runtime
    Given I am signed in as an admin
    When I change the weight of the popularity signal
    Then the feed ranking reflects the new weight on next load
    And no deployment is required

  @p1 @privacy
  Scenario: Learner can view and clear their signal history
    Given I have likes, dislikes and search history recorded
    When I open my privacy settings
    Then I can see what signal categories are stored
    And I can clear them
    And my feed falls back to interest-based recommendations afterwards

  @p2 @privacy
  Scenario: Personalisation can be switched off entirely
    Given I am a signed-in student
    When I turn off personalised recommendations
    Then my feed shows only interest-matched and trending sessions
    And no engagement signals are recorded while it is off

  @p3
  Scenario: Feed does not optimise for time-on-app
    Given I have been browsing the feed for 20 minutes
    When the feed refreshes
    Then no infinite-scroll autoplay is triggered
    And I see a prompt suggesting I join a session rather than keep browsing
```

---

## Coverage summary (Features 9–12)

| Area | Scenarios | Key cases |
|---|---|---|
| Landing page / cold start | 4 | Trending, same-visit search signal, location + language, session-scoped anonymity |
| Student feed signals | 10 | Like, dislike, search history, watch depth, progression, follows, not-interested, cold start, exclusions, diversity cap |
| Mentor demand feed | 5 | Unmet demand terms, suggested topics, aggregate learner pool, benchmarks, at-risk sessions |
| Ranking guardrails | 6 | Verified priority, explainability, tunable weights, clear history, opt-out, no time-on-app optimisation |
| **Total** | **25** | Combined with Features 1–8: **66 scenarios** |

---

## Two design notes worth deciding before building this

**1. Signal storage is personal data.** Likes, dislikes, search history and watch behaviour tied to an identified user fall under India's DPDP Act. The `@privacy` scenarios above (view, clear, opt-out) aren't nice-to-haves — they're the compliance surface. Build them with the feed, not after.

**2. An engagement-optimised feed can work against your own users.** Instagram and YouTube optimise for time-on-app because ads pay per impression. You earn when someone *joins a session and it runs* — and your users are aspirants who should be studying, not scrolling. Those goals diverge. The last scenario encodes that deliberately: rank for *join intent*, not dwell time. Worth being explicit about it in the ranking weights, because the default instinct copied from social apps would quietly optimise for the wrong thing.
