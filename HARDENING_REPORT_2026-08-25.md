# MentorPool Hardening Report — 2026-08-25

## Scope

This pass started from the uploaded `mentorpool-backup-2026-08-23.zip`, using the `mentorpool/` subdirectory identified by the backup itself as the current project. An untouched copy was retained for before/after comparison.

Explicitly deferred by product direction: DPDP/guardian/parent/under-18 registration work. No age/guardian registration migration or UI gate was added.

The existing 0% platform commission configuration was also left unchanged because it is a business/pricing decision rather than a defect.

## Confirmed defects fixed

1. **QA/production database migration environment mismatch**
   - Workflows now provide `SUPABASE_DB_URL_QA` / `SUPABASE_DB_URL_PROD`, which are the variables consumed by `scripts/migrate.mjs`.
   - Production receives the QA DB URL needed by the parity check.

2. **Unsafe release sequencing**
   - QA and production run `release:check` before database mutation.
   - Production release no longer relies on a push-triggered migration with no application-quality gate.
   - Render health checks poll instead of assuming an arbitrary fixed delay.

3. **Non-reproducible Docker dependency fallback**
   - `RUN npm ci || npm install` changed to deterministic `RUN npm ci`.

4. **PWA manifest route collision**
   - Removed the duplicate static `public/manifest.webmanifest`; the Next dynamic manifest route remains canonical.

5. **Marketplace SEO defects**
   - Session detail pages now emit canonical metadata and Event JSON-LD.
   - Mentor detail pages now emit canonical metadata and Person JSON-LD.
   - Hard-coded public persona nouns in the two confirmed locations now use configured terminology.

6. **Recording recovery regression**
   - Successful recording refresh resets the bounded retry counter and clears playback failure state.

7. **Live-session degradation controls not connected to runtime**
   - Central live-access policy now consumes video/audio/text fallback/provider fallback/low-bandwidth flags.
   - Page-load and ticket-refresh paths use the same policy.
   - Webinar attendees are receive-only only on a provider that can enforce receive-only; otherwise MentorPool safely retains the participant in the private in-product text/attendance room.
   - Low-bandwidth/media restrictions can only reduce capability, not silently re-enable it.

8. **Feature-flag truth mismatch**
   - `enableAutomaticPayoutRelease` is recognized as genuinely consumed in PostgreSQL runtime.
   - `enableMentorStandby` had persistence plumbing but no end-user runtime surface, so migration 133 marks it `is_connected=false` instead of advertising a decorative switch as operational.

9. **Stale/non-contract quality scripts**
   - V15/V16 checks now assert behavior and current refactor locations instead of deleted explanatory copy.
   - Missing historical Cloudflare/demo artifacts are no longer misclassified as production defects.
   - Valid V9–V16, feature-flag and Demo/SEO contracts are now exposed through package scripts and wired into CI.

10. **QA E2E environment was miswired**
    - The harness reads `E2E_BASE_URL`; QA workflow previously set `BASE_URL`.
    - QA workflow now supplies the deployed base URL plus QA Supabase URL/anon/service-role credentials and waits for Render health before starting browser tests.
    - QA deploy now runs the project's native Cucumber/Playwright integration suite, including forged-role security coverage.

## Before / after evidence

| Gate | Uploaded baseline | Hardened tree |
|---|---:|---:|
| V9 native | 69/69 | 69/69 |
| V10 | 80/84 | 81/81 |
| V13 | 56/57 | 57/57 |
| V15 | 27/31 | 31/31 |
| V16 | 26/28 | 28/28 |
| Demo/SEO | 29/39 | 35/35 |
| Migrations | 132 | 133 |
| Migration structural errors | 0 | 0 |
| Migration dry-run errors | 0 | 0 |
| Feature-flag truth verifier | failing/unwired keys | passing |
| Combined `verify:contracts` | not a release gate | exits 0 and is wired into CI |

Current migration structural result: 133 migrations, 187 tables, 489 function definitions by the migration verifier, 187 RLS-enabled tables, policies on 186 tables, 0 errors, and the pre-existing intentional warning for RPC-only `phone_signin_challenges`.

The dry-run migration verifier simulates 133 migrations, 187 tables, 285 policies and 102 triggers with 0 errors. It is explicitly not treated as a substitute for PostgreSQL execution.

A TypeScript parser pass over 727 TS/TSX files found 0 syntax errors. All edited GitHub workflow YAML files parse successfully. Static accessibility, copy, Gherkin and documentation-drift checks pass.

## Intentionally unresolved release gates

### 1. Framework security/dependency gate — BLOCKING

The retained lockfile pins Next.js 15.0.3, with matching `@next/env` and `eslint-config-next`. The added `verify:framework` gate requires at least 15.5.21 and requires all three packages to move in lockstep.

This sandbox could not complete npm dependency restoration/registry resolution, so the lockfile was **not manually fabricated or partially edited**. `release:check` therefore fails closed on the framework gate.

When registry access is available, use a normal npm resolution and preserve the regenerated lockfile, for example:

```bash
npm install --save-exact next@15.5.21
npm install --save-dev --save-exact @next/env@15.5.21 eslint-config-next@15.5.21
npm ci
npm run release:check
```

If a newer patched supported Next release is current at execution time, use that instead and keep the three Next packages aligned.

### 2. Real PostgreSQL/RLS execution — BLOCKING FOR FULL PRODUCTION CERTIFICATION

No `SUPABASE_DB_URL_QA` / QA Supabase credentials are available in this sandbox. Therefore the 133 migrations, real policies, triggers, constraints, concurrency behavior, payment/refund transitions and RLS adversarial cases have **not** been independently executed against a live PostgreSQL QA database in this pass.

The QA workflow is now wired so that, once the GitHub environment contains the required secrets, it will:

1. run release checks,
2. migrate QA using the direct PostgreSQL URL,
3. trigger Render QA deployment,
4. wait for health,
5. run the native Playwright+Cucumber integration suite against the deployed application with real QA Supabase credentials.

This is the next required evidence gate.

## Runtime-test limitation in this sandbox

The repository contains no Cypress suite; its native browser harness is Cucumber + Playwright. Cypress was therefore not substituted for the native release harness. Adding another browser framework without being able to resolve/install its package tree would produce unexecuted test code rather than stronger assurance.

`npm ci` was attempted and did not produce a usable dependency tree in this environment; npm terminated during dependency resolution. Consequently typecheck/lint/unit/build/native Playwright/Cucumber were not re-executed from installed dependencies inside this sandbox. They remain mandatory through `release:check`/QA CI once dependencies are available.

## Product decisions deliberately not changed

- No DPDP/guardian/parent/18+ registration implementation in this pass.
- Marketplace commission remains the existing 0% pilot configuration.
- `enableMentorStandby` remains unavailable to operations until a genuine production write/user journey exists.
- Optional live-media capabilities are controlled by feature flags; restrictions fail safe rather than granting more media access than requested.

## Production decision

The hardened source is materially safer and its source-level contracts are green, but **unrestricted paid production should remain blocked** until both of these are green on the exact release commit:

1. dependency-backed `release:check` on a currently patched Next.js release;
2. real QA PostgreSQL migration + deployed Playwright/Cucumber/RLS/payment integration evidence.

Do not waive either gate based on mock/static results.
