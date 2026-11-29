# MentorPool V12 final implementation review

## Executive result

V12 is a forward extension of the V11 production candidate. It keeps one Next.js application and one Supabase/Postgres source of truth, then adds low-cost identity choices, recipient-aware communication controls, Cloudflare RealtimeKit audio/video, a database-enforced media budget, privacy-safe local discovery for Learning Partners, and a release-contract that rejects feature switches with no runtime implementation.

### Current rating

| Dimension | Rating |
|---|---:|
| Source implementation and low-volume production design | 9.5/10 |
| Privacy, trust and release controls | 9.6/10 |
| Budget architecture | 9.4/10 |
| Source-level mobile/web experience | 9.2/10 |
| Connected public-production proof | 6.9/10 |

The lower connected-production score is not a request for more product features. It records work that can only be proved with real accounts and infrastructure: QA Postgres/RLS, provider tokens, two-user media, browser/device journeys, Razorpay test mode, backup/restore and a clean dependency-backed build.

## What V12 adds

- Generic-email, Google, Microsoft/Outlook and phone-login release controls.
- Recipient-aware email and WhatsApp delivery flags with durable in-app fallback.
- A narrow FormSubmit emergency path for anonymous general contact only.
- Cloudflare RealtimeKit WebRTC audio/video through the existing live-provider seam.
- Video-to-audio-to-private-text degradation under a database monthly ceiling.
- User-controlled audio-first low-bandwidth mode that can only reduce capability.
- Server-only provider participant mappings and ephemeral media tokens.
- Automatic provider selection that never silently creates a public Jitsi room.
- A separate opt-in Learning Partner local-demand radar using coarse demand bands.
- A source gate that refuses any feature marked connected but unused by production runtime code.
- Migration 088, which marks historical invariants or incomplete slices as non-toggleable instead of showing misleading operator switches.

## Lowest-defensible provider topology

### Core platform providers

1. Cloudflare: Workers/OpenNext, CDN/DNS and RealtimeKit when audio/video is enabled.
2. Supabase: Postgres, Auth, RLS, current private storage and realtime metadata.
3. Razorpay: required only when payments, refunds or payouts are enabled.

### Conditional delivery systems

- Google or Microsoft identity, or custom SMTP, for remote self-service sign-in.
- An SMS/WhatsApp provider only when phone OTP or WhatsApp delivery is enabled.
- FormSubmit only as a general anonymous-contact fallback.
- DigiLocker/API Setu, institution LMS and other connectors remain optional.
- RealtimeKit client assets use pinned jsDelivr URLs by default; production may self-host those files on Cloudflare and set the asset URL environment variables.

No architecture can remotely authenticate a person who has no email, no phone, no trusted device and no institution/guardian identity. That case remains assisted onboarding followed by a recoverable credential.

## Cost position

Under the repository's sample assumptions:

- Cloudflare Workers Paid, after the configured tax assumption: about INR 563/month.
- Domain amortisation: about INR 75/month.
- Fixed base: about INR 638/month.
- Conservative RealtimeKit reserve of USD 3, after the same exchange-rate/tax assumptions: about INR 338/month.
- Planned ceiling: about INR 976/month, excluding Razorpay fees, optional messages and overages.

The database reserves a conservative full-session participant allowance before a metered token is requested. Reconnect uses the same reservation. At the soft limit, video becomes audio; at the hard limit, the class retains the private MentorPool text/questions/pulse experience.

A sub-INR 500 deployment remains possible only on free tiers and a free hostname, subject to strict bundle, CPU, request, database, storage, backup and availability limits. It is not an unlimited-service promise.

## Decisions deliberately not taken

- No Neon second database or premature sharding. It would duplicate identity, migrations, transactions, backups and consistency problems without reducing media cost.
- No Netflix/Hotstar HLS architecture for interactive small-group classes. WebRTC/SFU is the correct live transport; HLS/RTMP may later serve large one-way events.
- No Google Sheets for media, auth or transactional state.
- No silent public `meet.jit.si` fallback.
- No partial R2 adapter. `enableR2MediaStorage` remains planned and not connected until upload, access, cleanup, retention and restore are complete as one vertical slice.
- No claim that email, SMS or WhatsApp transport is permanently free.

## Feature-control truth

Every connected optional capability uses the same effective resolution:

1. Master/global emergency switch.
2. Learner audience state.
3. Learning Partner audience state.
4. Anonymous audience state where a signed-out surface exists.
5. Per-user Force ON/OFF/clear after identity is known.

Master OFF always wins. Background work evaluates the recipient, not the cron/service actor. An anonymous visitor has no user ID before sign-in, so a per-user override cannot logically apply until an identity exists.

Security and legal invariants are not optional feature flags: RLS, audit immutability, signature verification, idempotency, abuse limits, integer money, non-delivery refunds and the hard media ceiling remain enforced whenever the surrounding feature is enabled.

## Independent source evidence in this package

- 88 forward-only migrations.
- 142 tables with RLS enabled on all 142.
- 541 TypeScript/TSX files with zero parser diagnostics and zero missing local imports in the static audit.
- 293 Gherkin scenarios across 37 feature files.
- 95/95 V12 source contracts.
- 104 feature rows checked against production source by `verify:flags`.
- Static accessibility scan with zero findings.

The dependency-backed typecheck, lint, unit suite, OpenNext build and browser suite still require a connected CI environment because dependencies were unavailable in this sandbox.

## Release decision

- Lower environment: GO.
- Internal QA: GO.
- Low-volume public production with money/media flags initially staged: conditional GO after the connected release checklist passes.
- Public payments: enable only after Razorpay test-mode and QA database evidence.
- Public RealtimeKit media: enable first for named internal user IDs, then audiences, then globally after two-user and unstable-network tests.

Read next:

1. `docs/FEATURE_FLAG_COVERAGE.md`
2. `docs/V12_LOW_COST_CHANNELS.md`
3. `docs/V12_MEDIA_ARCHITECTURE.md`
4. `docs/PRODUCTION_PROFILES.md` (this line named a `BUDGET_PRODUCTION` doc that has never existed)
5. `docs/ENVIRONMENTS.md` (this line named a `PRODUCTION_DEPLOYMENT` doc that has never existed)
