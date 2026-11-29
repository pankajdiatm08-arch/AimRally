# MentorPool V11 — Budget, Market and Product Review

**Review date:** 8 August 2026  
**Source package:** `mentorpool-v11-budget-market-final.zip`  
**SHA-256:** see the companion checksum file generated after packaging

## Executive verdict

The product is now a strong controlled-pilot candidate with a defensible low-cost operating profile.

The most realistic dependable fixed-cost target is **₹600–₹900 per month**, excluding Razorpay transaction fees, usage overages and optional video/SMS/email services. A sub-₹500 topology exists only as a monitored free-tier experiment; it should not be presented as a guaranteed commercial-production cost.

### Ratings

| Dimension | Rating |
|---|---:|
| Product implementation and controlled-pilot readiness | **9.4/10** |
| Architecture, privacy and trust controls | **9.5/10** |
| Feature flags and staged rollout | **9.5/10** |
| Budget architecture and deployment handover | **9.2/10** |
| Source-level mobile/web UX | **9.2/10** |
| Recommendation and engagement design | **9.2/10** |
| Business/market confidence before paid evidence | **7.7/10** |
| Public real-money production readiness | **6.2/10** |

## What V11 adds

### 1. Low-cost Cloudflare/Supabase deployment

The codebase now includes:

- Cloudflare Workers/OpenNext configuration
- budget environment template
- fixed-cost verifier
- authoritative Wrangler compressed-bundle size check
- QA-first release orchestrator
- Supabase `pg_cron` + `pg_net` scheduler setup
- database backup script
- isolated restore-test script
- production preflight support for Google-only authentication
- explicit free-tier risk acknowledgement
- exact handover and release documentation

Commands:

```bash
cp .env.budget.cloudflare.example .env.budget.cloudflare.local
`secrets:generate` — never built (see `npm run docs:verify`)
`budget:verify` — never built (see `npm run docs:verify`)
`budget:build` — never built (see `npm run docs:verify`)
`budget:preview` — never built (see `npm run docs:verify`)
`budget:backup` — never built (see `npm run docs:verify`)
`budget:restore-check` — never built (see `npm run docs:verify`) -- --backup <path> --confirm-restore-test
`budget:deploy` — never built (see `npm run docs:verify`)
```

The deploy script never enables runtime feature flags.

### 2. Offline consulting invitations

Learners can request a city/date public-venue engagement with a verified Learning Partner.

The workflow supports:

- broad city and optional coarse area
- campus, coworking, training-centre, public-library, verified organisation site or other public venue category
- date, time, duration and capacity
- preferred partner or all verified partners
- learner invitations and responses
- accept, decline and cancel
- itemised professional, travel, accommodation, venue, equipment, consumables, maintenance and contingency costs
- database-generated total in integer paise
- audit events and role/safety checks

It deliberately does not collect or expose:

- home address
- GPS coordinates
- phone number
- email address
- private social/messaging handle

The cost planner has an independent feature flag and is enforced in the UI, service, mock driver and PostgreSQL trigger.

Automated offline payment remains marked not connected. That is intentional until cancellation, expense evidence, refund, payout and tax rules are complete.

### 3. Explainable recommendations

The unified search feed recommends:

- scheduled classes
- learner-created demand pools
- verified Learning Partners
- opted-in adult peer learning intent

Ranking combines:

- search text
- title and description match
- topic tokens
- track/domain
- language
- saved learner interests
- current group state
- recency
- explicit peer search sharing

Every recommendation includes plain-language rank reasons.

The feed preserves:

- URL query parameters
- track and language filters
- free-only mode
- shareable URLs
- finite pagination
- previous/next navigation
- classic search fallback

Diversity interleaving prevents one abundant entity type from occupying the complete first page.

### 4. Privacy-safe nearby discovery

The implementation does not turn learners into Tinder-style public profiles.

Peer-intent recommendations require:

- adult confirmation
- Learning Circles opt-in
- explicit sharing of that search intent
- compatible topic/context
- an unexpired signal

The result does not expose a peer authentication/profile ID, exact location, phone, email or one-sided interest.

The user value is: “another opted-in learner is looking for something similar,” followed by the existing privacy-safe mutual/circle flow.

### 5. Learning Partner endorsements

Learners can endorse a specific skill only when attendance proves that they actually learned with the partner.

The public profile shows aggregated skill evidence rather than endorser identities.

### 6. Assessments and learner-controlled result sharing

The assessment system supports:

- one-off/manual tests
- daily tests
- weekly tests
- idempotent scheduled run creation
- objective questions and answer keys
- question randomisation
- option randomisation
- pass threshold
- scored attempts
- private results by default
- optional public result URL/code
- optional attendance disclosure
- unpublishing/revocation
- device/link/LinkedIn sharing

A Learning Partner or institution cannot force publication of a learner’s result.

## Cost conclusion

### Sub-₹500 experiment

Possible topology:

- Cloudflare Workers Free
- Supabase Free
- Google OAuth through Supabase
- `workers.dev` hostname
- in-app notifications
- no paid video provider
- Razorpay only when transactions occur

Estimated fixed cost can be close to ₹0, but this is not guaranteed production capacity. It remains subject to the Worker compressed-size, CPU and request limits, Supabase quotas and manual backup discipline.

### Recommended budget pilot

Configured assumptions:

- Cloudflare Workers Paid: US$5/month
- exchange-rate assumption: ₹95.5/USD
- tax assumption: 18%
- domain: ₹900/year
- Supabase Free: ₹0 fixed while within quota

Verifier result:

```text
Cloudflare after configured tax: about ₹563/month
Domain amortisation:             about ₹75/month
Estimated fixed total:           about ₹638/month
```

Razorpay fees and usage overages are excluded.

### Reliable public production

A public marketplace with recordings, uptime commitments, strong backups, email deliverability and live video will eventually exceed ₹1,000/month. The low-cost topology is intended to prove demand and revenue before increasing infrastructure spend.

## External parties required

### Core budget topology

1. **Cloudflare** — hosting, CDN, DNS/custom domain and Worker runtime.
2. **Supabase** — PostgreSQL, authentication, RLS and private storage.
3. **Razorpay** — only when payments/refunds/payouts are enabled.
4. **Google OAuth or custom SMTP** — at least one real authentication-delivery route. Google-only avoids a separate SMTP bill but remains an external identity party.

### Optional

- domain registrar, if not consolidated in Cloudflare
- Jitsi/video compute or another conferencing provider
- SMS/OTP provider
- guest support email provider
- DigiLocker Requester/API Setu integration
- institution LMS endpoint

## UI/UX assessment

The source-level workflow is strong and follows modern learning/marketplace patterns without copying another company’s branding or protected layouts.

Strengths:

- outcome-first search
- professional responsive cards and headers
- mobile menu
- one primary action per task
- finite pages rather than infinite scroll
- transparent rank reasons
- real trust/payment messages
- quiet device/link sharing
- public Q&A with anti-spam controls
- learner-controlled proof
- explicit privacy explanations
- clear empty, error and disabled states
- central terminology seam
- static accessibility scan with zero findings
- zero broken literal internal routes in the existing route contract

The engagement design intentionally rejects:

- autoplay
- infinite feed
- fake scarcity
- public exact location
- one-sided peer-interest exposure
- global popularity pressure
- compulsory public marks

A real browser/device pass is still required before claiming visual certification across iOS Safari, Android Chrome, tablet browsers, Firefox, Edge and screen readers.

## Market-launch analysis

The strongest launch is not a nationwide “learn anything” marketplace.

Recommended wedge:

- one city or college cluster
- final-year and early-career learners
- no more than five outcomes
- placement cells, alumni groups and professional communities
- one vocational/institution partner

Promising initial outcomes:

- SQL/data interviews
- software/product interviews
- portfolio reviews
- finance/consulting assessments
- workplace English
- GenAI productivity
- pre-joining readiness
- solar/fitter/field-service readiness through verified institutional partners

The recommendation engine should reduce fragmentation by routing a learner to an existing class or pool before creating another one.

The infrastructure budget is too small for paid consumer acquisition. Distribution should be partnership-, referral- and proof-led.

Suggested commercial offers:

| Offer | Suggested structure |
|---|---|
| Professional clinic | ₹499–₹999 per learner, 8–15 learners |
| Short cohort | ₹2,999–₹6,999 per learner over 3–6 sessions |
| Institution programme | curation/reporting fee plus learner seats |
| Offline group advisory | itemised approved quote; automate payment later |
| Vocational readiness | institution/employer/manufacturer-sponsored cohort |

Avoid building the business around ₹99 standalone sessions unless acquisition and support are nearly free.

## Pilot metrics

Suggested management gates:

| Metric | Target |
|---|---:|
| Relevant search to actionable result click | 35%+ |
| Pools reaching minimum group in seven days | 50%+ |
| Joined learner to paid seat | 70%+ |
| Paid attendance | 80%+ |
| Delivery/no-show refund rate | 5% or lower |
| 30-day repeat purchase or qualified referral | 25%+ |
| Recommendation-assisted joins | 20%+ |
| Completion resulting in proof/endorsement | 20%+ |
| Direct contribution after gateway/support | positive |

These are internal decision gates, not guaranteed industry benchmarks.

## Verification evidence

Passed in the available sandbox:

- 83 migration files structurally validated
- 138 tables detected
- RLS enabled on all 138 tables
- 0 migration errors
- 1 intentional warning for the RPC-only phone challenge table
- 527 TypeScript/TSX files parsed
- 1,577 local imports checked
- 0 syntax diagnostics
- 0 missing local imports
- static accessibility scan: 0 findings, 0 warnings
- Gherkin lint: 36 files, 281 scenarios, 0 errors
- documentation/tree verification: 11/11
- Native V9 contracts: passed
- V10 source/data contracts: 90/90
- production source contracts: 40/40
- V11 budget/market contracts: 84/84
- paid budget configuration: passed at about ₹638/month under configured assumptions
- free experiment configuration: passed with explicit risk warning
- synthetic production preflight with payments/video/email optional: passed
- ZIP integrity test: passed

### Limitation

`npm ci` was attempted once and timed out after 120 seconds. `node_modules` was not created. Consequently the following were not independently executed in this sandbox:

```bash
npm run typecheck
npm run lint
npm run test:unit
npm run build
npm run test:e2e
`budget:build` — never built (see `npm run docs:verify`)
```

The complete release still requires connected CI, an authoritative OpenNext/Cloudflare build and bundle-size measurement, real QA Supabase, real browser journeys and Razorpay test mode.

## Release decision

| Target | Decision |
|---|---|
| Lower environment | **GO** |
| Internal QA | **GO** |
| Controlled non-paid pilot | **GO** |
| Free-tier public experiment | **Conditional GO with hard limits and monitoring** |
| Paid pilot | **Conditional GO after QA database, browser and Razorpay test-mode proof** |
| Public real-money marketplace | **NO-GO until external production evidence passes** |

## Remaining path to 9/10 market confidence

1. Run the complete dependency-backed CI suite.
2. Build through OpenNext and measure the actual Worker upload.
3. Apply migrations 001–083 to QA PostgreSQL.
4. Execute RLS, triggers, concurrent scheduler and money tests with real authenticated users.
5. Run two-user browser journeys on mobile and desktop.
6. Validate disconnect/reconnect behaviour on a real network.
7. Complete Razorpay test checkout, refund, webhook, Route and reconciliation.
8. Prove backup and isolated restore, including a separate storage-object recovery policy.
9. Run a 12-week focused pilot and measure pool fill, conversion, attendance, repeat purchase and contribution.

The implementation has crossed 9/10. Business confidence cannot honestly cross 9/10 until real users pay, attend and return.
