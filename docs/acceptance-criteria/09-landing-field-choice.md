# Acceptance Criteria — "What are you preparing for?" and the featured field

Migrations **252** (field choice) and **262** (featured landing field). Flag
**`enableLandingFieldChoice`**. Signed-out visitors only: a signed-in
learner's field comes from their profile.

Tags: `@p1` blocks launch, `@p2` before scale, `@flag` runtime-flag dependent.

---

> ⚠️ **Which field leads is an admin setting, never a sort order.**
> The first version put `category === "exam"` inside the hero's sort, so the
> product's vertical was decided where nobody could see it, and a software
> visitor landed on a civil-services pool. 262 moved it to
> `landing_settings.featured_category`, seeded `exam`, changed under
> *Release controls → Featured landing field* with a reason, and audited.
>
> ⚠️ **This file replaces the outside reviewer's draft scenario "Ignoring the
> question shows a mix, and no field takes more than half the cards".** On a
> young catalogue that leans towards exams a mix surfaces whatever happens to
> be thin; a deliberate featured field is the stronger rule (reviewer, 9 Oct).

```gherkin
Feature: A visitor sees their own field, and the page states which field it leads with

  Background:
    Given the visitor is signed out

  # ── No choice ──────────────────────────────────────────────────────

  @p1 @flag
  Scenario: With no choice, the page leads with the featured field from admin settings
    Given the featured landing field is "Government exams"
    And pools are gathering in Government exams and in Software and tech
    When the visitor opens the home page without choosing a field
    Then the hero's learning pool is a Government exams pool
    And the first upcoming class is a Government exams class
    And the other upcoming classes may come from other fields

  @p1 @flag
  Scenario: An admin changes the featured field without a deploy
    Given an admin with the platform scope
    When they set the featured landing field to "Software and tech" with a reason
    Then an audit row records the old value, the new value and the reason
    And the next load of the home page leads with a Software and tech pool

  @p2 @flag
  Scenario: No featured field means no field is favoured
    Given the featured landing field is cleared
    When the visitor opens the home page without choosing a field
    Then the hero takes the pool closest to opening, whatever its field

  @p1
  Scenario: Nobody else can change the featured field
    When a signed-out caller, a learner or an admin without the platform scope tries to set it
    Then it is refused and the stored value does not change

  # ── A choice ───────────────────────────────────────────────────────

  @p1 @flag
  Scenario: A chosen field shows only that field
    Given the visitor chose "Government exams"
    When the home page loads
    Then the hero's pool, the upcoming classes and the Live Track are all Government exams
    And no Software and tech pool appears, whatever the featured field is

  @p1 @flag
  Scenario: A field with nothing gathering shows the standard boxes, never another field's pool
    Given the visitor chose a field with no gathering pool
    When the home page loads
    Then the hero shows its standard feature boxes
    And no pool from another field is shown in its place

  @p1 @flag
  Scenario: Change goes back to the question
    Given the visitor chose "Government exams"
    When they press "Change" and choose "Software and tech"
    Then the page shows only Software and tech

  @p2 @flag
  Scenario: Search stays global
    Given the visitor chose "Government exams"
    When they search for "SDET"
    Then Software and tech results are shown

  # ── Off ────────────────────────────────────────────────────────────

  @p1 @flag
  Scenario: With field choice off, the lists keep today's order
    Given field choice is switched off
    When the visitor opens the home page
    Then no question is shown
    And the upcoming classes are the soonest three
    And the hero still leads with the featured field
```

Automated by `scripts/probe-field-choice.mjs` (HTTP + Playwright, shots with
`--shots`), the 252 and 262 migration proofs, and
`src/lib/landing/fieldChoice.test.ts` / `src/lib/db/mock/landingSettings.test.ts`.
