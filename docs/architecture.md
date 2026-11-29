# Architecture & Tech Stack — Decision Record

Written as ADRs (Architecture Decision Records) — the enterprise standard format. Each records the decision, why, what was rejected, and when to revisit. Constraints throughout: **free or near-free**, **solo developer with a day job**, **must not hold funds**, **runtime feature flags**, **India-first**, and a **credible path to scale** without a rewrite.

---

## ADR-001: Modular monolith, not microservices

**Decision:** One deployable Next.js application, internally split into bounded modules with enforced boundaries.

**Modules (bounded contexts):**

```
identity/       auth, profiles, roles, phone verification
verification/   mentor credential submission, review, fraud controls
catalog/        sessions, verticals, search, discovery
pooling/        demand campaigns, invites, floors, hop-on
payments/       orders, escrow state, milestone release, payouts, invoices
delivery/       scheduling, attendance, materials, recordings
trust/          reviews, ratings, safety reports, abandonment flags
notifications/  templates, channel routing, delivery log
platform/       feature flags, config, admin console
```

**Why:** microservices for a solo developer is self-harm — you'd spend your weekends on service discovery and distributed tracing instead of features. A modular monolith gives you the *option* to split later: each module owns its tables and exposes a service interface, so extracting one into a service is a contained job, not a rewrite.

**Rejected:** microservices (premature, operationally expensive), unstructured monolith (becomes unmaintainable by month six).

**Revisit when:** one module needs independent scaling or a separate release cadence — realistically past 10,000 active users.

**Enforcement rule:** modules communicate through service functions, never by reaching into another module's tables. A `payments` query must never `SELECT` from a `catalog` table directly.

---

## ADR-002: Next.js 15 + TypeScript + Tailwind + shadcn/ui

**Decision:** Next.js App Router, TypeScript strict mode, Tailwind CSS, shadcn/ui components.

**Why:**
- **Next.js** — server components reduce client bundle, API routes mean one deployable, huge hiring pool, free.
- **TypeScript strict** — non-negotiable at enterprise standard; catches the class of bug that bites hardest in payment code.
- **shadcn/ui** — built on Radix primitives, which are **accessible by default** (keyboard nav, ARIA, focus management). That closes most of the Feature 44 accessibility ACs for free rather than retrofitting them.

**Rejected:** plain React SPA (worse SEO — and organic search is your free acquisition channel), Vue/Svelte (smaller ecosystem for India hiring), MUI (heavier, harder to theme distinctively).

---

## ADR-003: PostgreSQL via Supabase

**Decision:** Supabase — managed Postgres with Auth, Storage, and Row Level Security.

**Why:**
- **RLS enforces role-based access at the database**, not just in application code. Your specs require consumer/provider/admin separation on money and verification data; RLS means a bug in a route handler can't leak the verification queue.
- Free tier covers the entire six-month free-onboarding phase.
- Auth (magic link + phone OTP), Storage (private buckets for verification documents), and `pg_cron` all included — four services you'd otherwise assemble.
- **No lock-in on the important part:** it's plain Postgres. Migration to Neon, RDS, or self-hosted is a `pg_dump` away.

**Rejected:** Firebase (document model fights relational money data; vendor lock-in), MongoDB (transactional integrity matters for escrow), raw RDS (more ops work than a solo developer should carry).

**Scale path:** free tier → Pro (~$25/mo) → self-hosted Postgres on Hetzner. Read replicas before sharding. You will not need sharding.

---

## ADR-004: Payments via Razorpay Route — you never touch the money

**Decision:** Razorpay as the licensed payment aggregator, using **Route (split settlement)** so funds flow gateway → mentor without entering your bank account.

**Why this is an architecture decision, not just a vendor choice:** RBI's 2025 Payment Aggregator Directions mean that collecting, **pooling**, and settling funds to multiple merchants makes you an aggregator requiring authorisation. Routing settlement through the licensed PA keeps you a marketplace instead. **This constraint shapes the payments module design** — your `payment_orders` table is the source of truth for *state*; Razorpay holds the *funds*.

**Consequences:**
- Mentor KYC happens inside Razorpay's flow. You store a reference, never a bank account or PAN.
- Milestone release = a Route transfer instruction, not a bank transfer you execute.
- **No wallet.** Refunds go to source. (Draft PPI direction removes the closed-loop exemption for marketplaces — see the legal research doc.)

**Rejected:** holding funds in a company account (regulatory exposure), Stripe (weaker UPI support in India), building wallet balances (PPI risk).

---

## ADR-005: Feature flags in Postgres, cached in memory

**Decision:** A `feature_flags` table, read through a service with a 30-second in-memory cache, with an admin UI to toggle at runtime.

**Why:** your spec requires flags to flip **without redeploy**, gating both verticals (gym, dietician dormant) and subsystems (auctions, co-ops, tiers). A paid service like LaunchDarkly is unjustifiable cost; an external service adds a network hop and a failure mode to every page render. Postgres + cache is free, fast, and has no third-party dependency.

**Design:**
```
feature_flags(key, enabled, description, updated_by, updated_at)
verticals(key, label, enabled, config_json)
```
- Server components read flags directly; client components receive them as props from the server.
- **Fail closed:** if the flag store is unreachable, disabled features stay disabled. Never fail open on a money or safety feature.
- Every toggle writes an audit row — who, when, what.

**Rejected:** LaunchDarkly (cost), env-var flags (needs redeploy — fails the core requirement), PostHog flags (external dependency in the render path).

---

## ADR-006: Do not build video in v1

**Decision:** For the free-onboarding phase, the session carries a **meeting link field** (mentor's Google Meet / Zoom / Jitsi). Attendance is mentor-marked. Upgrade to an embedded SDK only when recording and automatic attendance become necessary.

**Why:** building or embedding video is weeks of work and the largest source of live-session support pain. Your first sessions need a *link*, not infrastructure. This is the pragmatic enterprise answer — buy or defer what isn't your differentiator. Your differentiator is verified qualifiers and demand pooling, not WebRTC.

**Upgrade path when needed:** 100ms (India-based, low latency for Indian users, free tier) or Daily.co (free tier ~10k minutes/month). Both give recording and attendance webhooks, which then close the automatic-attendance and recording-access ACs.

**Rejected:** self-hosting Jitsi in v1 (server cost plus ops burden), building WebRTC (absurd for a solo developer).

---

## ADR-007: Background jobs via pg_cron + a jobs table

**Decision:** Scheduled and deferred work runs from Postgres (`pg_cron`) against a `jobs` table with idempotent handlers.

**Jobs required by the specs:** session reminders (24h, 1h), milestone auto-confirm after the 72-hour window, pool deadline evaluation, invite-link expiry, waitlist offer expiry, verification document retention deletion.

**Why:** no new infrastructure, no additional cost, and transactional with your data. Every handler must be idempotent and safe to re-run — the same discipline your payment webhook already uses.

**Rejected:** Inngest/Trigger.dev (free tiers are fine but add a dependency you don't need yet), a separate worker process (more to deploy and monitor).

**Revisit when:** job volume exceeds a few thousand a day, or you need retries with complex backoff.

---

## ADR-008: Search with Postgres full-text + trigram

**Decision:** Postgres `tsvector` full-text search combined with `pg_trgm` for fuzzy matching.

**Why:** your fuzzy search spans titles, tags, milestone text, and mentor bios. At your data volume (hundreds to low thousands of sessions), Postgres does this well with a GIN index. Elasticsearch or Algolia would be more infrastructure and cost for no user-visible gain.

**Revisit when:** search latency exceeds ~200ms at p95, or you need typo tolerance and synonyms beyond trigram similarity.

---

## ADR-009: Notifications — WhatsApp primary, email fallback

**Decision:** WhatsApp Business Cloud API (Meta) as the primary channel, Resend for email fallback, with a `notification_log` table for idempotency.

**Why:** in India WhatsApp is where messages actually get read; email reminder open rates for this demographic are poor. Meta's Cloud API has a usable free tier for service conversations. Resend's free tier (3k/month) covers transactional email through the free phase.

**Design:** every notification writes a log row keyed by `(user_id, event_type, entity_id)` — this enforces the "exactly one notification per event, no cross-channel duplicates" AC and makes retries safe.

**Rejected:** SMS as primary (expensive, DLT registration overhead in India), email-only (poor engagement here).

---

## ADR-010: Testing — Cucumber + Playwright, and this is a genuine advantage

**Decision:** `cucumber-js` executing the 224 Gherkin scenarios, with Playwright driving the browser, plus Vitest for unit tests on pure logic.

**Why this matters more than usual:** you have **224 Gherkin scenarios already written** and **twelve years of QA automation experience with Playwright**. Most startups write specs that rot because nobody executes them. Yours can be the actual test suite. That's a real structural advantage over a typical solo founder — your specs and your regression suite are the same artifact.

**Layering:**
- **Vitest** — pure functions: pro-rate maths, floor logic, fuzzy scoring, escrow state transitions. Fast, run on every save.
- **Cucumber + Playwright** — the `@p1 @smoke` scenarios as executable E2E against a seeded test database.
- **Contract tests** — API route request/response shapes.

**CI:** GitHub Actions (free tier), running unit + smoke on every push, full suite nightly.

---

## ADR-011: Hosting on Render, not Vercel Hobby

**Decision:** Render Starter (~₹600/month) for the application; Supabase free tier for data.

**Why:** **Vercel's Hobby tier is not licensed for commercial use** — a detail that catches many Indian founders. Render Starter is cheap, has no edge-runtime constraints, supports Docker, and includes cron.

**During the free-onboarding phase:** Render's free tier (sleeps when idle) is acceptable — a cold start is tolerable when nobody is paying. Move to Starter before you take money.

**Scale path:** Render Starter → Render Standard → Hetzner VPS with Docker (~₹1,000/month, far more capacity per rupee) if you ever need it.

**Rejected:** Vercel Hobby (licence), Vercel Pro ($20/user/month — revisit once revenue exists), AWS (operational overhead unjustifiable at this stage).

---

## ADR-012: Observability from day one

**Decision:** Sentry (free tier, 5k errors/month) for errors, PostHog (free tier, 1M events/month) for product analytics, structured JSON logs.

**Why:** you're solo with a day job — you cannot watch the system. You need it to tell you when it breaks. **Analytics matter especially for the invite mechanic:** your entire strategy rests on invite-to-unlock working, and you can only learn that from funnel data (invites sent → accepted → session confirmed).

**Instrument these events specifically from launch:** `invite_sent`, `invite_accepted`, `pool_floor_reached`, `mentor_accepted`, `session_confirmed`, `session_attended`. That funnel is your moat's report card.

---

## Total running cost

| Phase | Stack | Monthly |
|---|---|---|
| Free onboarding (months 1–6) | Render free + Supabase free + Resend free + WhatsApp free tier + Sentry/PostHog free | **₹0** |
| First paid sessions | Render Starter + Supabase free | **~₹600** |
| Growing (~1,000 users) | Render Starter + Supabase Pro | **~₹2,700** |
| Payment costs | Razorpay ~2% per transaction | variable |

The entire architecture is designed so the free-onboarding phase costs **nothing but your weekends**.

---

## Non-negotiable engineering standards

These are the "enterprise standard" guardrails — worth stating because skipping them is what turns a six-month codebase into a rewrite.

1. **TypeScript strict mode.** No `any` in payments, verification, or auth code.
2. **All money in integer paise**, never floating point. `₹99.00` is `9900`.
3. **Every money mutation is idempotent** and keyed by an external event ID.
4. **Database migrations are versioned and forward-only.** No manual schema edits in the dashboard.
5. **RLS enabled on every table.** Default deny, then grant.
6. **No secrets in code.** Environment variables only, never committed.
7. **Every admin action writes an immutable audit row** — actor, action, entity, timestamp, reason.
8. **Fail closed on flags**, safety, and payments. Fail open only on cosmetics.
9. **API routes validate input with Zod** at the boundary before touching a service.
10. **Structured logging with a correlation ID** per request, so a single user's journey is traceable.
