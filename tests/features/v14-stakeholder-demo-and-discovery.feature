@v14 @spec
Feature: Stakeholder demo isolation and public discovery
  MentorPool can expose synthetic demonstration personas to stakeholders without switching the production application to mock data, while public pages remain technically discoverable without making private application state crawlable.

  @p0 @security @regression
  Scenario: Production never exposes the mock persona chooser directly
    Given the production application uses the Supabase data driver
    When a signed-out visitor opens the ordinary login page
    Then no seeded mock persona chooser is rendered
    And the production application cannot boot with the mock driver

  @p0 @release @regression
  Scenario: The stakeholder demo launcher is controlled by the effective feature flag
    Given the isolated demo deployment is configured
    And enableStakeholderDemo is off
    When a visitor requests the production demo URL
    Then the launcher is not available
    When an administrator enables the feature for the required audience
    Then the production demo URL can mint a short-lived handoff

  @p0 @security @regression
  Scenario: The isolated demo requires a signed short-lived handoff
    Given the stakeholder demo Worker runs in QA mock mode
    When a visitor opens a demo application route without a valid handoff cookie
    Then the Worker refuses normal application access
    And no production Supabase or Razorpay credential is required by the demo deployment

  @p0 @privacy @regression
  Scenario: Search engines cannot index the stakeholder demo
    Given the isolated stakeholder demo is deployed
    When any crawler requests robots.txt or an application response
    Then the demo disallows crawling
    And application responses carry a noindex nofollow directive

  @p1 @seo @regression
  Scenario: Public search crawlers can discover public MentorPool pages
    Given the ordinary production site is public
    When a search crawler reads robots.txt and sitemap.xml
    Then public landing discovery institution research trust and session URLs are discoverable
    And login admin order settings credential and other private surfaces are not offered for indexing

  @p1 @privacy @regression
  Scenario: Search crawling and model training crawling are separate choices
    Given AI training crawler access is not explicitly enabled
    When robots.txt is generated
    Then OAI-SearchBot and Claude-SearchBot may crawl public pages
    And GPTBot and ClaudeBot are disallowed

  @p1 @seo @regression
  Scenario: Structured data reflects visible public entities
    Given a public verified Learning Partner and an upcoming public session exist
    When their pages render
    Then the site exposes Organization and WebSite structured data
    And the Learning Partner page exposes Person structured data
    And the session page exposes Event structured data
    And the structured data does not fabricate hidden ratings credentials prices or attendance

  @p1 @seo @regression
  Scenario: Internal search result combinations are not indexing targets
    Given a visitor searches and filters MentorPool discovery
    When the search result page renders
    Then the page remains usable and shareable
    But it requests noindex so arbitrary filter combinations do not become crawl traps
