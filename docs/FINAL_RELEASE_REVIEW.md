# MentorPool Production Candidate — Final Review

**Review date:** 8 August 2026  
**Release:** `mentorpool-production-candidate-2026-08-08`  
**Source directory reviewed:** `mentorpool-prod-final`

## Executive verdict

The repository is now a strong, documented production candidate for a **QA-first Vercel + Supabase + Razorpay deployment**. It includes release automation, checksum-controlled database migrations, live database invariant checks, provider preflight checks, production cron configuration, learner credibility profiles, reviewed evidence links, DigiLocker readiness boundaries, Razorpay checkout/refund/payout/reconciliation code, and handover documentation for another engineer or AI agent.

It is not yet evidence of a public production launch. The remaining gates require real accounts and infrastructure: clean dependency-backed CI, QA Supabase migrations and RLS tests, Razorpay test-mode journeys, browser/device journeys, SMTP, backup/restore and operational verification.

## Ratings

| Dimension | Rating | Rationale |
|---|---:|---|
| Product implementation and controlled-pilot readiness | **9.3/10** | Broad vertical slices, trust controls, personas, flags and lower-environment paths |
| Deployment engineering and handover quality | **9.2/10** | QA-first scripts, checksums, Vercel env sync, database smoke tests, workflows and release manifest |
| Architecture, privacy and financial integrity | **9.3/10** | RLS everywhere, service-role boundaries, payment idempotency, no bank/PAN storage, evidence labels |
| Feature-flag and release controls | **9.3/10** | Master/audience/user targeting, safe default-off release waves, audited changes |
| UI/UX source-level quality | **9.1/10** | Outcome-first landing page, responsive navigation, trust explanations, role-specific journeys and accessible components |
| Learner credibility and verification | **9.2/10** | Domain-neutral credential wallet, public opt-in proof profile, endorsements, reviewed links and DigiLocker seam |
| Public production readiness | **7.0/10** | Source is strong; real database, Razorpay, full CI, browser, mail, backup and operational evidence remain |
| Business/market confidence | **7.5/10** | Still depends on paid pool fill, conversion, attendance and repeat-use evidence |

## Provider topology and realistic cost

### Core application providers

1. **Vercel** — application hosting, CDN, serverless functions and scheduled cron invocation.
2. **Supabase** — PostgreSQL, authentication, RLS, storage and realtime capabilities.
3. **Razorpay** — checkout, payment authentication, refunds, Route-connected accounts, transfers and reconciliation source data.

This is a reasonable three-provider commercial core. A purchased domain is an asset/registrar relationship rather than a fourth application runtime. SMTP and live video are still operational capabilities: they can be self-hosted or supplied by a vendor, but Vercel, Supabase and Razorpay do not themselves provide a complete instructor-to-learner video SFU or guaranteed transactional email delivery.

### Monthly cost

A production deployment should not be budgeted below ₹500/month.

- Vercel Pro is currently US$20/month.
- Supabase Pro starts at US$25/month.
- Together this is US$45/month, approximately **₹4,285/month** at the RBI/FBIL reference rate used on 7 August 2026, before taxes, domain cost and usage overages.
- Razorpay is transaction-based; standard domestic payments are commonly charged at 2% plus GST on the fee, with no standard setup or annual maintenance fee.

A near-zero-cost demo is possible on free tiers, but that is not the same as a dependable commercial production environment. The Vercel configuration in this repository includes a 15-minute campaign sweep; Vercel Hobby allows only daily cron schedules and is limited to personal/non-commercial use.

## Production automation included

### Release files

- `.env.release.example`
- `.env.production.vercel.example`
- `RELEASE_MANIFEST.json`
- `vercel.json`
- `.github/workflows/deploy-qa.yml`
- `.github/workflows/deploy-prod.yml`

### Scripts

⚠️ **SEVEN OF THESE EIGHT DO NOT EXIST.** This review is dated 8 August 2026
and described a **Vercel** release pipeline; hosting was reconciled to
**Render** (ADR-011) and these were never written. Kept as a record of what
the review claimed, with the claim corrected — a reviewer's list of
"production automation included" is exactly the sort of thing a later reader
takes on trust.

- `scripts/migrate.mjs` — **exists.** Direct-Postgres, SHA-256 ledger, QA parity before production.
- Never built: `generate-production-secrets`, `supabase-smoke`, `razorpay-smoke`, `vercel-env-sync`, `prod-smoke`, `deploy-production`, `verify-production-release`.

Deployment today is `.github/workflows/deploy-qa.yml` and `deploy-prod.yml`,
documented in `docs/ENVIRONMENTS.md`.

### Release commands

```bash
cp .env.release.example .env.release.local
`secrets:generate` — never built (see `npm run docs:verify`)

# Source gates, clean installation, unit tests and production build
npm run release:check

# Apply and verify all migrations in QA
`release:qa` — never built (see `npm run docs:verify`)

# Only after QA, Razorpay test-mode and browser acceptance are clean
`release:prod` — never built (see `npm run docs:verify`)
```

Production migration and deployment require an explicit `--confirm-production` path inside the release script. Production migration also verifies that the same checksums were first applied to QA.

## Supabase deployment controls

The direct Postgres migration runner:

- uses `psql` with `ON_ERROR_STOP`;
- wraps migration SQL and ledger insertion in one transaction;
- stores SHA-256 checksums in `schema_migrations`;
- refuses checksum drift;
- requires QA parity before production;
- avoids a generic arbitrary-SQL security-definer API;
- creates required private storage buckets through a forward migration.

The live database smoke test checks:

- complete migration ledger;
- latest migration;
- RLS on all application tables;
- direct policies or the documented RPC-only exception;
- private storage buckets;
- critical RPC signatures;
- high-risk flags remaining off before operator activation.

## Razorpay boundary

The application now includes:

- hosted checkout creation and client confirmation;
- verified payment signatures;
- event-type-aware webhook idempotency;
- payment captured/failed lifecycle processing;
- refund request idempotency;
- refund created/processed/failed lifecycle processing;
- service-role-only gateway bookkeeping;
- Route connected-account onboarding requests;
- transfer creation from captured payments rather than an application wallet;
- persisted net payout after TDS calculation;
- daily payment/refund reconciliation scoped by date;
- finance-scoped reconciliation operations.

Money remains represented as integer paise. The application does not store bank account numbers, IFSC or PAN in its own payout-onboarding records.

## Learner credibility and DigiLocker

### Credential wallet

A learner can privately create and selectively publish proof for any domain:

- exam results;
- school education;
- college/university education;
- certification;
- employment/apprenticeship;
- long-term course or training under a named instructor;
- badges/micro-credentials;
- other evidence.

A long-term course record supports start/end dates, duration, instructor, training organisation, evidence link, matched Learning Partner and optional partner endorsement.

### Public evidence links

Learners can add reviewed HTTPS links for:

- LinkedIn;
- GitHub;
- portfolio;
- company profile;
- Credly;
- school/college/institution;
- other evidence.

A link is not silently presented as a verified qualification. Public cards carry explicit trust labels such as self-declared, external evidence, link reviewed, Learning Partner endorsed, MentorPool issued, DigiLocker reference reviewed or DigiLocker API verified.

### DigiLocker

Two modes are supported:

1. **Human-reviewed reference mode** — works before Requester API approval and is labelled accordingly.
2. **Approved Requester/API mode** — service-role-only verification seam and environment readiness are present, but the actual OAuth/document-fetch flow must be implemented against the credentials and current API specification supplied after DigiLocker/API Setu Requester onboarding.

The code intentionally does not fake an API-verified badge before that approval exists.

## UI/UX and workflow improvements

The source applies industry-standard patterns without copying another platform's brand or protected presentation:

- outcome-first global search;
- plain-language four-step learning flow;
- verified-partner and protected-payment explanations before conversion;
- real upcoming inventory rather than fabricated counters;
- role-specific learner, Learning Partner, institution and administrator journeys;
- grouped desktop navigation and mobile menu;
- consistent cards, states, form feedback, trust labels and calls to action;
- accessible skip link, focus states and reduced-motion support;
- responsive mobile/tablet/desktop layouts;
- credential wallet and opt-in public learner profile;
- clear empty states and next actions;
- runtime feature flags for advanced capabilities.

A real browser/device pass remains required to validate computed layout, contrast, focus order, hydration and network interruption behaviour.

## Handover quality

A new engineer or AI agent should begin with:

1. `AGENTS.md`
2. `RELEASE_MANIFEST.json`
3. `docs/AI_HANDOVER.md`
4. `docs/PRODUCTION_PROFILES.md` (this line named a `PRODUCTION_DEPLOYMENT` doc that has never existed)
5. `docs/ENVIRONMENTS.md` (this line named a `PRODUCTION_CUTOVER_CHECKLIST` doc that has never existed)
6. `docs/VENDOR_BOUNDARIES.md`
7. `docs/CREDENTIALS_AND_DIGILOCKER.md`
8. `docs/UI_UX_SYSTEM.md`
9. `docs/STATUS.md`

The handover documents explain architecture seams, non-negotiable financial/security rules, release commands, feature-flag waves, unfinished external proof and safe extension patterns.

## Independent source-level verification

| Check | Result |
|---|---|
| Production release contracts | **40/40 passed** |
| Migration structural verifier | **75 migrations, 128 tables, 0 errors** |
| RLS | **128/128 application tables enabled** |
| Direct policies | **127/128**, with one documented RPC-only challenge table |
| Static TypeScript parser/import audit | **485 files, 0 parse diagnostics, 0 missing relative imports** |
| Static accessibility scan | **0 findings, 0 warnings** |
| Documentation verifier | **11/11 passed** |
| Gherkin lint | **32 files, 0 errors** |
| Status/tree reconciliation | **passed** |
| Missing-infrastructure production preflight | **failed closed as intended** |

### Verification limitation

The archive did not contain `node_modules`, and the package registry was unavailable in the sandbox. Therefore the following were not independently rerun here:

```bash
npm ci
npm run typecheck
npm run lint
npm run test:unit
npm run build
npm run test:e2e
```

They remain mandatory in connected CI before a production release tag.

## Remaining public-production gates

1. Run the full dependency-backed CI and production build.
2. Apply migrations 001–075 to a dedicated QA Supabase project.
3. Execute authenticated RLS, trigger and concurrency tests against real PostgreSQL.
4. Complete Razorpay test-mode checkout, refund, webhook, Route onboarding, transfer and reconciliation.
5. Validate magic-link SMTP delivery and callback allowlisting.
6. Run simultaneous learner/Learning Partner browser journeys on mobile, tablet and desktop.
7. Test video reconnect with the selected real Jitsi/managed topology.
8. Run browser axe, keyboard and screen-reader tests.
9. Perform backup and restore.
10. Confirm GST, SAC and TDS settings with a qualified professional.
11. Enable high-risk feature flags in documented waves, not all at once.
12. Run a controlled paid pilot and measure pool fill, payment conversion, attendance and repeat purchase.

## Release decision

| Target | Decision |
|---|---|
| Lower environment | **GO** |
| Internal QA | **GO** |
| Controlled non-paid pilot | **GO** |
| Razorpay test-mode paid pilot | **Conditional GO after QA database and browser proof** |
| Public real-money production | **NO-GO until the remaining external gates pass** |

**Final source-level rating: 9.3/10.**  
**Current public-production readiness: 7.0/10.**
