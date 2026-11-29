# MentorPool V10 — Independent Review, Fixes and Retained Test Evidence

**Review date:** 8 August 2026  
**Reviewed tree:** `mentorpool-2026-08-08-v9-fixed.zip`, extended and retested as V10

## Executive verdict

The six regressions reported in the supplied V9-fixed build are present as real fixes. The tree was then extended with bounded pre-join Q&A, privacy-first nearby learning circles, vocational readiness tracks, a public trust centre, a private learning passport, retained lower-environment personas and repeatable mock SIT.

### Ratings

| Dimension | Rating | Decision |
|---|---:|---|
| Product implementation and controlled-pilot readiness | **9.1/10** | GO |
| Architecture, privacy and trust controls | **9.2/10** | GO |
| Feature-flag and lower-environment operability | **9.2/10** | GO |
| Source-level mobile/web UI and workflow | **8.9/10** | GO, followed by real-device browser validation |
| Functional confidence from available sandbox tests | **8.8/10** | Strong, but not equivalent to a clean dependency-backed/browser run |
| Business/market confidence | **7.5/10** | Still requires paid pool-fill and repeat-purchase evidence |
| Public real-money production readiness | **6.0/10** | NO-GO until real Postgres, Razorpay, browser, backup and operational proof |

The accurate headline is **9.1/10 for implementation and controlled-pilot readiness**, not 9/10 for public production.

## Supplied regressions independently confirmed

1. The cohort-space schema now keeps each discriminated-union member as a plain Zod object and applies `superRefine` to the completed union, removing the application-wide module-load crash.
2. A dual-role profile cannot accept its own advisory request in either PostgreSQL or the mock driver.
3. `advisory_content_flagged()` exists in PostgreSQL and is called by advisory creation and acceptance, rather than relying only on application checks.
4. Advisory decline writes an audit fact in PostgreSQL and mock mode.
5. Public Learning Partner terminology is routed through the central terminology configuration instead of six hardcoded strings.
6. The affected TypeScript/lint defects in the supplied tree were corrected. A separate static TypeScript parser/import audit over the V10 tree found no syntax diagnostics or missing relative imports.

## Additional issues found and fixed during this pass

- Invalid `?limit=abc` on learning-circle candidates no longer forwards `NaN`; it falls back to the safe default.
- Saving learning-circle criteria, declining a suggestion or forming a mutual match now refreshes profile, candidate and match state in place. It no longer relies on a server refresh that could preserve stale React client state.
- Question-answer validation is aligned across UI, API, mock and database at a five-character minimum.
- A successful recording URL refresh resets the bounded retry counter, preventing old transient failures from accumulating forever.
- Canonical status and regression counts were reconciled to the current tree.

## Pre-join transparency without unbounded partner attention

A prospective signed-in learner may ask a concise question before reserving a seat. The design avoids turning the class page into free private consulting:

- controlled by `enablePreJoinQuestions` plus the parent questions flag;
- public only after the Learning Partner answers;
- learner ID and name removed from the public projection;
- default maximum of two unanswered questions per learner/class;
- one question per minute, five per day and 100 visible pre-join questions per class;
- duplicate fingerprinting;
- refusal of contact details, links, handles, promotional wording and repeated-character spam;
- explicit idempotent voting rather than retry-sensitive toggling;
- creator close/moderate controls with reasons and audit facts;
- feature OFF hides existing public pre-join content and refuses new mutations.

This is a better attention strategy than open direct messaging. Useful answers become reusable public evidence while private consulting remains a separate paid advisory workflow.

## Nearby learner discovery, framed as learning rather than dating

`enableLearningCircles` is a default-OFF, adult-only opt-in feature. Matching uses:

- same coarse city/area;
- shared active topics;
- shared languages;
- compatible online/in-person preference;
- availability summary.

It deliberately stores and exposes no GPS coordinate, exact address, calculated kilometre distance, phone, email, social handle or one-sided interest state. One-sided interest remains private; a relationship appears only after reciprocal interest. Decline, block and opt-out remove visibility. A match leads to an ordinary learning pool rather than an unrestricted private-message channel.

## Tanishq- and Starbucks-style strategy, adapted rather than copied

The useful trust-led retail idea is implemented as a public `/trust` centre: verified providers, price transparency, full-refund boundary for non-delivery, attendance-backed certificates, privacy boundaries and explainable recommendations.

The useful personalised habit/relationship idea is implemented as a private `/passport`: attended learning, evidence, private milestones and reasoned next steps. It is explicitly not a public rank, credit score, cash-like loyalty balance or popularity contest.

## Vocational and gig-worker learning

`enableVocationalLearning` controls four starter tracks:

- solar technician readiness;
- industrial fitter readiness;
- field-service technician readiness;
- gig-worker readiness.

The database refuses creation in those verticals while the master flag is off. Copy and data explicitly separate readiness learning from statutory licensing, accredited certification, guaranteed employment and earnings promises. Electrical/mechanical/site work is framed around appropriate supervision, PPE, procedures and local rules.

This adds value because the pooled live-learning model can serve practical role readiness, but it should launch only with verified practitioners, safe demonstrations and institutional/employer distribution.

## Contest decision

A generic contest engine was deliberately not added. It creates plagiarism, moderation, gaming, prize/tax and unpaid-production-work risk without directly proving class formation or learning outcomes.

A later **Skill Challenge** would be justified only when an institution or employer sponsors it, publishes a rubric, discloses judging and prize terms, has anti-plagiarism controls and does not use participant work as unpaid production output. That future vertical slice should receive its own feature flag.

## Media and cross-platform experience

The existing V9 media work remains in place and was rechecked:

- local and server recording progress;
- freshness-based exact-second resume, including intentional rewind;
- playback URL refresh after reconnect;
- bounded retry reset after a successful refresh;
- English/Hindi retained WebVTT fixtures and in-player language switching;
- attendee-only recording projection;
- live-room ticket refresh after reconnect;
- responsive landing banner and explicit mobile navigation.

Static source checks cannot replace real iOS/Android/browser/network testing. Real-device validation remains a release gate.

## Retained lower-environment personas and evidence

The source contains `review-data/2026-08-08-v10` and an isolated SIT copy. Ten persistent personas cover:

- pre-join learner;
- Learning Partner answering/moderating;
- spam and attention-limit learner;
- two reciprocal circle learners;
- incompatible/off-platform-contact learner;
- vocational learner;
- vocational Learning Partner;
- dual-role advisory self-deal attempt;
- recording/subtitle learner.

The retained journey evidence includes contact/duplicate/open-limit refusals, anonymous public projection, reciprocal circle matching, advisory self-deal and sensitive-context refusal, decline audit, seven-second playback resume and two subtitle tracks.

## Verification matrix

| Gate | Result |
|---|---|
| Migration structural verifier | **68 migrations; 122 tables; RLS enabled on 122/122; 0 errors; 1 intentional RPC-only warning** |
| Static TypeScript/import audit | **450 files; 1,344 relative imports; 0 parse diagnostics; 0 missing imports** |
| Static accessibility scan | **0 findings, 0 warnings** |
| Documentation verifier | **11/11 passed** |
| Gherkin lint | **0 errors across 30 feature files / 254 scenarios** |
| Native V9 contracts | **69/69 passed** |
| V10 source/data contracts | **90/90 passed** |
| Retained mock SIT | **18/18 passed** |
| Declared unit/component suite | **470 tests across 37 files** |
| Development preflight | **Passed** |
| Current unconfigured production preflight | **Failed closed, as expected** |
| Synthetic complete native production configuration | **Passed** |

## Testing limitation

`node_modules` is not present, and the package registry could not be resolved in this sandbox. Therefore a clean `npm ci`, real `tsc --noEmit`, Next ESLint, all 470 Vitest tests, a fresh Next production build and Playwright/browser E2E were not independently rerun here. The static, structural, retained-data and SIT evidence is real, but it is not a substitute for those connected CI gates.

## Production configuration boundary

The Native profile permits Razorpay to be the only mandatory commercial transaction vendor. Core learning, support, analytics, progress, advisory, collaboration and institutional connector logic remain first-party.

Production still needs infrastructure and operator configuration: PostgreSQL/Auth/Storage, DNS/TLS, SMTP for magic-link delivery, cron workers, retained logs, backups and a video deployment such as self-hosted Jitsi when video is required. Those are infrastructure dependencies, not additional product-code forks.

## Release decision

| Release | Decision |
|---|---|
| Lower-environment QA with retained personas | **GO** |
| Controlled non-paid pilot | **GO** |
| Closely monitored paid pilot | **Conditional GO after QA Postgres and Razorpay test-mode proof** |
| Public real-money production | **NO-GO until external production gates pass** |

## Gates required for a true 9/10 production rating

1. Apply migrations 001–068 against QA PostgreSQL/Supabase.
2. Execute real authenticated RLS, trigger and concurrency scenarios.
3. Run clean dependency-backed typecheck, lint, 470 tests and production build.
4. Complete simultaneous learner/Learning Partner browser journeys on mobile, tablet and desktop.
5. Test reconnect/resume on real unstable networks and the configured Jitsi deployment.
6. Complete Razorpay test checkout, refund, webhook, settlement and partner onboarding.
7. Perform backup/restore and scheduled-job failure/retry drills.
8. Confirm tax configuration professionally.
9. Validate paid demand: pool-fill, payment conversion, attendance, support burden and repeat purchase.
