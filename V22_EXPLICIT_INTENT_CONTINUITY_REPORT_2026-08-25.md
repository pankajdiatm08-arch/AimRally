# LearnRelay V22 — Explicit Intent + Learning Continuity Hardening

## Scope

V22 is a forward-only feature tranche built on the V21 feature-flagged release. It adds four independent capabilities without replacing the existing recommendation, advisory, booking, payment, live-media, refund, payout, campaign, or credential flows:

1. Quick Match — learner explicit-intent matching.
2. Opt-in Learning Partner availability and notify-when-free queue.
3. Shared live-session scratchpad with optimistic concurrency.
4. Post-session learner action plans with per-learner rollout targeting.

All five underlying feature flags default to `enabled=false`, `rollout='none'`:

- `enableQuickMatch`
- `enableInstantPartnerAvailability`
- `enableAvailabilityQueue`
- `enableSharedSessionScratchpad`
- `enableSessionActionPlans`

## Architecture decisions

### Quick Match

Quick Match reuses the existing explainable recommendation service. It does not add a second recommendation engine. Learner intent can constrain need, topic/weak area, vertical, language, timing, and maximum budget. Explicit timing fails closed: an undated mentor result cannot satisfy a short time window unless that partner is actually in the opt-in availability projection. If no relevant inventory remains, the learner is offered the existing campaign/pool creation flow using the same intent.

### Availability / notify when free

Availability is temporary, opt-in, heartbeat-backed, verified-partner-only, and independent from payments. An available partner routes a learner into the existing advisory request flow; no new checkout path exists. A partner currently teaching a live class remains internally opted in but is suppressed from learner projections and queue notifications until the class ends.

Partner-side feature targeting is checked in projections and queue creation, so removing a partner from rollout takes effect immediately rather than waiting for the heartbeat TTL. The render-to-click race is also fail-safe: if a partner becomes available before the learner submits a queue request, the RPC returns direct availability and does not persist a fake `notified` queue row.

The queue stores user IDs and state only; it does not store email, phone, or other direct-contact fields. Notification insertion is idempotent through the existing notification ledger constraint.

### Shared scratchpad

The scratchpad is an RPC-only RLS-denied table surface. Reads are available to session parties after a later kill-switch so previously created notes do not disappear, while new edits freeze when the flag is OFF. Writes are limited to scheduled/confirmed/live delivery states and use an expected-version check plus immutable revisions to prevent stale overwrites.

### Action plans

Only the lead Learning Partner, accepted co-teachers, or admin recovery can assign tasks. Each target learner must independently be included in the `enableSessionActionPlans` rollout. Learners can only mutate completion on their own task rows. Turning the feature OFF freezes new writes/completion updates but retains history in Progress. Action-plan rows do not write attendance, certificates, payments, refunds, or payouts.

## Database additions

Forward migrations:

- `142_quick_match_and_partner_availability.sql`
- `143_shared_scratchpad_and_action_plans.sql`

New RPC-only RLS tables:

- `partner_live_availability`
- `partner_availability_queue`
- `session_scratchpads`
- `session_scratchpad_revisions`
- `session_action_items`

Current measured repository state:

- 143 migrations
- 198 tables
- RLS enabled on all 198 tables
- 189 tables with explicit policies
- 9 intentional deny-direct-access/RPC-only tables
- 288 policies in ordered replay simulation
- 103 triggers in ordered replay simulation
- 220 API route files
- 112 pages
- 738 TypeScript/TSX files

## Tests executed in this sandbox

### V22 focused contracts

`npm run verify:v22-explicit-intent`

Result: **47/47 PASS**.

The dependency-free OFF/ON/OFF behavioral model also passes **6/6**.

Covered behaviors include:

- safe-OFF defaults;
- existing money-state invariance in the V22 model;
- explicit-intent filtering with no unrelated filler;
- existing pool fallback;
- verified/active Learning Partner requirement;
- heartbeat expiry;
- busy-in-live-session suppression;
- partner-side rollout kill switch;
- available-now race without a duplicate queue row;
- queue privacy and idempotent notifications;
- advisory-flow reuse instead of a parallel payment path;
- scratchpad version conflicts and retained read history after OFF;
- per-learner action-plan rollout targeting;
- learner-only completion;
- retained task history after OFF;
- no writes from continuity tools into attendance/certificate/payment/refund/payout state.

A Vitest mock-RPC suite also exists for the new RPC paths, including busy suppression, queue idempotency, the available-now race, rollout kill-switch behavior, scratchpad conflicts, and action-plan isolation. It cannot execute in this sandbox because the dependency tree is absent.

### Full existing contracts

`npm run verify:contracts`

Result: **PASS**, including V9 through V22.

Selected current contract totals:

- V9 native: 69/69
- V10: 81/81
- V13: 57/57
- V15: 31/31
- V16: 28/28
- V17: 38/38
- V18: 16/16
- V19: 15/15
- V20: 19/19
- V21: 38/38
- V22: 47/47

### Structural / source checks

- `npm run verify:migrations`: 143 migrations, 0 structural errors, 9 intentional RPC-only warnings.
- `npm run verify:replay`: 198 tables, 288 policies, 103 triggers, 0 replay errors.
- `npm run verify:flags`: 160 feature flags checked against 673 production TS/TSX files, PASS.
- `npm run docs:verify`: 11/11 PASS.
- `npm run a11y:scan`: 0 static findings.
- `npm run copy:scan`: 0 findings.
- `npm run lint:gherkin`: 42 feature files, 0 lint errors.
- `node scripts/static-ts-audit.cjs`: 738 files, 2,189 local imports, 0 parse diagnostics, 0 missing local imports.

## Release gates that remain intentionally unresolved

This source pass is not a substitute for a connected runtime release certification.

1. `verify:framework` remains fail-closed because the checked-in application still pins Next.js 15.0.3 while the repository's security gate requires at least 15.5.21 and aligned Next tooling. The lockfile was not fabricated offline.
2. `node_modules` is absent in this sandbox, so `typecheck`, ESLint, Vitest, `next build`, Playwright and Cucumber cannot be executed here.
3. No QA Supabase/Postgres credentials are available here, so migrations 142/143 and all earlier migrations have not been executed against real PostgreSQL in this environment. Real RLS, constraints, locks, triggers, and function bodies therefore remain a QA gate.
4. Provider-connected tests (Razorpay, RealtimeKit, storage) remain QA/provider gates rather than simulated successes.

## Rollout recommendation

Keep all V22 flags OFF in the base production configuration. First enable each capability for staff/test users through the existing user-targeted rollout system, then a small learner/partner cohort, then broaden only after connected QA and production telemetry are clean. The features are independent and can be disabled individually without removing historical scratchpad/action-plan data.
