# Sprint 3 — Alignment Review & Specification

Read against the 31 July handover. Three parts: where we agree and diverge, what to sequence first, then the new work with acceptance criteria and a regression strategy.

> **Provenance note.** This file was recovered into the repo on 1 Aug 2026 from
> the authoring session — the original lived only in a Downloads buffer and no
> longer exists on disk. Prompts 4, 5 and 6 below reference
> `docs/sprint3-spec.md`, so it belongs here.
>
> **Implementation status is tracked at the bottom of this file**, not inline,
> so the spec text stays as written.

---

# Part 1 — Same-page check

## Where your build improved on my design

**The single-implementation data layer is better than my two-adapter design.** I specced `MockStore` and `SupabaseStore` each implementing a `DataStore` interface — every query written twice, with two places to drift. Implementing the repositories once and swapping the *client* underneath is DRY-er and removes an entire class of bug (mock and real silently diverging). Keep it. My design was worse.

**CSV-backed mock persistence beats pure in-memory.** Mine lost state on restart; yours survives it and is openable in Excel, which makes it usable for demos and for eyeballing what the app actually wrote. Better.

**HTTP cron with a bearer secret beats `pg_cron`.** I chose `pg_cron` for zero extra infrastructure, but yours is more portable (no Postgres extension dependency) and fails closed on an unset secret. For an endpoint that messages every learner on the platform, fail-closed is the right default. Better.

**`serviceStore()` limited to two documented cases** — notification service and the sweep — with the reasoning written down. That's the discipline that keeps an RLS bypass from quietly becoming the default. Good.

**The `is_campaign_party` recursion fix** is a genuinely subtle catch: an RLS policy on a table that selects from that same table recurses infinitely. A `security definer` helper breaking the cycle is the correct answer, and it's the kind of thing that surfaces only when you actually run it.

## Two errors of mine your build caught

**I wrote six `Feature:` blocks into one `identity.feature`.** Gherkin permits one per file, so the file failed to parse and took the whole suite with it. My error, and a bad one — it meant the test suite I handed over could never have run. Thanks for splitting it.

**I specced `phone_verified` as a hard requirement for mentor registration without building anything that sets it.** On a real database, no mentor can register at all. That's a design hole, not an implementation gap: I wrote the gate and forgot the key. It's now the single hardest blocker in the codebase and it belongs at the top of this sprint.

## Where I'd push back, gently

**Nothing yet, on architecture.** One concern on process:

**12 of the enforcement rules exist only in SQL that has never executed.** The handover says this plainly, which is right, but it deserves emphasis: `verified_title` immutability and the serving-government acknowledgement are the two rules with actual legal exposure, and neither has ever been proven to fire. Until migrations run against real Postgres, those are *intentions*, not *guarantees*. That's the highest-risk item on the board and it's not a coding task — it's an afternoon with a Supabase project.

---

# Part 2 — Sequencing

Your new requirements are good, but two things must land first or they build on sand.

| Order | Item | Why first |
|---|---|---|
| **1** | Stand up QA Supabase, run migrations 001–011 | 12 enforcement rules unproven. Also unblocks the 18 `@pending` scenarios and the whole e2e suite. |
| **2** | Phone verification (S2.3) | Mentor registration is *impossible* on a real database. Small story, hard blocker. |
| **3** | Step definitions for the 18 `@pending` scenarios | The regression net for the two legally-exposed rules. Do this before adding features on top. |
| **4** | Sprint 3 features (below) | Mentor credibility cluster — they group naturally. |

Items 1–3 are roughly one weekend combined. Resist skipping them: every feature added before the RLS layer is proven is a feature you'll re-test later against a database that behaves differently from the mock.

---

# Part 3 — Sprint 3: the mentor credibility cluster

Your four new requirements all serve one goal — **letting a learner decide whether to trust a mentor before paying** — so they ship together.

## S12.1 — Public mentor profile

A learner clicks a mentor anywhere and sees a real profile.

```gherkin
Feature: Public mentor profile

  @p1 @smoke
  Scenario: Learner opens a verified mentor's profile
    Given a verified mentor with title "BPSC 2024 Mains Qualifier"
    When I open their public profile
    Then I see the verified title with a verified badge
    And I see sessions completed, learners taught and average rating
    And I see their approved profile links
    And I see the exam or domain they were verified in

  @p1
  Scenario: Unverified mentors have no public profile
    Given a mentor whose verification is pending
    When I request their public profile
    Then the response is 404
    And their claimed title is not disclosed anywhere

  @p1
  Scenario: Ratings are withheld below a meaningful sample
    Given a verified mentor with 3 completed sessions and 2 ratings
    When I open their profile
    Then I see the review count
    And I do not see an average score
    And I see a "new mentor" label

  @p2
  Scenario: Abandonment history is visible, not hidden
    Given a verified mentor with 1 abandonment flag
    When I open their profile
    Then the abandonment count is shown
    And it is not presented as a positive or neutral statistic

  @p2
  Scenario: Profile is reachable from every mentor mention
    Given a campaign accepted by a verified mentor
    When I view the campaign
    Then the mentor's name links to their public profile
```

## S12.2 — Mentor profile links

Mentors add a LinkedIn, YouTube, GitHub or personal site. **This is a security and disintermediation surface, so it needs real guardrails.**

```gherkin
Feature: Mentor profile links

  @p1 @smoke
  Scenario Outline: Only allowlisted platforms are accepted
    Given I am a verified mentor
    When I add the profile link "<url>"
    Then the result is "<outcome>"

    Examples:
      | url                                      | outcome  |
      | https://www.linkedin.com/in/someone      | accepted |
      | https://youtube.com/@someone             | accepted |
      | https://github.com/someone               | accepted |
      | https://x.com/someone                    | accepted |
      | https://bit.ly/xyz                       | rejected |
      | http://linkedin.com/in/someone           | rejected |
      | https://pay.example.com/someone          | rejected |
      | https://wa.me/919900000000               | rejected |

  @p1 @security
  Scenario: Shorteners are refused because they hide the destination
    When I add a link on any URL-shortening domain
    Then it is rejected with code "SHORTENER_NOT_ALLOWED"
    And the message explains the destination must be visible

  @p1 @security
  Scenario: Payment and messaging links are refused
    When I add a link to a payment page, UPI handle or WhatsApp number
    Then it is rejected with code "OFFPLATFORM_CONTACT_NOT_ALLOWED"
    And the reason states that payment and contact must stay on the platform

  @p1 @security
  Scenario: Links render safely
    Given a mentor has an approved profile link
    When it renders on their public profile
    Then the anchor carries rel="noopener noreferrer nofollow"
    And it opens in a new tab
    And the full destination hostname is visible to the learner

  @p2
  Scenario: A maximum of four links
    Given I already have 4 profile links
    When I add a fifth
    Then it is rejected with code "LINK_LIMIT_REACHED"

  @p2
  Scenario: Changing a link after approval re-enters review
    Given my profile link was approved
    When I change it
    Then its status becomes "pending_review"
    And it is hidden from my public profile until an admin approves it

  @p2
  Scenario: Links are audited
    When an admin approves or rejects a profile link
    Then an audit row records actor, action, the URL and the reason
```

**Why the guardrails matter more than the feature.** A profile link is user-generated content pointing off your platform. Two risks, in order of severity:

1. **Disintermediation.** A mentor who links their own payment page or WhatsApp takes the transaction off-platform. You lose the revenue, and the learner loses escrow, refunds and dispute protection. This is the most common way a marketplace dies, and it usually starts as an innocuous-looking link field.
2. **Phishing and malware.** Shorteners hide the destination; anything not on an allowlist can point anywhere.

Hence: allowlist by hostname, no shorteners, no payment or messaging domains, and re-review on change.

## S12.3 — DigiLocker verification

Worth doing, and there's a **much cheaper first phase** than the API integration.

### Phase 1 — verify a DigiLocker-issued PDF (no integration, no lead time)

DigiLocker-issued documents are digitally signed. A mentor downloads their marksheet from DigiLocker themselves and uploads it; you verify the **digital signature and issuer** rather than trusting a photograph of a printout. That gets most of the credibility benefit with zero third-party dependency.

```gherkin
Feature: DigiLocker-issued document verification (Phase 1)

  @p1 @smoke
  Scenario: A digitally-signed DigiLocker PDF is recognised
    Given I upload a PDF issued through DigiLocker
    When the document is processed
    Then the signature is validated
    And the issuer is extracted and recorded
    And the submission is marked "digilocker_signed"
    And the admin queue shows it as a stronger evidence class

  @p1
  Scenario: A tampered document is refused
    Given I upload a DigiLocker PDF whose contents were altered after issue
    When the signature is validated
    Then validation fails
    And the submission is flagged "signature_invalid" for admin attention
    And it is not auto-marked as DigiLocker-verified

  @p1
  Scenario: A plain scan still works, at a lower evidence class
    Given I upload a photograph of a printed marksheet
    Then it is accepted as evidence class "self_uploaded"
    And the admin queue shows the weaker class explicitly
    And approval remains possible on admin judgement

  @p2
  Scenario: Evidence class is visible on the public profile
    Given a mentor verified from a DigiLocker-signed document
    When a learner views their profile
    Then the profile shows that the credential was verified from a
      government-issued digital document
    And a self-uploaded verification does not make that claim
```

### Phase 2 — DigiLocker Requester API (has a lead time, and an eligibility question)

Full integration pulls the document directly with the mentor's consent, which is stronger still. Two honest caveats before you plan around it:

- **DigiLocker Requester access requires registering as an organisation** and going through an approval process. Whether a sole proprietorship qualifies needs checking — this may depend on your entity structure (see `docs/compliance.md`, item 6). **Verify the current terms yourself; I can't confirm them reliably.**
- Treat it as **one verification method among several**, behind the same interface as Phase 1, so eligibility problems don't block verification entirely.

```gherkin
Feature: DigiLocker API verification (Phase 2)

  @p3 @flag
  Scenario: Behind a flag until access is granted
    Given the flag "enableDigilockerApi" is off
    When I open mentor verification
    Then only document upload is offered
    And no DigiLocker consent flow appears

  @p3 @flag
  Scenario: Consent-based fetch replaces manual upload
    Given the flag is on and I consent to share my marksheet
    When the document is fetched
    Then it is stored as evidence class "digilocker_api"
    And I am not asked to upload the same document manually
```

**Design rule:** verification methods sit behind one interface — `self_uploaded`, `digilocker_signed`, `digilocker_api` — with an **evidence class** on the submission. Adding a method later is additive, and the admin queue always shows which class it is looking at.

## S12.4 — Free campaigns for marketing

Good idea. It's how a newly verified mentor with no audience earns their first credibility — and the research says that's exactly where the incumbent fails mentors.

```gherkin
Feature: Free campaigns

  @p1 @smoke
  Scenario: Verified mentor creates a free campaign
    Given the flag "enableFreeSessions" is on
    And I am a verified mentor
    When I create a campaign priced at 0
    Then it is created and marked free
    And learners see a "free" badge, not a struck-through price

  @p1
  Scenario: Free still requires verification
    Given my verification is pending
    When I attempt to create a free campaign
    Then it is rejected with code "VERIFICATION_REQUIRED"
    And the reason states that verification applies regardless of price

  @p1
  Scenario: No payment path is created
    Given a free campaign reached its floor
    When it is confirmed
    Then no payment order exists
    And no escrow or payout applies
    And members receive confirmation without a payment prompt

  @p1
  Scenario: Free campaigns still build reputation
    Given I delivered a free campaign to 6 learners
    Then it counts toward my sessions completed
    And attendees may rate it
    And the rating counts toward my average

  @p2
  Scenario: Free campaign creation is rate-limited
    Given I have 3 active free campaigns
    When I create a fourth
    Then it is rejected with code "FREE_CAMPAIGN_LIMIT_REACHED"

  @p2
  Scenario: Conversion from free to paid is measurable
    Given a learner attended my free campaign
    When they later join a paid campaign of mine
    Then the conversion is recorded against the free campaign
    And the mentor dashboard shows free-to-paid conversion

  @p2
  Scenario: Invite-to-unlock works on free campaigns
    Given a free campaign with a floor of 5 and 1 member
    When I invite peers and 4 accept
    Then it confirms with no payment step
    And invites sent, accepted and the conversion rate are recorded
```

**The last scenario is the important one.** A free campaign is how you test the invite mechanic *without the price variable confounding the result*. If learners won't invite peers to unlock a free session, they certainly won't for a paid one — and you'd know in weeks. Make sure the funnel numbers are recorded.

---

# Part 4 — Regression strategy

You asked for regression coverage as the codebase grows. Here's the discipline that actually holds, rather than a wish.

## The rule

**Every bug fixed and every rule with real consequences gets a named test before the story is closed.** Not "we should add tests" — a specific, named scenario, tagged `@regression`, that fails before the fix and passes after.

## Four tiers, each with a job

| Tier | Runs | Job | Where |
|---|---|---|---|
| **Unit** | every save | pure logic — money maths, URL allowlisting, template copy, signature checks | `vitest` |
| **Contract** | every push | API envelope and error codes are identical on both drivers | `vitest` |
| **Integration** | every push | triggers, RLS, constraints — **must** be real Postgres | `cucumber` |
| **Smoke E2E** | every deploy | the critical path a user actually walks | `cucumber` + Playwright |

## The regression register

Keep `tests/REGRESSION.md` — one line per protected rule, with the test that protects it. It's a table someone can scan in thirty seconds, not prose.

| Rule | Consequence if broken | Test | Tier |
|---|---|---|---|
| `verified_title` immutable | regulatory exposure — inflated credential claims | `verification.feature` "title unchanged on re-approval" | integration |
| Serving-govt needs acknowledgement | conduct-rule exposure for the mentor | `verification.feature` "approval refused without acknowledgement" | integration |
| Audit log append-only | loss of accountability record | `audit.feature` "update and delete are refused" | integration |
| Forged `active_role` cookie grants nothing | privilege escalation | `role-switching.feature` "forged cookie" | integration |
| One notification per (user, event, entity) | spamming every learner | `notifications.feature` "dedupe on re-send" | integration |
| Joining a pool twice can't double the pot | money integrity | `campaigns.feature` "duplicate join" | integration |
| Money is integer paise | rounding loss at scale | existing unit test | unit |
| Dormant vertical unreachable | shipping an unfinished vertical | `feature-flags.feature` | integration |
| Admin requires internal + allowlist + granter | privilege escalation | `admin-internal-only.feature` | integration |
| Price locks on mentor acceptance | learners charged a changed price | `campaigns.feature` "price lock" | integration |
| Profile links reject shorteners and payment domains | phishing, disintermediation | **new** `profile-links.feature` | unit + integration |
| Unverified mentor cannot create any campaign, free or paid | trust collapse | **new** `free-campaigns.feature` | integration |

Two things make this work rather than rot: **a story isn't done until its row exists**, and the `@regression` tag runs on every push so nobody has to remember.

## Two additions worth making now

**Contract tests across drivers.** The handover notes error codes "map to HTTP statuses identically on both drivers" — that's exactly the kind of claim that quietly stops being true. A test table asserting `mock` and `supabase` return the same code and status for the same failure catches drift the moment it appears.

**A Gherkin lint step in CI.** One `Feature:` per file, every scenario tagged, no scenario without a `Then`. That's the class of mistake that took the whole suite down last time — cheap to prevent, expensive to find.

---

# Part 5 — Prompts for VS Code

Paste in order. Each is a complete session.

---

**Prompt 1 — unblock: QA Supabase and migrations**

```
Read CLAUDE.md and docs/ENVIRONMENTS.md.

Goal: get migrations 001-011 running against a real QA Supabase project.
Right now 12 enforcement rules exist only in SQL that has never executed.

Do this:
1. Walk me through creating the QA Supabase project and the exact env vars
   I need to set. Ask me for what you can't do yourself.
2. Create the private storage bucket "verification-documents".
3. Run npm run verify:migrations, then apply 001-011 to QA.
4. Report which triggers, policies and constraints actually took effect,
   and anything that failed or behaved differently from the mock.

Do not touch prod. Do not add features.
```

---

**Prompt 2 — phone verification (S2.3)**

```
Read CLAUDE.md.

Mentor registration requires phone_verified, but nothing sets it. On a real
database no mentor can register. Fix that.

Implement phone OTP verification:
- POST /api/auth/otp/send and /api/auth/otp/verify
- Rate limit: 3 sends per hour per number
- One mentor account per phone number (409 PHONE_ALREADY_USED)
- Set profiles.phone_verified on success
- Provider behind a seam like the others; dry-run mode logging the OTP to
  console so this works before DLT registration completes

DLT template registration in India takes 1-3 weeks, so dry-run mode is not
optional - it's what unblocks development.

Add unit tests for rate limiting and duplicate-number rejection.
```

---

**Prompt 3 — the 18 pending scenarios**

```
Read CLAUDE.md and tests/features/verification.feature and
tests/features/notifications.feature.

18 scenarios are tagged @pending because they need real Postgres. QA is now
up. Write the step definitions and get them running.

Priority order - these two protect rules with legal exposure:
1. verified_title immutability (re-approve with a different title, assert
   the original survives)
2. serving-government acknowledgement (approval refused without it)

Then the rest. Use the real QA database, not the mock - these are RLS,
trigger and constraint assertions the mock cannot prove.

Then create tests/REGRESSION.md: a table of protected rule, consequence if
broken, the test that protects it, and tier. Populate it from the tests that
now exist.
```

---

**Prompt 4 — public mentor profile + profile links**

```
Read CLAUDE.md and docs/sprint3-spec.md (sections S12.1 and S12.2).

Implement the public mentor profile and mentor profile links.

Security requirements are not optional and are the point of the story:
- Hostname allowlist only (LinkedIn, YouTube, GitHub, X, and a mentor's own
  site if you can validate it)
- Reject URL shorteners - they hide the destination
- Reject payment pages, UPI handles and WhatsApp links. A mentor moving the
  transaction off-platform costs us revenue AND costs the learner escrow,
  refunds and dispute protection. This is how marketplaces die.
- rel="noopener noreferrer nofollow", new tab, full hostname visible
- Max 4 links; editing an approved link returns it to pending_review

Unverified mentors get 404 on the public profile - do not leak a claimed
title before it is verified.

Add profile-links.feature to the regression register.
```

---

**Prompt 5 — DigiLocker Phase 1**

```
Read CLAUDE.md and docs/sprint3-spec.md (section S12.3).

Implement DigiLocker Phase 1 only: verifying a DigiLocker-ISSUED PDF the
mentor uploads themselves. No API integration - that has a lead time and an
eligibility question.

DigiLocker-issued PDFs are digitally signed. Validate the signature and
extract the issuer, then record an evidence_class on the submission:
  digilocker_signed | self_uploaded | digilocker_api (future)

- Tampered signature: flag signature_invalid, do NOT auto-verify
- Plain scans still accepted as self_uploaded, admin judgement applies
- Admin queue shows the evidence class prominently
- Public profile may claim government-issued verification only for
  digilocker_signed

Put verification methods behind one interface so Phase 2 is additive.
```

---

**Prompt 6 — free campaigns**

```
Read CLAUDE.md and docs/sprint3-spec.md (section S12.4).

Implement free campaigns (price 0) so a new mentor can build credibility
and market themselves.

- Verification still required regardless of price
- No payment order, no escrow, no payout
- Free sessions DO count toward sessions_completed and ratings - that's the
  point, it's how a newcomer earns their first paid booking
- Rate limit: max 3 active free campaigns per mentor
- Record free-to-paid conversion per campaign

Most important: invite-to-unlock must work on free campaigns, with invites
sent, accepted and conversion rate all recorded. This is how we test the
invite mechanic without price confounding the result - if learners won't
invite peers for a free session, they won't for a paid one.

Add free-campaigns.feature to the regression register.
```

---

**Prompt 7 — CI hardening (do this once, any time)**

```
Read CLAUDE.md and tests/REGRESSION.md.

Two additions to CI:

1. A Gherkin lint step: exactly one Feature: per file, every scenario
   tagged, no scenario without a Then. A file with six Feature blocks
   previously broke the entire suite - this prevents that class of error.

2. Contract tests asserting mock and supabase drivers return identical
   error codes and HTTP statuses for the same failure. The claim that they
   match is exactly the kind of thing that quietly stops being true.

Then make @regression run on every push.
```

---

## One commercial note

The handover's closing point deserves a decision, not just a mention: **a ₹7,000 professional-topic group is roughly seventy ₹99 exam seats for the same operational effort.** Thin margins are what killed most edtech. The code supports either, so which vertical you launch first is a commercial call — and it's worth making deliberately rather than defaulting to exam prep because that's where the docs point.

---

# Implementation status — as of 1 Aug 2026

Appended after the fact. The spec text above is unchanged.

| # | Item | Status |
|---|---|---|
| 1 | QA Supabase + migrations 001–012 | **not started** — needs a Supabase account; blocks 20 regression rows |
| 2 | Phone verification (S2.3) | **not started** |
| 3 | Step definitions for `@pending` scenarios | **not started** — blocked on #1. `tests/REGRESSION.md` exists |
| 4 | S12.1 public profile + S12.2 profile links | **done** — migration 012, 27 unit tests, verified live |
| 5 | S12.3 DigiLocker Phase 1 | **not started** |
| 6 | S12.4 free campaigns | **not started** — see the two blockers below |
| 7 | CI hardening | **not started** — `@pending` exclusion and `npm run test:pending` were added ahead of it |

## Two things S12.4 must resolve before it can be built

Found while implementing S12.1/S12.2. Neither is in the spec, and both would
stop a free campaign working:

**1. A free campaign can never become viable.** Viability is measured in
pooled money: `pooledPaise = learnerCount × perLearnerPaise`, and
`viable = pooledPaise >= viabilityPaise`, with `viability_paise > 0` enforced
by a database CHECK and by Zod. At price 0 the pooled value is always 0, so
`open_to_mentors` is unreachable. Free campaigns must gate on
`floor_learners` (a headcount) rather than on a money threshold.

**2. Campaigns are learner-originated; S12.4 assumes a mentor creates them.**
`POST /api/campaigns` sets `originator_id` to the caller and checks only that
they are signed in — no mentor role, no verification. S12.4's "verified mentor
creates a free campaign" and its `VERIFICATION_REQUIRED` rejection therefore
need a distinct mentor-created path, not a price flag on the existing one.

Both are design decisions rather than bugs, and worth settling before the
story starts.
