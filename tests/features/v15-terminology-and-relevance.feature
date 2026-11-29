@v15
Feature: Runtime terminology and strict learning relevance
  Public wording may change without changing stable identities, while automatic recommendations never escape the learner's active learning path.

  @db @v15
  Scenario: Runtime terminology is invisible while its feature is off
    Given custom public terminology has been saved
    And enableRuntimeTerminology is off for the learner
    When the learner opens the product
    Then canonical public terminology is shown

  @db @v15
  Scenario: Learner audience can receive renamed public nouns
    Given enableRuntimeTerminology is on for learners
    When the learner opens the product
    Then the configured learner, session, class, campaign and pool nouns are shown

  @db @v15
  Scenario: Learning Partner audience can be enabled separately
    Given enableRuntimeTerminology is off for learners
    And enableRuntimeTerminology is on for Learning Partners
    When a Learning Partner opens the product
    Then configured public terminology is shown for that Learning Partner

  @db @v15
  Scenario: Named user override can receive terminology before the audience rollout
    Given the learner audience follows an off master rollout
    And enableRuntimeTerminology is forced on for one learner user id
    When that learner opens the product
    Then configured public terminology is shown only to that learner

  @db @v15
  Scenario: Master off wins over a user override
    Given enableRuntimeTerminology is forced on for one learner
    When the master enableRuntimeTerminology switch is off
    Then canonical terminology is shown

  # PRODUCT DEFECT: the audit row names every SUBMITTED key, not the changed ones. src/app/api/admin/terminology/route.ts:12 requires and forwards all 18 keys, and admin_update_runtime_terminology writes metadata.keys = p_values (supabase/migrations/099_runtime_terminology_and_relevance_hardening.sql:51-52) with no old values, so a one-word change is audited as 18 keys.
  @spec @v15 @defect
  Scenario: Terminology changes are audited without renaming stable identifiers
    Given a platform administrator changes the public word for Learning Partner
    When the terminology is saved with a reason
    Then an audit event records the changed keys
    And the database role remains mentor
    And existing API paths remain unchanged

  @spec @v15
  Scenario: QA learner receives testing progression only
    Given a learner's current field is QA at level 1
    When automatic recommendations are generated
    Then automation testing and API testing may be recommended
    And Java development, banking and marketing are not recommended

  @spec @v15
  Scenario: Java developer never receives QA as an automatic next step
    Given a learner's current field is Java development at level 2
    When automatic recommendations are generated
    Then Spring Boot or full-stack development may be recommended
    And QA, bank PO and marketing are not recommended

  @spec @v15
  Scenario: GATE learner receives only its field or an explicitly curated exam transition
    Given a learner's current field is GATE
    When automatic recommendations are generated
    Then GATE and explicitly curated SSC opportunities may be recommended
    And banking, Java development and marketing are not recommended

  @spec @v15
  Scenario: Unknown context produces no filler recommendations
    Given the learner has no classifiable saved learning context
    When automatic recommendations are generated
    Then no automatic recommendation cards are shown

  @spec @v15
  Scenario: Turning strict relevance off disables automatic cards
    Given enableHyperPersonalRecommendations is on
    And enableStrictDomainRecommendations is off for the learner
    When the learner opens the automatic recommendation surface
    Then no automatic recommendation cards are shown

  @spec @v15
  Scenario: Explicit search remains user-directed
    Given automatic recommendations are disabled for the learner
    When the learner explicitly searches for Java
    Then Java search results may be returned with normal pagination

  @spec @v15
  Scenario: Signed-in learner home never falls back to unrelated upcoming inventory
    Given the learner has a classifiable current learning field
    And strict automatic recommendations are enabled
    When the learner opens the home page
    Then only same-field or approved next-level sessions may appear in Upcoming
    And unrelated global sessions are not used as filler

  @spec @v15
  Scenario: Learner discovery defaults to strict relevance until they explicitly search
    Given the learner is signed in
    When the learner opens Discover without a search query
    Then only strict same-field or approved next-level sessions and pools are shown
    When the learner explicitly searches for another field
    Then the explicit search may explore that field without changing automatic recommendations
