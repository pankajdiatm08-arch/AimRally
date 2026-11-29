@v11 @spec
Feature: Budget-conscious production topology
  The platform can run a controlled pilot on Cloudflare, Supabase Free and
  optional Razorpay while refusing to describe a fragile free tier as guaranteed production.

  @p0 @release @regression
  Scenario: The budget verifier separates fixed and variable cost
    Given the Cloudflare plan, exchange rate, tax assumption and annual domain cost
    When the budget topology is checked
    Then it reports an estimated fixed monthly amount
    And Razorpay transaction fees and usage overages are shown separately

  @p0 @release @regression
  Scenario: Workers Free is not accepted silently
    Given the selected plan is Workers Free
    Then the operator must explicitly accept the 3 MiB and 10 millisecond constraints
    And an authoritative OpenNext build-size check must pass before deployment

  @p0 @release @regression
  Scenario: Production remains QA-first
    Given local migrations exist
    When production deployment is requested
    Then all migration checksums must already match QA
    And production requires explicit confirmation
    And sensitive feature flags remain off after deployment

  @p1 @operations @regression
  Scenario: Supabase runs the recurring sweep without a paid host scheduler
    Given pg_cron, pg_net and Vault are enabled
    When the budget cron setup runs
    Then one protected campaign sweep is scheduled every fifteen minutes
    And its base URL and bearer secret are read from encrypted Vault entries
