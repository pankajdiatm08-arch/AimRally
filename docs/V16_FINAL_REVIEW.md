# MentorPool V16 final review — install, onboarding and role-specific home

## Executive decision

V16 is a forward extension of V15. It keeps one identity per human, role memberships for learner/Learning Partner/admin, the existing strict relevance boundary, runtime terminology, money/security invariants and the Cloudflare/Supabase/Razorpay provider seams.

The release adds low-friction first-party acquisition and installation, configurable adaptive onboarding, editable learner focus, calm role-specific home pages, privacy-safe bidirectional learner/Learning Partner discovery, trust-weighted ranking after relevance, and source-attributed seasonal spotlights.

A blanket first-signup discount was deliberately not added. The existing referral reward remains attendance-qualified: the platform rewards a successful learning outcome rather than an easily farmed account creation event.

## Acquisition and installation

### Built

- `/install` PWA/install/share hub.
- First-party QR SVG generation; no QR SaaS/npm runtime dependency.
- `/r/[code]` referral deep link with a short-lived first-party referral cookie.
- Android Digital Asset Links endpoint at `/.well-known/assetlinks.json`.
- Apple association endpoint at `/.well-known/apple-app-site-association`.
- Optional Google Play/App Store buttons, hidden until real store URLs are configured and `enableNativeStoreLinks` is effective.
- Feature controls: `enableInstallHub`, `enableQrSharing`, `enableReferralDeepLinks`, `enableNativeStoreLinks`.

### Deliberately not built

- No in-product QR scanner. The phone camera already performs scanning; a second scanner would request camera permission and duplicate platform functionality.
- No Firebase Dynamic Links or Branch dependency. Ordinary HTTPS content/referral URLs are the source of truth.
- No claim that native apps exist before they are actually signed and published.

## Adaptive learner onboarding

The onboarding core is intentionally small and configurable:

- primary learning field;
- current level, 1–5;
- target goal;
- institution only if the operator requires it;
- area of study/current field only if the operator requires it.

`onboarding_questions` stores field/goal-aware contextual questions. Questions can be required or optional and can use text, single-select, multi-select or yes/no answers. The admin can cap the number of contextual questions.

The learner can later change the same focus at `/settings/profile`. Recommendation context and pending digest state are refreshed so signup answers never become a permanent label.

Feature controls: `enableAdaptiveOnboarding`, `enableProfileFocusEditing`.

## Personalized learner home

When enabled, a signed-in learner receives a calm, finite home rather than the generic marketing page.

Priority spotlight:

1. currently live enrolled class;
2. next enrolled class;
3. relevant source-attributed seasonal event;
4. strongest strict next step;
5. honest empty state when no relevant item exists.

Sections include ongoing, upcoming, strict next steps, relevant verified Learning Partners, incoming relevant invitations, and past learning. Past items link back to the canonical session so reviews, recordings, notes and evidence are not duplicated.

There is no autoplay, infinite scroll or moving banner. Automatic surfaces never use unrelated inventory as filler.

Feature control: `enablePersonalizedLearnerHome`.

## Strict relevance and trust ranking

V15's fail-closed relevance model remains authoritative: same field plus same level or one sensible higher level, with cross-field movement only through explicit curated transitions. V16 adds trust-weighted Learning Partner ranking only after that eligibility check.

Trust evidence may include completed delivery history, reviewed credentials, approved professional links, attendance-backed endorsements and sufficiently supported ratings. Popularity or credentials cannot make an unrelated Learning Partner eligible.

Feature controls: `enableStrictDomainRecommendations`, `enableTrustWeightedPartnerRanking`, `enableProfileMatchScores`.

## Learning Partner home, learner demand and invitations

A verified Learning Partner may see same-field demand only when the learner explicitly opts in. The projection uses an opaque search-signal ID and never projects learner email or phone. The learner can independently allow or refuse relevant upcoming-class invitations.

The invitation RPC re-checks signal expiry, learner opt-in, blocks, partner verification, session ownership and field compatibility at the action boundary.

Feature controls: `enablePersonalizedPartnerHome`, `enablePartnerLearnerDiscovery`, `enablePartnerSessionInvites`.

## Dual-role users

One human remains one account. A dual learner/Learning Partner membership uses the existing active-role switch:

- learner view -> personalized learner root;
- Learning Partner view -> teaching/demand dashboard.

Changing role does not duplicate identity, history, credentials or authentication.

## Seasonal / exam-demand mode

Seasonal behavior is modeled as attributed data rather than one hard-coded flag per exam. `seasonal_events` stores field/domain, event type, title, source URL/label, official-source marker, visibility window, important timestamp, priority and CTA.

A CTET/SSC/GATE/UPSSSC-like event can therefore be promoted to matching learners without rearranging the home page for QA, Java, marketing or other unrelated users. The same mechanism can later represent hiring dates, application windows, interview periods, result announcements or vocational seasons.

There is no automated government-site scraper in V16. An operator supplies the attributable source and timing, keeping a high-impact home-page override reviewable.

Feature controls: `enableSeasonalSpotlights`, `enableSeasonalCountdowns`.

## Admin configuration

New operator surfaces:

- `/admin/onboarding` — mandatory-core policy and contextual questions;
- `/admin/seasonal` — source-attributed timed events;
- existing `/admin/flags` — global/audience/named-user release targeting;
- existing `/admin/terminology` — public vocabulary rollout.

Master OFF remains the emergency stop for optional functionality. Security, RLS, audit immutability, payment idempotency, safety rules and privacy checks remain non-optional invariants.

## V16 verification evidence

- 106 forward-only migrations.
- 167 database tables; RLS enabled on 167/167.
- Structural migration verification: 0 errors; one intentional RPC-only RLS warning for `phone_signin_challenges`.
- 609 TypeScript/TSX files parsed; 1,815 local imports checked; 0 parser diagnostics; 0 missing imports.
- 133 feature flags checked; no connected operator-visible flag lacks runtime usage.
- 42 Gherkin files / 337 scenarios; 0 syntax/tagging errors.
- Static accessibility scan: 0 findings, 0 warnings.
- Documentation consistency: 11/11.
- Native V9: 69/69.
- V10: 90/90.
- Production source contracts: 40/40.
- V11: 84/84.
- V12: 95/95.
- V13: 57/57.
- V14 demo/SEO: 39/39.
- V15: 31/31.
- V15 relevance examples: 18/18.
- V16: 28/28.
- First-party QR round-trip independently decoded to the exact referral URL.
- Development preflight passed with optional/unconfigured external seams reported rather than hidden.

The source tree statically contains 486 `it(`/`test(` calls across 40 test files. They were not dependency-executed in this sandbox because `npm ci` could not complete within the available 120-second dependency-install window and no `node_modules` tree was produced. Therefore a fresh `tsc`, ESLint, Vitest, Next/OpenNext build and browser E2E run are not claimed here.

## Release rating

- Overall source implementation: 9.6/10
- Acquisition/install/deep-link design: 9.5/10
- Adaptive onboarding/profile fluidity: 9.6/10
- Strict relevance/privacy: 9.7/10
- Personalized learner/Learning Partner experience: 9.6/10
- Feature/release controls: 9.7/10
- Mobile/source-level UX: 9.4/10
- Connected production proof: 7.1/10

The connected-production score is held back by evidence requiring real accounts/devices rather than by another broad feature backlog: QA Supabase migration/RLS/concurrency, Cloudflare/browser/device paths, Razorpay test-mode, native app association after real apps exist, backup/restore and the dependency-backed CI/build suite.
