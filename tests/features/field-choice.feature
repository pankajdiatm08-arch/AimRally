# ═══════════════════════════════════════════════════════════════════════
#  "What are you preparing for?" and the featured landing field
#  docs/acceptance-criteria/09-landing-field-choice.md · migrations 252, 262
# ═══════════════════════════════════════════════════════════════════════
#
#  THE DATABASE HALF IS AUTOMATED HERE (@db, steps in
#  tests/db-support/this-week.steps.ts). Which field the signed-out landing
#  page leads with is `landing_settings.featured_category` (262): one row,
#  readable by everyone, written ONLY through
#  `admin_set_landing_featured_category` (platform scope, a reason, an audit
#  row). Called the way `store().config.setLandingFeaturedCategory` calls it
#  (src/lib/db/repositories/config.ts:238-249), as `authenticated`.
#
#  THE UI HALF IS CITED, NOT AUTOMATED HERE. The cookie hint, the landing mix
#  and the hero pick live in TypeScript and the browser
#  (src/lib/landing/fieldChoice.ts, src/components/landing/FieldChoice.tsx,
#  heroPick in src/app/page.tsx), which this world cannot reach. Each @spec
#  scenario below names the executing assertion that covers it, in
#  scripts/probe-field-choice.mjs (HTTP + Playwright against a running app).
# ═══════════════════════════════════════════════════════════════════════

Feature: The landing page's featured field is an audited admin setting

  # ── The setting itself (262) — automated ───────────────────────────────

  @p1 @db
  Scenario: A signed-out visitor can read which field the landing page features
    Given the featured landing field is "exam"
    When a signed-out visitor reads the landing settings
    Then they read exactly one setting, and it features "exam"

  @p1 @db
  Scenario: A platform admin changes the featured field with a reason, and it is audited
    Given the featured landing field is "exam"
    And a staff admin named "Meera" with only the "platform" scope
    When Meera sets the featured landing field to "tech" because "tech pilot this month"
    Then it succeeds
    And the featured landing field is now "tech"
    And one audit row by Meera records the featured landing field going from "exam" to "tech" because "tech pilot this month"

  @p2 @db
  Scenario: Clearing the featured field stores no field, so no field is favoured
    Given the featured landing field is "exam"
    And a staff admin named "Meera" with only the "platform" scope
    When Meera clears the featured landing field because "back to neutral order"
    Then it succeeds
    And the featured landing field is now "none"
    And one audit row by Meera records the featured landing field going from "exam" to "none" because "back to neutral order"

  @p1 @db @security
  Scenario: Nobody without the platform scope can change the featured field
    Given the featured landing field is "exam"
    And a learner named "Asha"
    And a staff admin named "Farid" with only the "finance" scope
    When a signed-out caller, Asha and Farid each try to set the featured landing field to "tech"
    Then the signed-out caller is refused, Asha with "FORBIDDEN" and Farid with "SCOPE_REQUIRED"
    And the featured landing field is still "exam"
    And no audit row records Asha or Farid changing the featured landing field

  @p1 @db @security
  Scenario: Writing the setting straight into its table changes nothing, even for a platform admin
    Given the featured landing field is "exam"
    And a staff admin named "Meera" with only the "platform" scope
    When Meera writes "tech" straight into the landing settings table
    Then the featured landing field is still "exam"

  @p2 @db
  Scenario: A field that is not a vertical category, or a missing reason, is refused
    Given the featured landing field is "exam"
    And a staff admin named "Meera" with only the "platform" scope
    When Meera sets the featured landing field to "gym" because "trying a dormant field"
    Then it is refused with "VALIDATION_FAILED"
    When Meera sets the featured landing field to "tech" because " x "
    Then it is refused with "REASON_REQUIRED"
    And the featured landing field is still "exam"

  # ── The page (252, the hero pick, the cookie) — cited ──────────────────

  # cited: scripts/probe-field-choice.mjs:113 (asked inline, no dialog) and
  # :119 (no choice: classes from several fields).
  @spec @p1 @flag
  Scenario: With no choice, the visitor is asked inline and the page mixes fields
    Given the visitor is signed out
    When the visitor opens the home page without choosing a field
    Then one inline question is shown, never a pop-up
    And the upcoming classes come from more than one field

  # cited: scripts/probe-field-choice.mjs:131 (every class and pool on the
  # page is the chosen field) and :135 (the hero pool, if any, is in the field).
  @spec @p1 @flag
  Scenario: A chosen field shows only that field
    Given the visitor chose "Government exams"
    When the home page loads
    Then the hero's pool, the upcoming classes and the Live Track are all Government exams

  # cited: scripts/probe-field-choice.mjs:203 (Change to Software and tech:
  # no government-exam content remains).
  @spec @p1 @flag
  Scenario: Change goes back to the question
    Given the visitor chose "Government exams"
    When they press "Change" and choose "Software and tech"
    Then the page shows only Software and tech

  # cited: scripts/probe-field-choice.mjs:239 (a shared pool link leaves a
  # weak clue, about 30 days), :241 (the clue is named) and :246 (a tap
  # outranks the clue and lasts about six months).
  @spec @p2 @flag
  Scenario: A shared link is a weaker clue than a tap
    Given the visitor opened a shared pool link
    When they then choose "Software and tech"
    Then the tap replaces the clue and is remembered for about six months

  # cited: scripts/probe-field-choice.mjs:93 (flag OFF: no question), :94
  # (the list is still "Upcoming") and :98 (a saved field does not narrow
  # Discover while the flag is off).
  @spec @p1 @flag
  Scenario: With field choice off, the lists keep today's order
    Given field choice is switched off
    When the visitor opens the home page
    Then no question is shown
    And a field saved earlier does not narrow the page
