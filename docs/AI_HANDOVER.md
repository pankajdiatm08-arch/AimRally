# MentorPool engineering handover

> ## Read this first — 6 Sep 2026
>
> Five things changed that a newcomer will otherwise get wrong, and each one
> is written up in full in `tests/REGRESSION.md`.
>
> **1. Sign-in and sign-up are two doors, and each refuses what the other
> handles.** Until 5 Sep there was no sign-up at all: accounts appeared as a
> side effect of signing in. `/login/phone` now refuses an unknown number
> (`ACCOUNT_NOT_FOUND`); `/signup` refuses one that already has an account
> (`PHONE_ALREADY_USED`) and collects a **username** before creating anything.
> `phoneSignIn.ts` and `phoneSignUp.ts` are separate files so neither can
> drift into being the other. **This is locked — see `CLAUDE.md`.**
>
> **2. `MOCK_DB` is not "the local driver". There are three.**
> `if (MOCK_DB) … else <Supabase>` sends `pglite` down the Supabase branch,
> which has no service-role key. This shipped twice: phone sign-in could not
> work at all on pglite, and the first draft of sign-up answered `403`. Use
> `MOCK_DB || PGLITE_DB`. Both local readers also need the cookie **pair**
> `mock_uid` + `mock_boot` — set only the first and you get a "signed in"
> response that 401s on the next request.
>
> **3. A green unit suite says nothing about Postgres.** All 1197 run on the
> mock. `create_payment_order` failed to set the NOT NULL `payer_user_id` from
> migration 024 to 175 — **the ordinary buy path could not create an order** —
> while `mock/rpc.ts` set it correctly and every test passed. Mock-green and
> Postgres-broken simultaneously is a real state; `pglite` is what
> distinguishes them.
>
> **4. Seed data can stand in for a code path.** Nothing caught the above
> because `payment_orders.csv` seeds an order for the exact session all four
> money journeys use, so the function always took its idempotent branch and
> the INSERT never executed. **A fixture that satisfies an idempotency check
> hides the create path behind it.**
>
> **5. "Endpoint exists, no UI calls it" has now happened four times** —
> `fullName`, `username`, `signUpWithPassword`, and `openRazorpayCheckout`
> (that last one a false alarm of my own: PowerShell's `-Path` treats `[id]`
> as a character class and silently skipped every dynamic route. **Use
> ripgrep for anything load-bearing.**) A schema column plus a validated
> endpoint is not a feature until one screen calls it.
>
> Current measured state: **175 migrations**, 1197 unit tests / 87 files,
> `test:db` 12/46, smoke 8/41, **62 UI journeys**, 196 screenshots.

## 1. Product model

MentorPool is a demand-led learning marketplace and native lightweight learning platform.

- Learners create or join a learning pool or an already scheduled class.
- A verified Learning Partner accepts demand or publishes a class.
- Institutions can operate managed cohorts and optionally sync events to an external LMS.
- Career/advisory requests are framed around transferable skills and must not collect employer-confidential project information.
- Learners can publish selected education, exam, employment, certification, course and badge evidence with explicit trust labels.
- Razorpay is the commercial payment/settlement boundary. MentorPool owns pricing, entitlement, refund logic, invoices and reconciliation state.

## 2. Runtime topology

> ### ⚠️ Corrected 6 Sep 2026 — the deploy target is **Render**
>
> This diagram said "Cloudflare Workers/OpenNext (budget production) or
> Vercel". Measured against the repository:
>
> | Artefact | Present? |
> |---|---|
> | `render.yaml` | ✅ |
> | `Dockerfile` | ✅ (Render deploys containers, so these agree) |
> | `wrangler.jsonc` | ✅ **but undeployable** |
> | `vercel.json` | ❌ |
> | wrangler / opennext / cloudflare / vercel dependencies | **none** |
>
> With **zero** Cloudflare or Vercel packages installed, `wrangler.jsonc`
> cannot be deployed with this project's own toolchain. `ENVIRONMENTS.md` and
> `CLAUDE.md` are the accurate pair: `develop` → QA, `main` → prod, via
> `RENDER_DEPLOY_HOOK_QA` / `_PROD`.
>
> Treat Cloudflare and Vercel references elsewhere in `docs/` as historical.
> This matters beyond tidiness: `VENDOR_BOUNDARIES.md` builds its whole cost
> model on "sub-daily Vercel cron", so that costing is written against a
> platform this project does not deploy to.

```text
Browser
  -> Render (Docker container; `render.yaml`)
      -> Supabase Auth + Postgres/RLS + current private Storage
      -> Cloudflare RealtimeKit when interactive audio/video is enabled
      -> Razorpay Orders / Checkout / Refund / Route transfers when money is enabled
      -> optional approved DigiLocker Requester integration
      -> optional institution connector outbox
```

The initial production profile does not require a third-party LMS. Classes, cohorts, materials, live-room state, chat, attendance, recordings, progress, certificates, support and credential proof are native.

## 3. Repository map

| Area | Main locations |
|---|---|
| Pages and route handlers | `src/app` |
| Reusable UI | `src/components` |
| Domain config and terminology | `src/config` |
| Identity/auth | `src/lib/auth` |
| Feature flags | `src/lib/config` |
| Database facade and repositories | `src/lib/db` |
| Mock persistence | `src/lib/db/mock` and `mock-data` |
| Payments/Razorpay | `src/lib/payments` |
| Storage | `src/lib/storage` |
| Live delivery | `src/lib/live` |
| Credential/DigiLocker seam | `src/lib/credentials` |
| SQL migrations | `supabase/migrations` |
| Release tooling | `scripts` and `.github/workflows` |
| Behaviour specifications | `tests/features` |

## 4. Environments

- `DB_DRIVER=mock`: persistent CSV lower environment with test personas; no real Supabase or money.
- `DB_DRIVER=supabase`: Supabase-backed auth/database/storage with RLS.
- `NEXT_PUBLIC_APP_ENV=development|qa|production`: validated and normalised.
- Runtime feature flags live in the database, not in a production code fork. Optional capabilities support master/global, learner, Learning Partner, anonymous and per-user targeting; master OFF always wins.

Never seed mock personas into a real Supabase project.

## 5. Release scripts

⚠️ **SIX OF THE NINE ENTRIES HERE NAMED FILES THAT DO NOT EXIST.** They
described a **Vercel** release pipeline; hosting was reconciled to **Render**
(ADR-011) and those scripts were never written. Found by the pointer check in
`npm run docs:verify`, which now fails the build on this class of error.

What exists:

- `scripts/migrate.mjs`: direct-Postgres, SHA-256 migration ledger, transaction per migration, QA parity required before production.
- `scripts/preflight.mjs`: fails closed when required seams or attestations are missing.
- `scripts/verify-v12.mjs`: low-cost auth/channel/media/privacy contract gate.

Removed as never-built: `supabase-smoke`, `vercel-env-sync`,
`deploy-production`, `razorpay-smoke`, `verify-production-release`,
`deploy-cloudflare-budget`. **Deployment today is the GitHub workflows**
(`.github/workflows/deploy-qa.yml`, `deploy-prod.yml`) plus
`docs/ENVIRONMENTS.md` — not a local deploy script. The Razorpay smoke test in
particular is still owed: nothing has run against a real gateway.

## 6. Payment lifecycle

1. Application creates an internal order in paise.
2. Razorpay order is created with the internal order ID as receipt/reference.
3. Browser opens Razorpay Checkout.
4. Signed webhook records captured payment idempotently.
5. Refund request creates an immutable local intent and sends Razorpay an idempotency key.
6. Payout release uses Razorpay Route from the captured learner payment to the approved linked account.
7. Net payout after persisted TDS is transferred; a missing account, payment ID or TDS result records a failed payout rather than silently continuing.
8. Reconciliation reports differences and never auto-mutates money state.

## 7. Learner credibility model

Credential types:

- exam result
- school
- college/university
- certification
- employment/apprenticeship
- course/long-term training
- badge/micro-credential
- other evidence

Evidence options:

- self-declared
- external HTTPS evidence link
- Learning Partner endorsement for a course they delivered
- MentorPool-issued attendance-backed certificate
- human-reviewed DigiLocker reference
- provider/API-verified DigiLocker document after approved Requester integration

Separate profile links support LinkedIn, GitHub, portfolio, company, Credly, institution and other reviewed HTTPS destinations. All public sharing is opt-in and excludes contact details and reviewer notes.

## 8. Feature flag discipline

Every visible capability has:

- master switch
- learner/partner/anonymous targeting where relevant
- user override
- reason and audit history
- human label/category/risk/lifecycle
- connected/not-connected state

### The kill switch is `rollout`, and `enabled` is not an input

This section previously said "Master OFF is an emergency stop. A user
override cannot bypass it." That is **only true for `rollout = 'none'`**, and
it is worth being exact because getting it wrong shipped a live flag:

- Since migration 125 the switch is **`rollout`** (`none` | `listed` | `all`).
  **`enabled` is DERIVED from it by a trigger** — `sync_flag_rollout` is
  `before insert **or update**` and ends every branch with
  `new.enabled := (new.rollout = 'all')`.
- `rollout = 'none'` is the emergency stop: it is resolved first and a
  per-user override cannot bypass it.
- **`rollout = 'listed'` is different** — an override IS evaluated before the
  `listed` check, which is the entire point of `listed`. So under `listed`, an
  override *can* turn the flag on for a named person.
- Migration 178 adds `feature_flags_enabled_matches_rollout`, so writing an
  inconsistent pair now fails at write time.

**Writing a new flag: `insert … (enabled, rollout) values (false, 'all')`
creates an *ENABLED* flag.** The `false` is discarded by the trigger. To ship
a flag off, write `rollout = 'none'`. Migration 177 got this wrong and shipped
`enableRuntimeBranding` on, with its own comment saying otherwise; it was
invisible because the table it gates seeds empty, so the page looked correct.
Set the three audience columns explicitly too — `null` inherits the master —
and leave `is_connected = false` until a runtime reader exists, because
`npm run verify:flags` fails the build on a flag that claims a reader it does
not have.

Production activation order for the money flags is in
`docs/PRODUCTION_PROFILES.md`; environment and promotion mechanics are in
`docs/ENVIRONMENTS.md`. (This line used to point at a `PRODUCTION_DEPLOYMENT`
document that does not exist and never has — the same dead pointer was in
`FINAL_RELEASE_REVIEW.md` and `V12_FINAL_REVIEW.md`, and
`npm run docs:verify` now fails on that class of error.)

### Runtime brand and theme (177/178)

The product name, short name, slogan, tagline, description, logo path and four
theme tokens are editable at runtime from `/admin/branding`, with no deploy —
`NEXT_PUBLIC_*` cannot do this because Next inlines those values at build
time. Gated by `enableRuntimeBranding`, which gates the **read**, so switching
it off is the undo and preserves the stored values. Full behaviour, and the
CSS-injection and dark-mode reasoning, in `docs/UI_UX_SYSTEM.md`; the incident
procedure is `docs/RUNBOOK.md` §7c.

## 9. UI principles

- Goal-first discovery, not a feature catalogue.
- Consistent public terms: Learner, Learning Partner, Industry Advisor, learning pool, class, cohort.
- Trust evidence before checkout.
- One primary action per screen.
- Mobile navigation uses a compact menu; desktop uses grouped exploration.
- All async mutations need pending, success and actionable error states.
- Do not hide a disabled capability without explanation.
- Public credentials always show how they were verified.

## 10. Contributor checklist

Before handing work to another person/AI:

```bash
npm run typecheck
npm run lint
npm run lint:gherkin
npm run verify:migrations
npm run a11y:scan
npm run docs:verify
npm run verify:native
npm run verify:v10
`verify:production` — never built (see `npm run docs:verify`)
npm run verify:v11
npm run verify:v12
npm run test:unit
npm run build
```

For a DB change, also run it against an isolated QA Supabase project and execute the relevant authenticated RLS scenarios. Structural checks alone are not enough.

## 11. V11 budget and market surfaces

### Budget release

The low-cost topology is Cloudflare Workers/OpenNext + Supabase. Razorpay is required only when money flags are activated. Google OAuth is the default identity-delivery path to avoid requiring SMTP during the pilot; it is still an external identity party.

⚠️ **THIS LIST USED TO NAME EIGHT FILES AND SIX OF THEM DID NOT EXIST.**

The removed entries were a `BUDGET_PRODUCTION` doc plus
`verify-budget-deployment`, `deploy-cloudflare-budget`,
`configure-supabase-budget-cron`, `backup-supabase-budget` and
`restore-check-supabase-budget` — under a heading saying **"Read and run"**,
in the document a new engineer is pointed at first. Found by the pointer check
in `npm run docs:verify`, not by anybody reading it.

(Named without their paths on purpose: writing `docs/…` or `scripts/…` here
would make this very paragraph a dead pointer and fail the check it
describes.)

What actually exists today:

```text
docs/PRODUCTION_PROFILES.md          the native and managed profiles
docs/VENDOR_BOUNDARIES.md            what each vendor costs and how to leave it
.env.budget.cloudflare.example       the budget-profile variables
scripts/budget-env.mjs               budget env handling
scripts/cloudflare-size-check.mjs    Worker bundle size against the limit
```

Deployment and promotion mechanics are in `docs/ENVIRONMENTS.md`. **The budget
Cloudflare path is a documented intention, not a built pipeline** — there is
no deploy script for it, and the live target is Render (ADR-011). Treat this
section as a design note until something here can actually be run.

Never claim that the free plan is production-proof. Build with OpenNext, measure through Wrangler, preview in the Worker runtime and monitor CPU/request/storage use.

### Offline consulting

```text
migrations 076, 079, 083
src/lib/offlineConsulting/*
src/lib/db/repositories/offlineConsulting.ts
src/app/offline-consulting/*
src/app/api/offline-consulting/*
```

Only coarse city/area and a public venue category are allowed. Exact address/contact stays out of the request. The cost planner is independently gated; automated paid collection remains deliberately disconnected.

### Smart recommendations and endorsements

```text
migrations 077, 082
src/lib/recommendations/*
src/lib/db/repositories/recommendations.ts
src/app/search/*
src/app/api/recommendations/*
src/app/api/mentors/[id]/endorsements/*
```

The feed is explainable and paginated. Peer intent is opt-in/adult/circle-scoped and never exposes a peer user/profile ID. Endorsements require attendance.

### Assessments and learner-controlled proof

```text
migrations 078, 080, 081
src/lib/assessments/*
src/lib/db/repositories/assessments.ts
src/app/assessments/*
src/app/mentor/assessments/*
src/app/api/assessments/*
```

Manual/daily/weekly objective tests are supported. Answer keys are not returned in learner payloads. Scores remain private unless the learner publishes a selected result; optional attendance is a separate choice.

### Current market thesis

Start in one dense city/college/community cluster. Route a search into an existing class or pool before creating another fragmented demand object. Use public answered questions, attendance-backed proof and institution/community distribution. Do not compensate for missing demand density with more features or paid acquisition the budget cannot support.


## 12. V12 low-cost channels and media

- Authentication can be independently released for generic email, Google, Microsoft/Outlook and phone OTP. Generic email requires production SMTP; phone/WhatsApp requires a telecom provider.
- In-app notifications are the durable baseline. Email and WhatsApp are evaluated for the recipient and fall back to in-app. FormSubmit is only a general anonymous emergency-contact transport.
- `LIVE_PROVIDER=auto` with Cloudflare RealtimeKit credentials uses a WebRTC SFU for interactive audio/video. It is not a Netflix/Hotstar-style one-way CDN stream.
- Migration 086 reserves the full configured participant/session allowance before token issuance, serializes the monthly ceiling and degrades video to audio to text. Manage it at `/admin/media-budget`.
- Nearby discovery is independently opt-in for learners and verified Learning Partners. Partner output is coarse demand bands and public-venue opportunities, never learner identity, GPS or exact counts.
- Do not add Neon or a second transactional database without measured Postgres saturation and an explicit partition key. Scale media with the SFU/CDN; scale Postgres first with indexes, bounded pagination, pooling and projections.

## Stakeholder demo and public discovery (V14)

The stakeholder showcase is a separate Cloudflare Worker running QA/mock data. Production `/demo` only mints a short-lived signed handoff while `enableStakeholderDemo` is enabled. Never expose mock identities by changing the production data driver. Read `docs/STAKEHOLDER_DEMO_AND_SEARCH_VISIBILITY.md` before changing demo/login/search-crawler behavior.

Public search visibility is implemented with dynamic robots/sitemap, canonical metadata and truthful JSON-LD. `OAI-SearchBot` and `Claude-SearchBot` are search-crawler controls; `GPTBot` and `ClaudeBot` are separately controlled training crawlers. Do not change that distinction without an explicit data-governance decision.

## V15 runtime terminology and strict relevance

Public wording is now request-aware. Read `docs/V15_TERMINOLOGY_AND_RELEVANCE.md`, `src/config/terminology.ts`, `src/lib/config/runtime-terminology.ts`, `/admin/terminology`, and migrations 098-100 before changing public role/session/campaign nouns.

Stable internals remain canonical (`mentor`, `learner`, `session`, `campaign`). Do not rename routes, role values, database columns, audit actions or integration event identifiers to satisfy a presentation request. Save public wording in `runtime_terminology`; `enableRuntimeTerminology` controls master/audience/user exposure.

Automatic learner recommendations are intentionally stricter than explicit Search. The dedicated For-you page, scheduled digests, signed-in learner Home Upcoming and Discover-without-query all require `enableSmartRecommendations`, `enableHyperPersonalRecommendations` and `enableStrictDomainRecommendations`. If the learner context is unknown or the guard is OFF, return no automatic cards. Never fall back to unrelated global inventory.

Domain classification lives in `learning_domain_terms`; cross-domain progression lives in `learning_domain_transitions`. Same-domain and curated cross-domain automatic movement must stay at the same level or at most one level higher. Add a new career/exam relationship as explicit data and add a regression example; never infer cross-career movement from generic words such as `interview`, `advanced`, `tech` or `exam`.
