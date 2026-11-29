# MentorPool Native V9 release profile

## What this release is

Native V9 keeps MentorPool's learning, advisory, cohort, media, support,
analytics and institution-integration workflows inside one application and one
Postgres-backed system of record. It does **not** pretend that a ZIP replaces
compute, DNS, TLS, email delivery, backups or a licensed payment network.

The supported in-house-first topology is selected with:

```dotenv
NEXT_PUBLIC_APP_ENV=production
DEPLOYMENT_PROFILE=native
DB_DRIVER=supabase
```

The word `supabase` identifies the existing Postgres/Auth/Storage protocol
seam. The service may be operator-managed or self-hosted. Business code does
not import a provider SDK outside the portability boundary.

## Required production boundary

| Capability | Native default | Commercial vendor required? |
|---|---|---|
| Learning pools, classes, cohorts, advisory, support and progress | MentorPool + Postgres | No |
| Authentication | Supabase-compatible Auth + operator SMTP | No specific SaaS; delivery infrastructure is still required |
| Private object storage | Supabase-compatible private storage | No specific SaaS |
| Live chat, pulse, attendance and questions | MentorPool + Postgres | No |
| Video meetings | Self-hosted Jitsi | No specific SaaS |
| Product analytics | First-party aggregate event ledger | No |
| Notifications | In-app inbox; optional email/SMS delivery | No specific SaaS for the core path |
| Payments, refunds and marketplace settlement | Razorpay | **Yes, when paid features are enabled** |
| College/LMS exchange | Signed webhook and private CSV connector | No; external institution chooses whether to connect |

Razorpay is the only required commercial transaction provider for the intended
paid native profile. It remains an external licensed boundary: MentorPool does
not hold learner funds or store bank-account/PAN data.

## Public relationship language

The public defaults are:

- **Learning Partner** for the person who teaches or guides.
- **Industry Advisor** for private career-readiness consulting.
- **Learner** for the person receiving learning or guidance.

Internal role keys and routes remain `mentor` so existing migrations, audit
history, integrations and URLs do not break. Public wording is configured by:

```dotenv
NEXT_PUBLIC_PARTNER_LABEL=Learning Partner
NEXT_PUBLIC_PARTNER_LABEL_PLURAL=Learning Partners
NEXT_PUBLIC_ADVISOR_LABEL=Industry Advisor
NEXT_PUBLIC_ADVISOR_LABEL_PLURAL=Industry Advisors
```

## Feature-flagged Native V9 capabilities

| Flag | Default | Capability |
|---|---:|---|
| `enableCareerAdvisory` | On | Career, onboarding, portfolio and mock-interview advisory with mandatory confidentiality boundary |
| `enablePlaybackResume` | On | Local and server recording progress with timestamp-based conflict resolution |
| `enableMultilingualSubtitles` | On | Up to eight WebVTT tracks with viewer language switching |
| `enableLiveReconnect` | On | Connectivity state, fresh provider ticket and resumable live-room entry |
| `enableNativeAnalytics` | On | First-party aggregate product analytics with PII refusal and retention control |
| `enableAchievements` | On | Private, fact-derived learner achievements |
| `enableSmartNextSteps` | On | Explainable rule-based next steps; not presented as generative AI |
| `enableOfflineLearning` | Off | Encrypted, explicitly saved learning resources for low-connectivity use |
| `enableLmsConnectors` | Off | Institution signed webhooks/private CSV with durable retry outbox |
| `enableCohortSpaces` | On | Private discussions, resources and versioned notes |
| `enableCohortCodePads` | On | Plain-text collaborative code pads; content is never executed |
| `enableCohortLeaderboard` | Off | Private opt-in cohort ranking based only on attendance and certificates |
| `enableLearningNetworkBanner` | On | Responsive landing-page hero and product explanation |

The master feature switch remains the emergency stop. Learner, Learning
Partner and anonymous audiences may follow the master or be pinned on/off, and
explicit user overrides remain auditable. A master OFF cannot be bypassed.

## Advisory confidentiality boundary

Advisory is designed for transferable insight, not employer or client secrets.
The learner must acknowledge the boundary, attachments are not accepted, and
both application and database guards refuse high-signal content such as:

- private keys and credential assignments;
- cloud/source-control tokens and database connection strings;
- URL query secrets;
- explicitly confidential, proprietary or non-public project scope.

The software cannot perfectly classify confidentiality. The UI therefore keeps
the human rule visible: ask about skills, public information and work the
learner owns; never request internal documents, production access, client data
or unreleased plans.

## Media continuity

### Recorded learning

- Progress is scoped to learner + recording.
- The browser saves immediately to local storage and periodically to Postgres.
- The freshest timestamp wins after reconnect or device change.
- Position zero is treated as a real intentional rewind, not as “missing”.
- Signed playback URLs are refreshed after reconnect.
- Subtitle tracks use WebVTT and can be switched during playback.
- Publishing is reservation-bound to the class/uploader and large video files
  use direct resumable private-storage upload.

### Live learning

- The MentorPool tab remains the attendance/chat/pulse source of truth.
- External video opens separately and obtains a fresh ticket after reconnect.
- Link-security copy is provider-specific; reusable links are never described
  as identity-bound or expiring when the provider does not enforce that.
- Heartbeat, chat and pulse require an open room.

## Offline mode boundaries

Offline mode is opt-in and deliberately limited:

- the service worker caches only identity-free public static assets and an offline fallback;
- `/api`, payment, support, admin, advisory, cohort, institution, progress,
  recording and live-room routes are network-only;
- a learner explicitly saves an eligible resource;
- resource bytes are encrypted in IndexedDB with a non-extractable AES-GCM key;
- saved content is bound to an opaque signed-in owner marker and is cleared on
  account change/sign-out;
- server revocation cannot erase a disconnected browser immediately, so the UI
  states that limitation rather than promising remote wipe.

## Institution/LMS integration

The built-in connector is an asynchronous interoperability boundary, not a
claim of universal or certified LTI 1.3 compatibility. See
[`INSTITUTION_CONNECTORS.md`](./INSTITUTION_CONNECTORS.md).

An external LMS outage never blocks class delivery or checkout. MentorPool
writes a durable outbox event and retries independently.

## Production configuration

Start from `.env.production.native.example`, then:

1. Provision separate QA and production Postgres/Auth/Storage projects.
2. Apply all migrations to QA first; execute RLS/trigger tests with real users.
3. Create and verify private storage buckets.
4. Configure auth SMTP and allowlist `<app>/auth/callback`.
5. Deploy self-hosted Jitsi and set `LIVE_PROVIDER=jitsi` plus `JITSI_HOST`.
6. Set `CRON_SECRET` and schedule the campaign/analytics/integration workers.
7. Configure Razorpay test credentials, hosted checkout, webhooks, refunds and
   Route onboarding; only then use live credentials.
8. Store connector secrets as `LMS_INTEGRATION_SECRET_<REF>` environment
   values, never in database rows.
9. Run all CI gates and `npm run preflight -- --env production`.
10. Activate high-risk runtime flags gradually from `/admin/flags`.

No production-only code fork is required. Infrastructure, secrets, callback
allowlists, buckets, schedules and vendor onboarding are configuration and
operations—not code that should be embedded in the ZIP.

## What still prevents a production certification

A source package can reach an implementation-quality rating, but production
certification still requires evidence outside the source tree:

- the complete migration chain executed against QA Postgres;
- real RLS/trigger and concurrent-money tests;
- clean dependency-backed typecheck, lint, unit suite and production build;
- simultaneous mobile/desktop learner and Learning Partner browser journeys;
- Jitsi disconnect/reconnect tests on real networks;
- Razorpay test checkout, refund, webhook and payout onboarding;
- backup and restore drill;
- browser axe, keyboard and screen-reader testing;
- verified tax configuration from a qualified professional.
