# Acceptance Criteria — LeadOps (Feature 49)

Sales-team lead intelligence at `/sales`, outside the product. Migrations 215 and 217.

Tags: `@p1` blocks launch, `@p2` before scale, `@p3` later, `@legal` has a
compliance dependency, `@sales` needs the `/sales` credential.

---

## What this feature is NOT, and why that is an acceptance criterion

An earlier design for this module proposed Python scrapers for
authenticated **LinkedIn and Naukri profile pages**, and a parser for
**exported WhatsApp group transcripts** that harvests member phone numbers.
Neither is built and neither has a connector.

Two reasons, and both are testable rather than aspirational:

1. Scraping a page behind somebody else's login breaches their terms, and
   this product already spends effort keeping off-platform harvesting out —
   `src/lib/sessions/contentScan.ts` refuses a phone number typed into a
   question. A module that harvests contact details at scale while the
   question box refuses one of them is a leak with a nicer UI.
2. India's DPDP rules are built around notice, purpose and consent, and
   `docs/compliance.md` already files provenance and consent as
   first-class. Bulk collection of contact details with neither is the
   specific thing those rules regulate.

So `lead_sources.platform` and `.connector` are CHECK-constrained
allowlists in Postgres. Adding a source takes a migration, which takes a
review. **The scenarios below assert that the allowlist holds, not that
somebody remembered the rule.**

---

## Feature 49: Lead intelligence from sources we are authorised to read

```gherkin
Feature: Only an authorised source can become a lead source

  @p1 @legal @sales
  Scenario: A source needs a written account of what authorises it
    Given I am signed in at /sales
    When I configure a source with no authorisation note
    Then it is refused
    And the refusal names the missing note rather than a constraint

  @p1 @legal @sales
  Scenario: A platform outside the allowlist cannot be stored
    Given I am signed in at /sales
    When I attempt to configure a source for "linkedin"
    Then the database refuses the row
    And adding that platform would require a migration and a review

  @p1 @sales
  Scenario: A new source is switched off until somebody approves it
    Given I configure a new YouTube source
    Then it is created with enabled false
    And a search that includes it is refused with "SOURCE_DISABLED"
    And the refusal names which source is off

  @p1 @sales
  Scenario: Switching a source on requires a reason, and the reason is audited
    Given a source is switched off
    When I switch it on with the reason "Approved by legal on 30 Sep"
    Then an audit row records who switched it on and why
    And the search picker offers it

  @p2 @sales
  Scenario: A secret is referenced by name, never stored
    Given I configure a source
    When I supply "YOUTUBE_API_KEY" as the secret reference
    Then only the name is stored
    And a value that looks like a token is refused at the boundary
```

```gherkin
Feature: One run searches several platforms and targets a persona

  @p1 @sales
  Scenario: Several platforms in one search
    Given YouTube, Reddit and Telegram sources are all switched on
    When I select all three and search for "HR or recruiter"
    Then one run is recorded naming all three platforms
    And the results come back as one merged list
    And there is no per-platform tab or separate list

  @p1 @sales
  Scenario: The persona belongs to the run, not to the source
    Given a Reddit source whose default persona hint is "mentor"
    When I run it targeting "student or learner"
    Then the leads it produces are recorded as learners
    And running the same source tomorrow targeting mentors records mentors

  @p1 @sales
  Scenario: The same person on two platforms becomes one row
    Given a person posts on YouTube and on Reddit under different handles
    And both posts carry the same email address
    When both are ingested in one run
    Then there is one lead, holding two platform identities
    And the run reports one merge
    And the board shows both platforms on a single row

  @p1 @legal @sales
  Scenario: A matching handle is NOT enough to merge two people
    Given two people use the handle "rahul_sharma" on different platforms
    And neither shares an email address or a phone number with the other
    When both are ingested
    Then they remain two separate leads
    And each row says no shared email or phone is on file
    And the console does not claim they are the same person

  @p1 @sales
  Scenario: Re-running a source adds nothing
    Given a signal has already been ingested
    When the same source is run again and returns it
    Then no second activity row is created
    And the run reports it as already known

  @p2 @sales
  Scenario: One failing platform does not abandon the others
    Given three sources are selected and one is rate-limited
    When the run completes
    Then the other two platforms' leads are present
    And the run names the source that failed
    And the run status is success, not failed

  @p2 @sales
  Scenario: Every source failing is reported as a failed run
    Given three sources are selected and all three error
    Then the run status is failed
```

```gherkin
Feature: The score explains itself, and claims nothing it cannot support

  @p1 @sales
  Scenario: A score cannot be stored without a breakdown
    When something attempts to write a score with an empty reason list
    Then the database refuses it
    And the refusal is a validation failure, not a server error

  @p1 @sales
  Scenario: The breakdown adds up to the number beside it
    Given a lead has a priority score
    When I open "Why this score"
    Then every component is listed with its contribution and its ceiling
    And the contributions sum exactly to the score shown

  @p1 @sales
  Scenario: Components that contributed nothing are still shown
    Given a lead with no contact route we are allowed to use
    When I open the breakdown
    Then "Reachable with consent" is listed contributing 0
    And its detail says there is no route we are allowed to use

  @p1 @legal @sales
  Scenario: The score is never presented as a probability of purchase
    When I look at any surface showing a score
    Then it is labelled "Priority score"
    And it is shown out of 100, never with a percent sign
    And a caveat says it is a ranking aid, not a prediction

  @p2 @legal @sales
  Scenario: No sensitive or inferred trait is an input
    When I read the model's components
    Then every one describes something the person did
    And none is caste, religion, gender, health, politics, region or language
```

```gherkin
Feature: Provenance is a column, not a convention

  @p1 @legal @sales
  Scenario: Every lead can say where it came from and why we still hold it
    Given a lead exists
    When I open its record
    Then it names the source, the platform and the observation date
    And it names the basis on which it is retained
    And it shows the date the retention expires

  @p1 @legal @sales
  Scenario: A contact route with no stated basis is dropped, not defaulted
    Given a connector returns a phone number with no consent basis
    When the signal is ingested
    Then no contact row is created for that number
    And the value is not stored anywhere

  @p1 @legal @sales
  Scenario: Every stored route shows the basis beside the value
    Given a lead has an email address on file
    When I open its record
    Then the address is shown with how we came to hold it

  @p1 @legal @sales
  Scenario: A signed webhook is a trusted sender, not a trusted payload
    Given a correctly signed webhook posts a phone number
    And it claims a consent basis that does not exist in the model
    Then the contact route is dropped
    And the signal itself is still recorded

  @p2 @legal @sales
  Scenario: An import asserts that the export was authorised
    When I import an authorised export without the acknowledgement
    Then the import is refused
    And every route from an accepted import is recorded as an authorised
      export, never as a direct gift from the subject
```

```gherkin
Feature: "Do not contact me again" is enforced by the database

  @p1 @legal @sales
  Scenario: Suppressing a lead forces its score to zero
    Given a lead scores 84
    When I record that they asked not to be contacted
    Then their score becomes 0
    And the breakdown says every other component is ignored

  @p1 @legal @sales
  Scenario: No employee can act on a stale high score
    Given a lead is suppressed
    When something attempts to write a high score for them
    Then the score is stored as 0
    And the attempt is not merely hidden in the UI

  @p1 @legal @sales
  Scenario: A suppressed lead cannot sit in a workable stage
    Given a lead is suppressed
    Then its stage is "suppressed"
    And a check constraint prevents any other stage while suppressed

  @p1 @legal @sales
  Scenario: Outbound contact against a suppressed lead is refused
    Given a lead is suppressed
    When an outbound call is logged against them
    Then it is refused with "LEAD_SUPPRESSED"
    And the refusal comes from a trigger, not from the screen

  @p1 @legal @sales
  Scenario: An inbound message from them is still recorded
    Given a lead is suppressed
    When they write to us
    Then the inbound record is accepted
    And it is the only thing that could lift the suppression

  @p1 @legal @sales
  Scenario: Suppression reaches every record sharing a contact route
    Given two leads share a phone number
    And only one of them is the person on the call
    When that one is suppressed
    Then the other is suppressed too
    And its suppression source is recorded as "shares a contact route"

  @p1 @legal @sales
  Scenario: The limit of the fan-out is stated, not hidden
    Given a lead has no email address and no phone number on file
    When I open its record
    Then it says a second record for the same person would not be detected
    And the console does not imply the list is one row per person

  @p1 @sales
  Scenario: A "do not contact" outcome suppresses in the same action
    When I log a call whose outcome is "do not contact"
    Then the lead is suppressed
    And its score is zero
    And no further outbound record can be added
```

```gherkin
Feature: A recording is refusable without captured consent

  @p1 @legal @sales
  Scenario: A recording URL without a consent timestamp is refused
    When I attach a recording with no consent timestamp
    Then it is refused with "RECORDING_CONSENT_REQUIRED"
    And a check constraint would refuse the row even without the RPC

  @p1 @sales
  Scenario: The form points at the field, not at a constraint name
    Given I paste a recording URL
    Then the save button is disabled
    And the consent field says a recording needs the moment consent was
      captured

  @p2 @sales
  Scenario: A recording that does exist is disclosed
    Given a call was recorded with consent
    When I look at the outreach history
    Then it says the call was recorded and that consent was captured
```

```gherkin
Feature: /sales is outside the product, and no product session reaches it

  @p1 @sales
  Scenario: The sales credential opens the lead console
    Given the sales login is configured
    And I sign in at /sales with the sales username and password
    Then I can open the lead board and the sources list

  @p1 @sales
  Scenario: An unconfigured sales login makes the page not exist
    Given SALES_LOGIN_USERNAME or SALES_LOGIN_PASSWORD_SCRYPT is unset
    When I open /sales
    Then the response is 404
    And it is not 403, and not an empty page, and not a login form

  @p1 @sales
  Scenario: Every /api/sales route checks the cookie itself
    Given I have no sales cookie
    When I call any /api/sales endpoint directly
    Then it is refused
    And the refusal does not depend on the page guard

  @p1 @sales
  Scenario: No admin scope reaches the lead database
    Given I am an admin holding finance, safety, verification and platform
    Then reading any lead table returns no rows
    And the refusal is row-level security with no policy, not a filter in a
      query
    And calling any LeadOps function is refused by PostgreSQL before the
      body runs

  @p1 @sales
  Scenario: LeadOps appears nowhere in the admin console
    When I open /admin
    Then no LeadOps screen is listed
    And no admin page links to /sales

  @p1 @sales
  Scenario: The two credentials are separate
    Given I hold a valid demo-owner cookie
    Then it does not open /sales
    And a valid sales cookie does not open /demo/personas
    And it does not open /admin/test-lab/login

  @p2 @sales
  Scenario: Every privileged action writes an audit row
    When I assign a lead, log outreach, suppress a lead, configure a source
      or start a run
    Then each one writes a row to the append-only audit log
    And the row names the action and, where one was required, the reason
    But the actor is NULL, because a sales caller has no product session —
      recorded as an honest blank rather than an unauthenticated claim
```

```gherkin
Feature: Inbound webhooks are authenticated by signature alone

  @p1 @sales
  Scenario: An unsigned webhook is refused
    When a webhook arrives with no signature
    Then it is refused with 401
    And nothing is written

  @p1 @sales
  Scenario: A webhook signed with the wrong secret is refused
    Then it is refused with 401

  @p1 @sales
  Scenario: A missing secret fails closed
    Given the webhook secret is not configured
    Then every webhook is refused
    And verification is never skipped in a lower environment

  @p2 @sales
  Scenario: A forged signature of the wrong length does not crash the route
    When a signature of two characters arrives
    Then the route answers 401
    And it does not answer 500

  @p2 @sales
  Scenario: An unverified caller cannot enumerate source ids
    When an unsigned webhook names a source that does not exist
    Then the response is identical to one naming a source that does
```
