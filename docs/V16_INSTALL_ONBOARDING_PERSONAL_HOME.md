# V16 — install, adaptive onboarding and role-specific home

V16 extends V15 without changing the core identity or relevance boundaries. One human still has one profile and one or more role memberships. The active-role switch changes the operational home; it does not create a second account.

## Product decisions

### Referral instead of a blanket first-signup discount

The existing referral reward remains attendance-qualified. A first-signup discount was deliberately not added: it rewards account creation rather than successful learning, is easy to farm, and adds money/refund/tax states before the user has received value. First-party referral links are therefore the default acquisition mechanic. Unknown or invalid referral codes remain non-blocking.

### First-party links instead of Firebase Dynamic Links or Branch

Firebase Dynamic Links was shut down on 25 August 2025. V16 uses normal HTTPS URLs, a first-party `/r/[code]` handoff, the installable web app, Android App Links and Apple Universal Links. No new deep-link SaaS dependency is introduced.

Android verification data is served from `/.well-known/assetlinks.json`. Apple association data is served from `/.well-known/apple-app-site-association`. The routes remain empty until a real signed native app identifier is configured.

### PWA first, native stores when real apps exist

`/install` is the install/share hub. It offers the PWA install prompt when the browser exposes it, iOS Add-to-Home-Screen guidance, a first-party QR code and copyable link. Google Play / App Store buttons render only when `enableNativeStoreLinks` is active and real HTTPS store URLs exist. V16 does not pretend a native app exists before publication.

An in-product QR scanner is deliberately not added. Modern phone cameras already scan QR codes; requesting camera permission inside MentorPool would duplicate device capability and create another privacy/permission surface without improving acquisition.

## Adaptive learner onboarding

The mandatory core is configurable and deliberately small:

- current main field / enabled vertical;
- current level, 1–5;
- current goal;
- institution only when an operator explicitly requires it;
- area of study/current field only when an operator explicitly requires it.

`onboarding_questions` stores contextual questions. A question may apply to a vertical, vertical category, goal, or all learners; it may be required or optional and supports text, single-select, multi-select and yes/no responses. The singleton onboarding settings row caps how many contextual questions can appear.

Learners can edit the same focus later at `/settings/profile`. Saving a new focus invalidates recommendation digest state so automatic surfaces recalculate from the new field/level/goal rather than the signup snapshot.

## Personalized learner home

When `enablePersonalizedLearnerHome` is active for the signed-in learner, `/` becomes the learner home instead of the public marketing landing page. The calm priority order is:

1. a currently live class;
2. the next enrolled upcoming class;
3. a source-attributed seasonal event in the current field;
4. the strongest strict next-step recommendation;
5. an honest empty state rather than unrelated filler.

The page then exposes scannable sections for ongoing classes, upcoming classes, strict next steps, relevant verified Learning Partners, incoming same-field invitations and past learning. Past classes link back to their normal session page so recordings, notes, reviews and completion evidence remain one source of truth.

Trust-weighted Learning Partner ranking runs only after the strict relevance check. Delivery history, reviewed credentials, approved professional links, attendance-backed endorsements and sufficiently supported ratings may order already-relevant partners; they never make an unrelated partner relevant.

## Learner ↔ Learning Partner discovery

Learner-to-partner discovery remains explicit opt-in. `/settings/profile` controls:

- whether active learning intent may appear to verified Learning Partners;
- whether a relevant upcoming class invitation may be sent;
- whether a coarse activity band may be shown.

The mentor feed receives an opaque search-signal identifier, not learner email/phone. The invitation RPC resolves that signal server-side and independently re-checks expiry, opt-in, blocks, verification, session ownership and field match.

The Learning Partner dashboard may show relevant learner demand and open pools only when `enablePersonalizedPartnerHome` is active. Match percentages are routing aids, not learner-quality or employability scores.

## Seasonal / announcement mode

V16 deliberately does not create flags such as `SSC_CRUSH`, `CTET_SEASON` or `DIWALI_MODE`. The feature switch controls the capability; actual exam, application, interview, result, hiring and seasonal events are rows in `seasonal_events`.

Each event has a field/domain, HTTPS source, source label, official-source marker, visibility window, optional important time, priority and internal CTA. Learner/partner projections require current-field relevance. The platform does not crawl government sites automatically in V16; a platform operator supplies the attributable source and dates. This keeps the source of a high-impact announcement reviewable and prevents a broken scraper from globally rearranging the home page.

## Feature flags

V16 uses the normal master → audience → named-user resolution. Master OFF wins.

- `enableInstallHub`
- `enableQrSharing`
- `enableReferralDeepLinks`
- `enableNativeStoreLinks`
- `enableAdaptiveOnboarding`
- `enableProfileFocusEditing`
- `enablePersonalizedLearnerHome`
- `enablePersonalizedPartnerHome`
- `enablePartnerLearnerDiscovery`
- `enablePartnerSessionInvites`
- `enableProfileMatchScores`
- `enableSeasonalSpotlights`
- `enableSeasonalCountdowns`
- `enableTrustWeightedPartnerRanking`

Safety, RLS, audit, money idempotency and privacy checks are still invariants rather than switches.

## Native-app environment variables

These remain empty until signed native applications actually exist:

```dotenv
NEXT_PUBLIC_ANDROID_APP_URL=
NEXT_PUBLIC_IOS_APP_URL=
ANDROID_PACKAGE_NAME=
ANDROID_SHA256_CERT_FINGERPRINTS=
IOS_TEAM_ID=
IOS_BUNDLE_ID=
```

## Release / regression commands

```bash
npm run verify:migrations
npm run verify:flags
npm run verify:v15
`test:v15-relevance` — never built (see `npm run docs:verify`)
npm run verify:v16
npm run lint:gherkin
npm run a11y:scan
npm run docs:verify
npm run release:check
```

Connected CI still owns dependency-backed typecheck/lint/unit/build/browser execution and real Supabase/Razorpay/Cloudflare proof.
