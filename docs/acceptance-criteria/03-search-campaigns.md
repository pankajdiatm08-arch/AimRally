# Acceptance Criteria — Search Fallback & Dual-Sided Campaign Creation (BDD)

Continues from Features 1–12. 20 further scenarios: search as the escape hatch when recommendations miss, and campaign creation from **both** sides — mentor-led (supply) and student-led (demand).

Tags: `@p1` launch-blocking, `@p2` important, `@p3` later, `@flag` runtime-flag dependent.

---

## Feature 13: Search as the fallback when recommendations miss

```gherkin
Feature: Text search, filtering and pagination as an escape hatch

  Background:
    Given I am a signed-in student
    And sessions exist across BPSC, BHU-Entrance, CUET and QA verticals

  @p1 @smoke
  Scenario: Feed offers an explicit route to search
    Given my feed does not contain what I am looking for
    When I select "not finding it? search instead"
    Then the search view opens with my last query pre-filled if one exists
    And my active feed filters are carried over as starting filters

  @p1
  Scenario: Text search overrides personalisation
    Given my feed is personalised towards BPSC
    When I search for "kubernetes"
    Then results are ranked by text relevance, not by my interests
    And a notice states that personalisation is not applied to search results

  @p1
  Scenario: Combine text search with filters and pagination
    Given 30 sessions match the query "answer writing"
    When I filter by pool size "Small (1-20)" and difficulty "advanced"
    And I set page size to 10
    And I open page 2
    Then I see at most 10 results
    And every result matches the query and both filters
    And the pagination footer shows Prev, page numbers and Next

  @p2
  Scenario Outline: Sort search results
    Given search results exist for "biology"
    When I sort by "<sort>"
    Then results are ordered by "<field>" in "<direction>" order

    Examples:
      | sort              | field          | direction  |
      | Most relevant     | relevance      | descending |
      | Price low to high | price          | ascending  |
      | Closing soon      | join deadline  | ascending  |
      | Highest rated     | mentor rating  | descending |
      | Newest            | published date | descending |

  @p2
  Scenario: Filters persist while the query changes
    Given I have filtered by difficulty "advanced"
    When I change my search text from "biology" to "botany"
    Then the difficulty filter remains applied
    And the page resets to page 1

  @p2
  Scenario: Clearing filters is one action
    Given I have applied three filters
    When I select "clear all filters"
    Then all filters are removed
    And the result count updates to the unfiltered total

  @p2
  Scenario: Save a search and be notified on a match
    Given I searched for "essay structure" and got no results
    When I save the search
    Then I am notified once when a matching session is published
    And I can manage or delete saved searches from my profile

  @p1
  Scenario: Zero results routes to demand creation
    Given I search for "BPSC Bihar special geography"
    And no session matches
    Then I see an empty state
    And I am offered the action "request this session"
    And selecting it opens student campaign creation pre-filled with my query
```

---

## Feature 14: Student-created demand campaigns

```gherkin
Feature: A student can create a campaign that mentors claim

  Background:
    Given the flag "enableStudentCampaigns" is on
    And I am a signed-in student

  @p1 @smoke
  Scenario: Student creates a demand campaign
    When I create a request for topic "BPSC Bihar special geography"
      with vertical "BPSC", preferred budget 149 and desired group size 10
    Then a student campaign is created with status "gathering_interest"
    And it is visible to verified mentors in the BPSC vertical
    And it is visible to other students to join

  @p1
  Scenario: Other students join a demand campaign
    Given a student campaign exists with 3 interested learners and a floor of 5
    When I join the campaign as an interested learner
    Then the interested count becomes 4
    And no payment is taken yet
    And I am notified when a mentor accepts

  @p1
  Scenario: Campaign becomes claimable once interest reaches the floor
    Given a student campaign has a floor of 5 and 4 interested learners
    When a 5th learner registers interest
    Then the campaign status becomes "open_to_mentors"
    And matching verified mentors are notified once

  @p1
  Scenario: Mentor claims a demand campaign
    Given a student campaign is "open_to_mentors" with 6 interested learners
    And I am a verified mentor in that vertical
    When I claim it and propose a price of 149 with a 3-milestone outline
    Then the campaign status becomes "mentor_proposed"
    And all interested learners are notified with the proposal and outline

  @p1
  Scenario: Interested learners convert to paying seats
    Given a campaign is "mentor_proposed" at 149
    When 5 of the 6 interested learners pay
    And the floor of 5 is met
    Then the campaign converts to a confirmed session
    And it behaves identically to a mentor-created session from this point

  @p2
  Scenario: Multiple mentors propose and the pool chooses
    Given a student campaign is "open_to_mentors"
    When two verified mentors submit proposals
    Then interested learners see both proposals side by side
    And each proposal shows price, outline, mentor rating and verified credentials
    And the proposal with the most learner commitments within 72 hours is accepted
    And learners never bid against each other on price

  @p2
  Scenario: Mentor proposal above the stated budget is flagged
    Given a student campaign states a preferred budget of 149
    When a mentor proposes 399
    Then the proposal is accepted but labelled "above requested budget"
    And learners are shown the difference before committing

  @p2
  Scenario: Demand campaign expires unfulfilled
    Given a student campaign has been "gathering_interest" for 30 days
    And it has not reached its floor
    Then the campaign expires
    And interested learners are notified and offered similar live sessions
    And no money was ever taken

  @p2
  Scenario: Student cannot create a campaign in a dormant vertical
    Given the vertical "Gym" is dormant
    When I attempt to create a demand campaign in "Gym"
    Then the request is rejected
    And "Gym" is not offered in the vertical picker

  @p2
  Scenario: Duplicate demand campaigns are merged
    Given a student campaign exists for "BPSC essay structure" with 4 interested learners
    When I create a campaign with a near-identical topic in the same vertical
    Then I am shown the existing campaign first
    And I am offered to join it instead of creating a duplicate

  @p2
  Scenario: Spam guard on campaign creation
    Given I have created 3 demand campaigns in the last 24 hours
    When I attempt to create a fourth
    Then the request is rejected with reason "daily_limit_reached"

  @p3
  Scenario: Demand campaigns feed mentor topic suggestions
    Given 5 demand campaigns exist for "answer writing" in BPSC
    When a verified BPSC mentor opens their dashboard
    Then "answer writing" appears as a high-demand suggested topic
    And the mentor can create a session that auto-links to those campaigns
```

---

## Feature 14b: The pool's creator chooses its partner (migration 265)

Anyone can start a pool. A verified partner can offer to teach it, be invited by name to offer, and the person who started it decides who teaches it. Behind `enablePoolPartnerChoice`, shipped off (`rollout = 'none'`) and read for the whole platform, because a pool has two sides. While it is off, the first verified partner to accept takes the pool, exactly as before.

Proven by migration 265's own rolled-back proof, `src/lib/db/pglite/poolPartnerChoice265.test.ts` (real `authenticated` role) and `src/lib/db/mock/poolPartnerChoice265.test.ts`.

```gherkin
Feature: The person who started a pool chooses who teaches it

  Background:
    Given a learner started a pool "BPSC Mains answer writing" in the BPSC track
    And the pool is "open_to_mentors" with 3 members at Rs 999 each
    And the price is the same for every member and cannot be changed by an offer

  @p1 @spec
  Scenario: A verified partner offers to teach an open pool
    Given the flag "enablePoolPartnerChoice" has rollout "all"
    And I am a partner verified in BPSC who is not in the pool
    When I offer to teach it with the plan "Week 1 structure, week 2 timed drills, week 3 feedback"
    Then my offer is recorded with that plan and no price
    And the person who started the pool is told a partner offered
    And I can withdraw my offer while it is open
    And I cannot hold two open offers on the same pool

  @p1 @spec
  Scenario: A partner in another track cannot offer
    Given the flag "enablePoolPartnerChoice" has rollout "all"
    And I am a partner verified only in CUET
    When I offer to teach the BPSC pool
    Then I am refused with "NOT_VERIFIED_IN_DOMAIN"

  @p1 @spec
  Scenario: Any verified partner may offer on an "Anything else" pool
    Given the flag "enablePoolPartnerChoice" has rollout "all"
    And the pool is in the "general" track
    And I am a verified partner holding no credential for "general"
    When I open the pool's page
    Then I am offered "Offer to teach this pool"
    And my face on the creator's list carries no verified seal, because "general" carries no credential

  @p1 @spec
  Scenario: The creator invites a partner by username
    Given the flag "enablePoolPartnerChoice" has rollout "all"
    And I started the pool
    When I invite "@Anita.BPSC" by username
    Then the partner with that username is asked to offer and is notified once
    And inviting the same partner again sends nothing new
    And a username that is not a verified BPSC partner is refused with "PARTNER_NOT_ELIGIBLE"
    And an unknown username is refused with "NOT_FOUND"
    And a member who did not start the pool cannot invite anyone

  @p1 @smoke @spec
  Scenario: The creator chooses one offer
    Given the flag "enablePoolPartnerChoice" has rollout "all"
    And two verified BPSC partners have offered
    When I, who started the pool, choose "Anita"
    Then the pool becomes "mentor_accepted" with Anita as its partner and her plan as its outline
    And the other offer closes and that partner is told
    And every member is told the price is locked and that there is nothing to pay yet
    And Anita schedules the class exactly as an accepting partner would

  @p1 @spec
  Scenario: Only the creator chooses, and only the parties see the offers
    Given the flag "enablePoolPartnerChoice" has rollout "all"
    And a partner has offered
    When a member who did not start the pool tries to choose that offer
    Then they are refused with "FORBIDDEN"
    And a signed-in stranger reading the offers sees none
    And another partner sees only their own offer

  @p1 @spec
  Scenario: While the creator chooses, a direct accept becomes an offer
    Given the flag "enablePoolPartnerChoice" has rollout "all"
    When a verified partner accepts the pool directly
    Then the database refuses the accept with "CREATOR_CHOOSES_PARTNER"
    And the accept route records an offer with their plan instead

  @p1 @spec
  Scenario: With the switch off nothing changes
    Given the flag "enablePoolPartnerChoice" has rollout "none"
    When a verified BPSC partner accepts the pool
    Then they become its partner, first come, as before
    And offering to teach is refused with "FEATURE_DISABLED"

  @p1 @spec
  Scenario: Nobody teaches a pool they are in
    Given I started the pool and I also hold a verified BPSC partner role
    When I accept it, or offer to teach it
    Then I am refused with "OWN_POOL"

  @p1 @spec
  Scenario: A pool past its deadline cannot be taken or chosen
    Given the pool's deadline passed an hour ago and the sweep has not run
    When a partner accepts it, or the creator chooses an offer on it
    Then they are refused with "POOL_DEADLINE_PASSED"
    And the pool is not listed on the partner feed
    And the next sweep expires it and its members are told, with nothing charged

  @p1 @spec
  Scenario: Members' seats are kept for them after the class is scheduled
    Given a partner scheduled the pool's class
    Then each member's seat is reserved for them for 48 hours
    And during those 48 hours the class is full to everyone else
    And the message to members says until when the seat is kept
    And after the window a member's unpaid seat may go to someone else

  @p1 @spec
  Scenario: The partner is paid, not the creator
    Given the class ran and was delivered
    When the partner's payout is released
    Then every payout goes to the class's partner
    And the person who started the pool, a paying member, receives nothing
    And if the class changes hands to a replacement, every order with nothing released pays the replacement
    And money already released stays with the partner it was released to

  @p1 @spec
  Scenario: A partner who withdraws hands the pool back
    Given a partner scheduled the pool's class and has delivered nothing
    When they withdraw from it
    Then the class is cancelled and every member is refunded in full
    And the pool is "open_to_mentors" again with its members, and at least 14 days to be taken
    And another partner can take it and schedule it
```

---

## Feature 15: Shared campaign rules (both sides)

```gherkin
Feature: Rules that apply to mentor-created and student-created campaigns alike

  @p1
  Scenario Outline: Both origins produce the same session object
    Given a confirmed session originating from "<origin>"
    When a learner opens it
    Then it exposes the same fields, milestones, seat progress and delivery mode
    And the origin is shown as a label only

    Examples:
      | origin           |
      | mentor_created   |
      | student_requested |

  @p1
  Scenario: Fixed price for everyone once a session confirms
    Given a session confirmed at 149
    When any additional learner joins before the deadline
    Then they pay exactly 149
    And no learner sees a different price for the same seats

  @p2
  Scenario: Campaign origin is visible for trust
    Given a session originated from a student request
    When I view the session page
    Then I see a label such as "requested by learners"
    And I see how many learners requested it before a mentor accepted
```

---

## Coverage summary (Features 13–15)

| Area | Scenarios | Key cases |
|---|---|---|
| Search fallback | 8 | Feed-to-search handoff, personalisation off in search, filters + pagination, 5 sort orders, filter persistence, saved search alerts, zero-results → create demand |
| Student demand campaigns | 12 | Create, pool interest, floor unlocks mentor notification, mentor claim + proposal, conversion to paid session, multi-mentor proposals, budget mismatch, expiry, dormant guard, duplicate merge, spam limit, feeds mentor suggestions |
| The creator chooses the partner (265) | 13 | Offer with a plan (never a price), wrong track refused, `general` open, invite by username, the choice, only the creator chooses and only parties see offers, accept-becomes-offer, switch off unchanged, own pool refused, deadline, members' seat window, who is paid, withdrawal hands the pool back |
| Shared rules | 3 | Identical session object regardless of origin, one fixed price, origin label for trust |
| **Total** | **23** | Combined with Features 1–12: **89 scenarios** |

---

## One design decision worth locking now

The multi-mentor scenario above deliberately says **learners never bid against each other on price** — mentors submit fixed-price proposals and learners commit or don't. That keeps your original "one price for everyone" rule intact.

The alternative (learners bidding, or mentors undercutting each other live) turns this into an auction, which reintroduces exactly the dispute problem you removed earlier: two people paying different amounts for the same seats, and mentors racing to the bottom. The spec you started from had auctions as a *flag-off* feature for that reason. Worth keeping it off — student-created campaigns work fine as fixed-price proposals, and stay clean.
