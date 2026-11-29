# September 18 world-class release hardening

## Release basis

This package was produced from the exact attached baseline:

- `learnrelay-runnable-20260918-1621(2).zip`
- `learnrelay-20260918-openai-patch(3).zip`
- the attached September 18 cross-device screenshot archive

The patch files in the supplied patch archive were already present byte-for-byte in the 1621 runnable, so this work was applied once to the runnable rather than layering the same patch twice.

## What changed

### Consumer and partner UI

- Added a richer, lightly tinted application canvas, stronger surface hierarchy, controlled gradients, better elevation and more deliberate semantic colour.
- Preserved reduced-motion support and existing accessibility tokens rather than adding decorative animation that could impair usability.
- Restored Search as a first-class mobile navigation destination for signed-in and anonymous visitors. Discover remains supply-led browsing; Search remains intent-led matching across people, pools, classes and the wider network.
- Reworked the Search entrance, filters, result cards, explanations, empty state and persistent-demand actions for clearer mobile priority and less repeated white-card construction.
- Reworked the Learning Partner home and Earnings pages with clearer hero context, action shelves, prioritised metrics, better current-session ordering and progressive disclosure for long histories.
- Replaced the false Inter assumption with a deliberate cross-platform system font stack. The build no longer claims a font it does not actually load.

### Resilience and state integrity

- Replaced the Learning Profile's possible permanent loading state with explicit loading, ready and recoverable-error states.
- Added timeouts, retry controls and stale-request cancellation for both the initial profile load and adaptive learning questions.
- Kept optional identity/preferences requests from being presented as successful placeholders when they fail.
- Made assessment screenshot arrangements reusable and idempotent so screens 40 and 46 no longer create duplicate assessment cards on repeated runs.
- Corrected partner-session priority to use the stored `live` status rather than the derived `in_progress` label.

### TDS: deliberately dormant

TDS is **not active in this release**.

It now has its own high-risk admin feature flag:

- key: `enableTdsDeductions`
- parent: `enablePayouts`
- rollout: `none`
- learner, partner and anonymous audiences: disabled
- default state: OFF

GST invoice presentation remains controlled independently by `enableTaxOnInvoices`. Enabling GST can no longer silently reduce a Learning Partner payout.

While the TDS flag is off:

- no TDS mutation is called by the payout service;
- the database RPC rejects direct calls;
- the mock database rejects direct calls;
- Earnings hides TDS and TAN language;
- historical non-zero deductions remain visible so old statements stay truthful;
- the partner payout remains the persisted net after platform fee, without a new TDS deduction.

Future activation is fail-closed. A finance-scoped operator must intentionally enable the flag **and** configure:

1. an approved platform TAN;
2. a current effective-dated TDS rate;
3. a non-placeholder rate note/configuration;
4. the parent payouts capability.

A successful deduction writes one immutable ledger row and one audit event. Repeating the operation is idempotent. Missing scope, disabled flag, missing TAN or placeholder tax configuration refuses the operation instead of moving money with an uncertain deduction.

## Release verification completed

The dependency-free release gate passes all eight contracts covering mobile Search, profile recovery, adaptive-question cancellation, TDS separation and database enforcement, conditional finance UI, assessment fixture reuse, and the new visual/progressive-disclosure structure.

The repository's available structural and business-contract checks were also run successfully, including:

- migration verification: 203 migrations, 218 tables, no verifier errors;
- route-manifest verification: 121 pages and 260 manifest API routes;
- feature-flag audit and connectedness audit;
- money flag guard audit;
- framework security/version verification;
- secret scan;
- Gherkin lint;
- user-facing and product-copy checks;
- JSX whitespace and seed-litter scans;
- documentation verification;
- payment capacity, refund recovery and explicit-intent continuity contracts;
- V9 through V22 dependency-free regression verifiers;
- syntax transpilation of every changed TypeScript/TSX file with the installed TypeScript compiler.

Run the focused gate with:

```bash
npm run verify:world-class-release
```

## Verification limitation

The sandbox could not reach the npm registry (`EAI_AGAIN`), and the attached runnable did not contain `node_modules`. Therefore this audit could not independently complete a fresh dependency-backed `npm ci`, full Next.js production build, project-wide `tsc`, ESLint or Vitest run.

This is an environment/network limitation, not a reported failure of those checks. A deployment pipeline with registry access should still run the repository's normal install, typecheck, lint, unit and production-build gates before promotion.

The supplied screenshot archive also predates several final source changes. No replacement screenshots are claimed in this package. Regenerate the cross-device suite from this exact tree after dependencies are installed so visual evidence and source share the same revision.
