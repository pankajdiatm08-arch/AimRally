# Vendor Portability, Multi-Role Identity & Timezones

Three things: (1) the whole stack rated for lock-in, not just the database; (2) a correction to the identity model based on your point about separate registration per role; (3) timezone architecture. Then the Sprint 1 proposal.

---

# Part 1 — Full-stack vendor map

Every vendor rated for **lock-in risk** and given an **escape route**. The principle: free now, portable always, upgrade only when revenue justifies it.

| Layer | Choice (free) | Lock-in | Escape route | Migration cost |
|---|---|---|---|---|
| **Domain** | Your own domain (~₹900/yr) | **None** | Any registrar | Trivial |
| **DNS + CDN + SSL** | Cloudflare free | **None** | Any DNS provider | Trivial |
| **Hosting/compute** | Render free → Starter ₹600 | **Low** *(if Dockerised)* | Fly.io, Railway, Hetzner VPS | Low |
| **Framework** | Next.js 15 | **Medium** | Stay portable by avoiding Vercel-only features | Low if disciplined |
| **Database** | Supabase (Postgres) | **Low** | Neon, RDS, self-hosted | Low — `pg_dump` |
| **Auth** | Supabase Auth | **Medium** | Auth.js, Clerk, Lucia | Medium — behind interface |
| **File storage** | Supabase Storage | **Low** | Cloudflare R2, Backblaze B2 | Low — behind interface |
| **Email** | Resend (3k/mo) | **Low** | Brevo, SES, Postmark | Low — behind interface |
| **WhatsApp** | Meta Cloud API | **Medium** | Gupshup, Interakt, AiSensy | Medium — template re-approval |
| **SMS/OTP** | MSG91 | **Low** | Twilio, Kaleyra | Low |
| **Payments** | Razorpay Route | **🔴 High** | Cashfree, PayU | **High** — see below |
| **Video** | Mentor's own link | **None** | — | None |
| **Errors** | Sentry (5k/mo) | **Low** | GlitchTip (self-hosted) | Low |
| **Analytics** | PostHog (1M events) | **Low** | Umami, self-hosted PostHog | Low |
| **CI/CD** | GitHub Actions | **Low** | GitLab CI, Woodpecker | Low |
| **Cron / queue** | `pg_cron` + jobs table | **None** | Any scheduler | None |

## The two decisions that matter most here

### 1. Buy your own domain now, and put Cloudflare in front of everything

This is the cheapest and most important portability decision you'll make, and it costs about ₹900 a year.

```
yourdomain.in
      │
   Cloudflare (DNS + CDN + SSL + DDoS — free)
      │
      ├── app     → Render (swap to Fly/Hetzner by changing one DNS record)
      ├── api     → same origin
      └── assets  → Cloudflare R2 later, if storage grows
```

**Why it matters:** with Cloudflare in front, **switching hosting providers is a DNS change, not a migration.** Your users' bookmarks, your WhatsApp templates, your Razorpay webhook URLs, your SEO — all point at *your* domain, never at `something.onrender.com`. Never let a vendor subdomain become the real address of your product; that's how hosting lock-in actually happens.

Cloudflare's free tier also gives you SSL, DDoS protection, caching and analytics at zero cost.

### 2. Payments is your highest lock-in — abstract it now

Razorpay Route's split-settlement semantics don't map cleanly onto Cashfree or PayU. Since your architecture *requires* split settlement for regulatory reasons (ADR-004), swapping providers later would touch every money path.

So add a fourth abstraction seam alongside data, auth, and storage:

```
src/lib/payments/
  provider.ts        ← interface: createOrder, verifyWebhook, transferToProvider,
                       refund, getPayoutAccountStatus
  razorpay.ts        ← current implementation
```

Business logic calls the interface. Razorpay-specific field names never leak into your services. You probably won't switch — but the abstraction also makes payments *testable* without a live gateway, which matters more day to day.

## The four "stay portable" rules for Next.js

Next.js is portable **unless** you use Vercel-only features. Avoid:
- ❌ Vercel KV, Vercel Blob, Vercel Postgres → use your Postgres and storage seam
- ❌ Vercel-specific ISR/edge config → use standard caching
- ❌ `@vercel/*` packages in application code
- ✅ Ship a `Dockerfile` from day one — it's what makes hosting genuinely swappable

## Running cost, whole stack

| Phase | Cost |
|---|---|
| Free onboarding (M1) | **Domain ~₹75/mo, everything else ₹0** |
| First paid sessions (M2) | ~₹600/mo (Render Starter) + ~2% per transaction |
| ~1,000 active users | ~₹2,700/mo |

---

# Part 2 — Multi-role identity (a correction to the earlier design)

## What I'm reading from your point

> *"student will have different login and registration and interest, mentor different and admin different, none of them should be independent and exclusive"*

My reading: **each role gets its own registration journey and its own profile data — but the roles are not walled-off silos.** One human can be a learner *and* a mentor (a BPSC qualifier mentoring juniors while preparing for mains is a learner too). What must be separate is the *onboarding path*, the *data collected*, and the *UI they see*.

**If you meant the opposite — that a mentor account and a learner account must be entirely separate logins — tell me and I'll change it.** It's a one-line change now and a painful migration later.

## What was wrong in my earlier design

I specced `profiles.role` as a **single enum** (`consumer | provider | admin`), with verification *promoting* a consumer into a provider. That's wrong for what you've described, because promotion **overwrites** the learner identity — a mentor would lose their learner interests and history.

## The corrected model

```sql
-- One identity per human
profiles (
  id uuid pk → auth.users,
  full_name, email, phone, phone_verified,
  preferred_language, timezone,      -- see Part 3
  created_at
)

-- Roles are memberships, not a column. A person may hold several.
role_memberships (
  user_id uuid → profiles,
  role text check (role in ('learner','mentor','admin')),
  status text check (status in ('active','pending','suspended')),
  onboarded_at timestamptz,
  primary key (user_id, role)
)

-- Role-specific profile data lives in its own table
learner_profiles (user_id pk, background, education_stage, goals)
learner_interests (user_id, vertical_key, sub_vertical)

mentor_profiles  (user_id pk, verified_title, domain, bio, demo_path,
                  service_status, payout_account_ref, kyc_status)

admin_profiles   (user_id pk, granted_by, granted_at, scopes)
```

## Three distinct registration journeys

| | **Learner** | **Mentor** | **Admin** |
|---|---|---|---|
| Entry | `/join/learner` | `/join/mentor` | Invite only — never self-serve |
| Auth | Email magic link | Email + **mandatory phone OTP** | Email + phone + admin invite token |
| Collects | Interests, exam/vertical, stage, language | Credential, claimed title, service status, documents, demo | Nothing — granted by an existing admin |
| Gate to activate | Instant | Admin verification | Existing admin grants |
| Lands on | Discovery feed | Mentor dashboard (verification pending) | Operations console |

**Rules that fall out of this:**

1. **Admin is never self-registerable.** No public route creates an admin. Granted only by an existing admin, and every grant writes an audit row. This is a security boundary, not a convenience.
2. **A learner can add the mentor role later** — "Become a mentor" from their account starts the mentor journey without a second login, and their learner data survives intact.
3. **Role switching in the UI** — if someone holds two roles, a switcher in the header changes context (like GitHub's org switcher). Their session carries *both*; the UI shows one at a time.
4. **RLS checks membership, not a column:** `exists (select 1 from role_memberships where user_id = auth.uid() and role = 'admin' and status = 'active')`.
5. **Session JWT carries the active role**, so route guards stay a single check.

## Backlog impact

- **S2.1** — becomes identity + membership bootstrap, not a role column
- **S2.2** — guards read memberships; add role-switch UI
- **NEW S2.5** — three separate registration journeys (`3pts`)
- **NEW S2.6** — admin invite-and-grant flow, no self-registration (`3pts`)
- **S3.2** — verification *adds* the mentor role rather than replacing the learner role

---

# Part 3 — Timezones

You're right that mentor and learner can be in different zones — and it's not only NRI learners. A Bihar aspirant in Kota, a mentor in Bangalore, and a PhD contact abroad are all plausible on day one.

## The rules

1. **Store all instants as `timestamptz` in UTC.** Never store a local wall-clock time.
2. **Store IANA timezone names** (`Asia/Kolkata`), never fixed offsets (`+05:30`). Offsets break under DST; India has none, but your non-Indian users do.
3. **Every profile has a `timezone`**, detected from the browser at signup (`Intl.DateTimeFormat().resolvedOptions().timeZone`), editable in settings.
4. **Every session stores the mentor's declared timezone** as the canonical display zone.
5. **Render in the viewer's timezone with the session's original alongside** — this is the AC:

   > **Sat 9 Aug · 7:00 PM IST** *(your time: 1:30 PM GMT+1)*

   Showing both prevents the classic "I converted it myself and got it wrong" no-show.
6. **All scheduled jobs run on UTC.** A "24 hours before" reminder is computed from the UTC instant, never from a local clock.
7. **Duration in minutes, not an end-time** — avoids a whole category of DST arithmetic bugs.
8. **Show the timezone on every time in the UI.** Never a bare "7:00 PM".

## Where this touches the backlog

- **S2.1** — capture timezone at registration
- **S4.2** — session stores mentor timezone; learner UI dual-renders
- **S9.2** — reminder jobs computed in UTC
- **S8.1** — the "join 30 minutes before" gate is UTC-based
- **Testing** — a Playwright scenario running with a non-IST browser timezone, verifying dual display. Worth having from the start; timezone bugs surface in production otherwise.

---

# Part 4 — Yes, let's start stories

Here's the proposed **Sprint 1**, sized for a solo developer's weekends. It's the foundation everything else needs, and it now includes the multi-role correction.

## Sprint 1 — Foundation & Identity (~5 weekends, 24 points)

| Story | What ships | Pts |
|---|---|---|
| **S1.1** Project skeleton + CI + Dockerfile | Next.js 15, TypeScript strict, Tailwind, shadcn/ui, Supabase connected, GitHub Actions green, Docker image builds | 5 |
| **S1.2** Feature flags + verticals | `feature_flags` and `verticals` tables, cached read, admin toggle, fail-closed | 5 |
| **S1.3** Audit log | Append-only `audit_log` + `audit()` helper | 3 |
| **S2.1** Identity + role memberships | `profiles`, `role_memberships`, timezone capture, magic-link auth | 5 |
| **S2.2** Role guards + role switcher | RLS on membership, `requireRole()`, header context switcher | 3 |
| **S2.5** Three registration journeys | `/join/learner`, `/join/mentor`, distinct forms and landings | 3 |

**Parallel, no code required — start these in week 1:**
- Register the domain and point it at Cloudflare
- Apply for WhatsApp Business API verification
- Begin DLT/SMS template registration
- Book the CA conversation (GST, TDS, retention periods)

## Definition of Done for Sprint 1

Someone can register as a learner *or* a mentor through separate journeys, hold both roles on one identity, see role-appropriate navigation, and an admin can toggle a vertical on or off without a deploy — all served from your own domain through Cloudflare, with CI green and a Docker image that runs anywhere.

---

## Before I write Sprint 1 in detail — confirm one thing

**Multi-role on one identity (my reading), or fully separate accounts per role?**

- **Multi-role** *(what I've specced)*: one login, add roles over time, learner history preserved when someone becomes a mentor. More flexible, matches how real marketplaces work.
- **Separate accounts**: a mentor account and a learner account are entirely different logins, even for the same person. Simpler mental model, harder to let a mentor also learn.

Say which, and I'll write the Sprint 1 stories in full detail — schema, API contracts, UI components, and the Gherkin that tests them.
