# LearnRelay brand, visual and scale hardening — 2026-08-25

## Executive status

This tranche starts from `mentorpool-prod-business-ui-2026-08-25.zip` and keeps the internal repository/database namespace unchanged while making the public brand configurable. `LearnRelay` is the working default, not a trademark/domain clearance decision.

Source-level hardening is complete for the scope below. The repository is **not certified for public production or “millions”** because the current sandbox has no application dependency tree, no QA Supabase/Postgres credentials, and the framework remains pinned at Next 15.0.3. The existing fail-closed framework gate blocks release until the Next packages and lockfile are reproducibly upgraded.

No parent/guardian/18+ onboarding work was added in this tranche.

## Public brand configuration

`src/config/brand.ts` is the single public-brand seam. These can be supplied per environment without rewriting migrations, payment rows, webhook contracts or package history:

- `NEXT_PUBLIC_BRAND_NAME` — default `LearnRelay`
- `NEXT_PUBLIC_BRAND_SHORT_NAME`
- `NEXT_PUBLIC_BRAND_MARK`
- `NEXT_PUBLIC_BRAND_NAME_HI`
- `NEXT_PUBLIC_BRAND_SLOGAN` — default `Learn what matters. Live.`
- `NEXT_PUBLIC_BRAND_TAGLINE` — default `Demand-led live learning with trusted experts`
- `NEXT_PUBLIC_BRAND_DESCRIPTION`
- `NEXT_PUBLIC_SUPPORT_EMAIL`

Historical public copy containing `MentorPool` is rendered through the current public brand where appropriate. The internal `mentorpool` package/repository/database identifier remains intentionally stable.

## Visual discovery changes

A reusable `DomainArtwork` component gives sessions restrained semantic artwork without turning the UI into unrelated feature colors. Current families include government/exams, technology, wellness/fitness, vocational/practical, research and general learning.

Session cards and Live Track cards retain one common shell and interaction language while gaining domain recognition. Major discovery cards remain whole-card links, with an explicit visible affordance and hover/focus treatment. Live Track remains horizontally scrollable, snap-aligned and searchable/filterable inside the shelf.

Search and Discover remain deliberately different:

- **Discover / Live Track:** personalized or browse-oriented inventory.
- **Search:** deliberate whole-network query and exploration.

The existing personalized Live Track ranking is retained: current domain, explicit interests and past learning precede approaching date, mentor trust/track record and popularity; only after relevant supply is exhausted are strong other-domain sessions used as fallback.

## Capacity certification harness

Added a dependency-free QA load driver and a separate post-load invariant verifier.

`npm run capacity:load` supports:

- public read pressure;
- multi-actor hot-seat enrollment contention;
- checkout/idempotency pressure;
- signed webhook replay;
- concurrent refund pressure;
- live-ticket issuance;
- recording upload-grant/control-plane pressure.

The driver distinguishes expected business rejections (for example `SESSION_FULL`) from unexpected/system failures and reports p50/p95/p99, throughput and status/error distributions. It refuses a production target by default and supports an expected-host guard.

`npm run capacity:verify` checks QA database invariants after load, including:

- active seats do not exceed capacity;
- mentor amount + platform fee equals captured order amount;
- processed refunds + reserved pending refund intents do not exceed captured amount;
- replayed gateway events do not create duplicate ledger rows.

This harness is evidence infrastructure, **not itself evidence of million-scale capacity**. It has not been run against a connected QA environment in this sandbox.

## Money defects found by the scale review

### P0 — refund balance could be over-reserved before provider webhooks

Before migration 137, `request_refund()` locked the order but validated only `payment_orders.refunded_paise`. Because that field advances only after a signed `refund.processed` event, two refund requests arriving before either webhook could reserve the same refundable balance.

Migration 137 reserves pending refund intents under the same order lock and exact-binds a known provider refund ID to the local refund amount. A second delivery ID for the same provider refund cannot move money twice.

### P0 — crash between local refund intent and provider acknowledgement could strand money work

Migration 138 adds durable, bounded refund-submission state and a `FOR UPDATE SKIP LOCKED` lease-based worker claim. Transient provider failures remain reserved and retryable rather than being falsely marked terminal. The immutable local refund ID is reused as the provider idempotency key. A worker crash delays the retry; it does not create a second refund.

The scheduled money sweep retries due refunds before payout retry work.

### P0 — automatic refund producers had inconsistent ledger semantics

The all-path review found that older cancellation/no-show and other automatic paths could mutate `refunded_paise` before the gateway had actually returned money, while other paths only queued a pending refund. That violated the product's provider-authoritative money rule.

Migration 139 introduces one private queue primitive for manual refunds, non-delivery/cancellation, dispute resolution, schedule-change withdrawal, replacement decline and volume-tier credits. Every path now means the same thing:

1. reserve/create an idempotent local intent;
2. submit through the gateway worker;
3. only a signed `refund.processed` event advances the order ledger.

The same migration also fixes a real volume-tier authority issue: the prior SQL could call the user-authorized refund function for other learners' orders, which a real Postgres/RLS execution could reject even when mocks remained green.

Credit-note numbering is also serialized with a transaction advisory lock rather than relying on a concurrent `max(number)+1` pattern.

### Rejected webhook boundary

Invalid webhook signatures are now rejected before any financial database call. Only sanitized event metadata is emitted to application observability; raw bodies, signatures and arbitrary attacker-controlled payloads are not persisted into the money ledger.

## Verification evidence in this sandbox

Final source/static verification:

- ordered migration simulation: **139 migrations, 188 simulated tables, 286 policies, 103 triggers, 0 errors**;
- structural migration verifier: **188 tables, 498 function definitions by that verifier's counting method, RLS on 188 tables, policies on 187, 0 errors, 1 intentional RPC-only warning**;
- status/documentation counter: **607 DB functions, 287 policies, 103 triggers, 213 API route files, 110 pages, 717 TypeScript files / 98,370 lines**;
- V9: **69/69**;
- V10: **81/81**;
- V11: **60/60**;
- V12: **91/91**;
- V13: **57/57**;
- V15: **31/31**;
- V16: **28/28**;
- V17 business/UI: **38/38**;
- demo/SEO: **35/35**;
- V18 brand/scale: **16/16**;
- V19 capacity/money: **15/15**;
- V20 refund recovery/unification: **19/19**;
- docs verification: **11/11**;
- Gherkin lint: **42 feature files, 0 errors**;
- static accessibility: **0 findings** (not an axe/browser certificate);
- TypeScript/TSX parse-only check: **717 files, 0 syntax diagnostics**;
- new `.mjs` scripts: `node --check` passes.

The two database function counts above intentionally use different existing counters. The structural migration verifier and documentation inventory do not define “function” identically; neither number should be substituted for the other.

## What did NOT run here

This sandbox does not currently contain `next`, `vitest`, Playwright or Cucumber binaries and has no `SUPABASE_DB_URL_QA`, `SUPABASE_URL_QA` or `SUPABASE_SERVICE_ROLE_KEY_QA`. Therefore the following are **not claimed as passed**:

- dependency-backed TypeScript typecheck;
- Vitest/unit execution after this tranche;
- `next build`;
- Playwright/Cucumber browser E2E;
- real QA PostgreSQL execution of all 139 migrations;
- live RLS/trigger/check-constraint/concurrency execution;
- Razorpay sandbox webhook/refund/provider execution;
- RealtimeKit provider/screen-share quota execution;
- browser visual/axe/device QA;
- capacity/load certification.

Cypress is not the repository's browser harness; the native suite is Playwright + Cucumber.

## Remaining release gates

1. Reproducibly upgrade `next`, `@next/env` and `eslint-config-next` together, regenerate the npm lockfile and make `npm run verify:framework` green. It currently fails closed on Next 15.0.3.
2. Install the dependency tree and run the normal typecheck/lint/unit/build release chain.
3. Apply all 139 migrations to an isolated QA Postgres/Supabase project and run the real RLS/API/forged-role/browser suite.
4. Exercise Razorpay refund/webhook replay and RealtimeKit live/screen-share paths in provider QA/sandbox.
5. Run the capacity harness on a named application SHA and named infrastructure topology, then publish only the measured capacity envelope.
6. Render the real UI across desktop/tablet/mobile/light/dark and run browser accessibility checks before describing the new visual treatment as production-verified.

## Scale statement that is supportable today

**Supportable:** the architecture and new QA harness provide a credible path to measured horizontal/application, booking, money and control-plane scale without a rewrite.

**Not supportable yet:** “this exact deployment is proven to handle millions of transactions or concurrent viewers.” That statement becomes valid only after connected load, failure, database and provider testing produces a named capacity envelope.
