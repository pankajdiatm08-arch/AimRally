# Sprint 5 §B2 — F30 completion.
#
# ⚠️  EVERY RATE, SAC CODE, SECTION AND THRESHOLD REFERRED TO HERE IS A
#     PLACEHOLDER PENDING A CHARTERED ACCOUNT'S CONFIRMATION. What these
#     scenarios pin down is the SHAPE: that the values are configuration,
#     effective-dated, and applied in integer paise.
Feature: Tax on invoices and payouts

  @p1 @legal @spec
  Scenario: GST appears correctly on a learner invoice
    Given a GST rate is configured with a SAC code
    When an invoice is issued
    Then it shows taxable value, rate, tax amount and total
    And it carries the SAC code from configuration
    And the tax amount is computed in integer paise
    And taxable value plus tax equals the amount actually charged, exactly

  @p1 @legal @spec
  Scenario: An unregistered supplier prints no GSTIN
    Given the platform's registration details are not set
    When an invoice is issued
    Then it shows no GSTIN
    And it does not show a placeholder one
    # A placeholder registration number on a real invoice is worse than none.

  @p1 @legal @spec
  Scenario: An invoice keeps the rate it was issued at
    Given an invoice was issued under a rate that has since been superseded
    When the invoice is reprinted
    Then it shows the rate in force on its issue date, not today's
    # Effective-dating exists for exactly this. Reprinting an old invoice at
    # a new rate is found by an assessment rather than by us.

  @p0 @legal @regression
  Scenario: TDS ships dormant and cannot be bypassed through the RPC
    Given the TDS deductions feature flag is off
    When a finance administrator prepares a payout
    Then no TDS deduction is attempted
    And the payout net equals its gross partner amount
    And a direct call to apply TDS is refused with FEATURE_DISABLED
    And current earnings screens show neither TDS nor TAN
    # Historical deductions remain visible for audit if the switch is later
    # turned off after a period in which TDS was legitimately active.

  @p1 @legal @spec
  Scenario: TDS is deducted above the configured threshold after explicit activation
    Given the TDS deductions feature flag is on
    And the platform TAN is configured
    And a non-placeholder TDS section, rate and annual threshold are configured
    And a mentor's cumulative payouts have crossed the threshold
    When a finance administrator prepares a payout
    Then TDS is deducted at the configured rate
    And the deduction is recorded against the mentor and the financial year
    And the statement shows gross, fee, TDS and net

  @p1 @legal @spec
  Scenario: Below threshold, an active TDS control deducts nothing and says why
    Given the TDS deductions feature flag is on
    And the platform TAN and a non-placeholder TDS rate are configured
    And a mentor's cumulative payouts are below the threshold
    When a finance administrator prepares a payout
    Then no TDS is deducted
    And the statement explains that the threshold has not been crossed
    # While the feature is active, an explicit zero with a reason is useful.
    # While it is dormant, the TDS line is absent rather than advertising a
    # feature that is not currently part of the product.

  @p1 @spec
  Scenario: TDS is applied to a payout exactly once
    Given the TDS deductions feature flag is on
    And the platform TAN and a non-placeholder TDS rate are configured
    And TDS has been applied to a payout by a finance administrator
    When the same finance administrator applies it again
    Then no second ledger row is written
    And the deduction is unchanged
    And only one TDS audit event exists for the payout

  # Neither @smoke nor @spec on purpose: this rule IS automated, but by
  # the unit suite rather than by cucumber, so it must not appear in the
  # backlog `npm run test:pending` reports.
  @p1 @regression @unit
  Scenario: Tax config is never hardcoded
    Then GST rate, SAC code, TDS section, TDS rate and threshold all resolve from configuration
    And a unit test fails the build if any is a literal in application code
    # Automated: src/lib/payments/tax.test.ts scans src/ and fails on a match.

  @p1 @legal @spec @regression
  Scenario: Refunds reverse tax proportionally
    Given an invoice with tax was issued and a partial refund occurs
    Then the credit note reverses tax in proportion to the refunded amount
    And it does not reverse the whole tax of the original invoice

  @p2 @spec
  Scenario: A large invoice does not overflow the tax arithmetic
    Given a session priced above two thousand rupees
    When an invoice is issued
    Then the tax decomposition succeeds
    # amount_paise * 10000 exceeds int4 above ₹2,148. The cast to bigint in
    # migration 021 is what keeps a ₹7,000 group invoiceable.
