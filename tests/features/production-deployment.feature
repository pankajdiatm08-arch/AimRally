@deployment @spec
Feature: QA-first production promotion
  Production is promoted from the same codebase only after source gates,
  checksum-protected QA migrations and explicit provider readiness checks.

  @p0 @regression
  Scenario: Production refuses migrations not already proven in QA
    Given a local migration is missing from the QA migration ledger
    When an operator attempts a production migration
    Then production promotion is refused before any migration runs

  @p0 @security @regression
  Scenario: Applied migrations cannot be edited silently
    Given a migration checksum differs from the ledger
    When the migration runner inspects QA or production
    Then it refuses the release and asks for a new forward migration

  @p0 @regression
  Scenario: Production database invariants are checked after migration
    When the Supabase release smoke runs
    Then every application table has row level security
    And required direct policies or documented RPC-only access exist
    And required storage buckets are private
    And critical payment and credential RPCs exist

  @p0 @regression
  Scenario: High-risk feature flags remain off after deployment
    Given the application and database have deployed successfully
    Then payments, payouts, invoice GST, TDS deductions, public learner profiles and DigiLocker API verification remain off
    And a platform administrator must enable them with an audited reason
    And enabling invoice GST does not enable TDS deductions

  @p0 @regression
  Scenario: Razorpay payout is tied to captured learner money
    Given a paid order has a captured Razorpay payment and an approved linked account
    When a payout is released
    Then the Route transfer is created from the captured payment
    And it sends the persisted net amount
    And while TDS is off the net amount equals the partner payout amount
    And when TDS is explicitly enabled the persisted net includes the approved deduction
    And a missing account, required TDS result or captured payment records a failed payout

  @p1 @regression
  Scenario: Vercel production uses scheduled outcome processing
    Given the production Vercel project is deployed
    Then the campaign outcome and refund sweep is scheduled more than once per day
    And an unauthorised caller cannot invoke the cron route
