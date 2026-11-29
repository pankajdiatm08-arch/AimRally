# MentorPool — Build Handover (SUPERSEDED)

> ## ⚠️ This document is out of date. Use `docs/STATUS.md`.
>
> Written 31 July 2026, when the build was at 12 migrations and 30 routes.
> It is now at **178 migrations and 248 API routes** (measured 7 Sep 2026),
> with payments, escrow, refunds, payouts, invoices, scheduling, waitlist,
> safety, DPDP, cohorts, assessments, credentials and the whole session
> lifecycle added since.
>
> **The line above used to say "now at 19 migrations and 51 routes"** — a
> staleness warning that was itself nine months and 159 migrations out of
> date, which is the worst kind: it tells the reader the document is old
> while giving them a second wrong number to anchor on.
>
> Every figure below understates what exists, and section 10 ("What is NOT
> built") lists several things that now do. **`docs/STATUS.md` is the
> canonical measured status** and is the document to hand to anyone writing
> a specification.
>
> Kept only for the narrative in sections 1–3, which still reads true.

**As of 31 July 2026.** Written for two audiences: sections 1–3 are for the
business team, 4–9 for engineering, 10–12 for both.

> **Addendum — Sprint 3, S12.1 + S12.2 shipped.** Public mentor profile and
> mentor profile links are built (migration 012, 19 tables, 28 functions).
> The security ruleset is unit-tested at 27 cases and verified live through
> the API: the spec's 8-row allowlist table returns the exact expected codes,
> `LINK_LIMIT_REACHED` fires on a fifth link, an unverified subject gets
> `403 VERIFICATION_REQUIRED` and `404` on the profile, approving publishes a
> link, and editing an approved link hides it again pending re-review. Unit
> tests are now **46 across 5 files**. `tests/REGRESSION.md` now exists with
> 28 registered rules.
>
> **Sections 5, 8, 9 and 10 below are now stale** — they predate migration 012.
> For current measured figures use **`docs/STATUS.md`**, which supersedes them.

Every number in this document was measured against the working tree, not
estimated. Where something is unfinished it says so plainly — a handover that
overstates readiness costs more than one that undersells it.

---

## 1. What the product does, in one paragraph

Learners pool small payments so a **verified recent qualifier** can run a group
session. The differentiator is the inversion: learners can form a group **by
invitation first** and *then* recruit a mentor. That solves the cold-start
problem — no mentor will speculatively create a session for a niche topic
because the audience is invisible to them, but a mentor **will** accept a group
of seven learners already committed at a visible pooled value. Demand
aggregates before supply is asked to commit.

India-first (BPSC / BHU / CUET). Solo developer, weekends. Free to operate
until revenue exists.

---

## 2. What works today — by role

You can run all of this locally with **no Supabase account, no WhatsApp
approval and no payment gateway**: `npm install && npm run dev`. The app boots
on an offline driver seeded with three demo identities.

### Learner

| Can do | Where |
|---|---|
| Register, pick interests, set language and timezone | `/join/learner` |
| See only live tracks — dormant ones are absent, not greyed out | `/discover` |
| Create a demand campaign for an unserved topic | `POST /api/campaigns` |
| Generate an invite link and invite peers | `POST /api/campaigns/:id/invites` |
| Open an invite, see count + pooled value, join or decline | `/invite/:token` |
| See invites, pool milestones and mentor decisions in a bell | header, all pages |
| Choose WhatsApp or email; opt out of marketing and feed | `/settings/notifications` |
| Apply to become a mentor without losing learner status | `/join/mentor` |

### Mentor

| Can do | Where |
|---|---|
| Submit verification: claimed title, exam, stage, service status | `/mentor/verify` |
| Upload a result document and government ID to a private store | same page |
| See verification state and exactly what is blocked | `/mentor` |
| Accept a viable demand campaign — **only once verified** | `POST /api/campaigns/:id/accept` |
| Switch between learner and mentor views without signing out | header switcher |

### Admin (internal staff only)

| Can do | Where |
|---|---|
| Review the verification queue with signed document links | `/admin/verifications` |
| Approve — which **adds** the mentor role, never replaces the learner one | same page |
| Reject with a note the applicant sees | same page |
| Approve a serving-government case only after an explicit acknowledgement | same page |
| Toggle features and verticals at runtime, no deployment | `/admin/flags` |
| Read the append-only audit log | `GET /api/admin/audit` |

### The invite mechanic, end to end

This sequence was executed against the running app, not just unit-tested:

1. Learner creates a campaign at ₹1,000/learner, viability ₹2,000 → `gathering_learners`
2. Learner invites a peer → peer receives **`invite_received`**
3. Peer accepts → pool = 2 learners / ₹2,000 → inviter receives **`invite_accepted`**
4. Viability reached → status flips to `open_to_mentors`, **both** members receive **`pool_reached_floor`**
5. Verified mentor accepts with a milestone outline → **both** members receive **`mentor_accepted_campaign`**, stating the locked price
6. A separate under-target campaign near its deadline → members receive **`campaign_expiring`**
7. The sweep run a second time sent **nothing further** — one notice per member, guaranteed by a database constraint

---

## 3. Three commercial decisions already enforced in code

These are business rules the software will not let anyone violate, including a
future developer in a hurry.

**Money never lands in our account.** No payment code exists yet, so nothing to
undo — but the schema is built for it: amounts are integer paise everywhere
(`₹99.00` is `9900`), and a unit test fails the build if a rupee float can reach
a money field. A licensed aggregator will hold and split funds. This is a
regulatory requirement, not a preference.

**A mentor can only claim what was evidenced.** `verified_title` is written once
at approval and is then immutable at the database level, with the public
`display_title` pinned to match it. A mentor approved as "Qualifier" can never
display "Topper". This is direct protection against the inflated-claim exposure
that has drawn consumer-regulator fines against exam-prep institutes. Verified
live: re-approving an already-verified mentor with a different claimed title
left the original title untouched.

**Serving government employees cannot be quietly approved.** Service conduct
rules generally restrict paid outside work without prior sanction. Approving
such a submission is refused — HTTP 422 `ACKNOWLEDGEMENT_REQUIRED` — until a
named admin ticks an acknowledgement, and the acknowledging admin's identity is
recorded on the submission. Verified live.

---

## 4. Architecture

Next.js 15 (App Router, React 18, TypeScript strict), Tailwind, Postgres via
Supabase, deployed on Render. Server components by default; client components
only where there is interactivity.

### The four portability seams

The Supabase SDK may be imported **only** inside four directories. ESLint fails
the build otherwise. Migrating to Neon, RDS or self-hosted Postgres means
rewriting these files and nothing else.

| Seam | Only place the vendor appears | Status |
|---|---|---|
| Data | `src/lib/db/client.ts` | built |
| Auth | `src/lib/auth/*` | built |
| Storage | `src/lib/storage/*` | built |
| Payments | `src/lib/payments/*` | **not built** |

### Data access: `store()`

Nothing above `src/lib/db` sees a query builder, a vendor type, or a
`snake_case` column name.

```
route handler / page / service
        │  store()  ·  serviceStore()
        ▼
src/lib/db/index.ts          facade: .identity .config .audit
        │                            .notifications .campaigns .verification
        ▼
src/lib/db/repositories/*    map snake_case rows → camelCase domain types
        │
        ▼
src/lib/db/client.ts         ── DB_DRIVER=supabase ──▶ Supabase + RLS
                             └─ DB_DRIVER=mock ─────▶ src/lib/db/mock/
```

- `store()` is request-scoped — every read and write is subject to RLS.
- `serviceStore()` bypasses RLS. Used in exactly two places, both justified:
  the notification service (a mentor's action notifies a learner — there is no
  session to scope to) and the scheduled sweep.
- `src/lib/db/types.ts` holds the domain types; `rows.ts` holds the DB row
  shapes. The cast between them happens once, at the seam. That is what keeps
  `any` out of auth, identity, verification and payment code.

### Why one implementation instead of two adapters

An earlier design had a `MockStore` and a `SupabaseStore` each implementing a
`DataStore` interface — every query written twice. We instead implement the
repositories **once** against the Supabase-shaped client, and swap the *client*
underneath. Same public API, half the surface to keep in sync, and no risk of
the two adapters silently drifting apart.

### Code size

| Area | Files | Lines |
|---|---|---|
| `src/app` (pages + API routes) | 42 | 2,398 |
| `src/lib/db` (facade, repositories, mock driver) | 17 | 2,460 |
| `src/lib/notifications` | 8 | 517 |
| `src/lib/campaigns` | 1 | 274 |
| `src/lib/storage` | 5 | 249 |
| `src/lib/verification` | 1 | 147 |
| `src/lib/api` (envelope + Zod validation) | 3 | 302 |
| `src/lib/auth` (guards) | 2 | 131 |
| `src/lib/config` (flags) | 1 | 75 |
| `src/components` | 4 | 336 |

---

## 5. Data model

**11 migrations, 18 tables, 23 functions, RLS enabled on all 18 with policies
on all 18.** Migrations are plain SQL, forward-only, numbered. Never edit schema
in the Supabase dashboard. `npm run verify:migrations` checks structure without
needing a database: 0 errors, 0 warnings.

| Migration | Tables | Functions | Policies | Triggers |
|---|---|---|---|---|
| 001 extensions | — | — | — | — |
| 002 identity | `profiles`, `role_memberships`, `learner_profiles`, `learner_interests`, `mentor_profiles`, `admin_profiles` | — | — | — |
| 003 platform config | `verticals`, `feature_flags`, `flag_audit`, `admin_email_domains` | — | — | — |
| 004 audit | `audit_log` | `prevent_audit_mutation` | — | 2 |
| 005 functions/triggers | — | `has_role`, `is_admin`, `active_roles`, `is_internal_email`, `enforce_admin_is_internal`, `handle_new_user`, `enforce_verified_title`, `touch_updated_at` | — | 8 |
| 006 RLS | — | — | 15 | — |
| 007 RPCs | — | `request_mentor_role`, `switch_active_role`, `admin_grant_role`, `admin_revoke_role`, `admin_set_flag`, `can_review_verification` | — | — |
| 008 notifications | `notification_log`, `notification_preferences` | — | 2 | 2 |
| 009 notification read state | — | `enforce_notification_read_only_fields` | 1 | 1 |
| 010 campaigns | `campaigns`, `campaign_members`, `campaign_invites` | `enforce_campaign_vertical_enabled`, `enforce_campaign_price_lock`, `is_campaign_party`, `accept_campaign_invite`, `mentor_accept_campaign` | 9 | 4 |
| 011 verification | `verification_submissions`, `verification_documents` | `owns_verification_submission`, `admin_review_verification` | 4 | 1 |

### Identity model — the one thing to read before touching auth

**One human = one profile. Roles are memberships, not a column.**

The same person is a learner *and* becomes a mentor the day results drop.
Approving a mentor **adds** a role; it never overwrites the learner identity or
history. `role_memberships` is `(user_id, role)` with status
`active | pending | suspended | revoked`.

The `active_role` cookie is a **performance hint, never an authority**. Every
guard re-validates it against `role_memberships`. A forged cookie grants
nothing — there is a dedicated security regression test for exactly this,
selected by name in the `forged` cucumber profile.

**Admin is internal staff only.** Three database-enforced conditions:
`granted_by` present, `granted_by` ≠ target, and the target has
`is_internal = true` with an email domain on the `admin_email_domains`
allowlist. There is no public admin registration route and there never will be.

### Rules enforced by the database, not by application code

Application-level checks exist for good error messages. These are the backstop
that holds when someone bypasses them.

| Rule | Mechanism |
|---|---|
| Audit log is append-only | `prevent_audit_mutation` trigger rejects UPDATE and DELETE |
| `verified_title` immutable; `display_title` pinned to it | `enforce_verified_title` trigger |
| Admin requires internal staff + allowlisted email + a different granter | `enforce_admin_is_internal` trigger |
| Per-learner price locks when a mentor accepts | `enforce_campaign_price_lock` trigger |
| Dormant verticals cannot back a campaign | `enforce_campaign_vertical_enabled` trigger |
| A recipient may only mark a notification read, nothing else | `enforce_notification_read_only_fields` trigger |
| One notification per (user, event, entity) | unique constraint on `notification_log` |
| Joining a pool twice cannot double the pot | composite PK on `campaign_members` |
| One open verification application per person | partial unique index |
| An admin cannot review their own submission | `can_review_verification` inside the RPC |
| Unverified mentor cannot accept a campaign | `mentor_accept_campaign` checks `verified_title` |
| Serving-government approval needs acknowledgement | `admin_review_verification` raises `ACKNOWLEDGEMENT_REQUIRED` |

One RLS subtlety worth knowing: the `campaign_members` visibility policy calls a
`security definer` helper (`is_campaign_party`). A policy on a table that itself
selects from that table recurses infinitely in Postgres. The helper breaks the
cycle.

---

## 6. Mock driver and mock data

The reason a business stakeholder can be shown the whole invite mechanic today,
with no accounts and no vendor approvals.

`DB_DRIVER=mock` swaps the data client for an in-memory store persisted to
**`mock-data/<table>.csv`** — one CSV per table, real column names, openable in
Excel. Storage swaps to local disk under `mock-data/storage/`, still
signed-URL-only. Both are gitignored; deleting `mock-data/` reseeds it.

### Seeded identities

Sign in without a password via `POST /api/dev/mock-signin` with
`{"as":"learner"|"dual"|"admin"}` — a dev-only route, hard-gated off whenever
the driver is not `mock`.

| `as` | Name | Roles | Purpose |
|---|---|---|---|
| `learner` | Ravi Learner | learner (active) | the ordinary case |
| `dual` | Anita Qualifier | learner + mentor (both active), `verified_title` set | the lifecycle case: mentoring one exam while preparing for the next |
| `admin` | Staff Admin | admin (active), `is_internal = true` | internal staff |

### Seeded configuration

Three verticals live, five dormant — so "dormant verticals are absent, not
hidden" is demonstrable, not just asserted.

| Live | Dormant |
|---|---|
| BPSC, BHU Entrance, CUET | Technology, GATE, Research, Fitness Training, Nutrition |

Ten feature flags, four on: `enableMentorRoleSelfRequest`,
`enableFreeSessions`, `enableConsumerPooling`, `enableStudentCampaigns`. Six
off: `enableMentorDiscounts`, `enableVolumeTiers`, `enableConsumerAuctions`,
`enableProviderCoOps`, `enable360Sessions`, `enableReferralRewards`.

### What the mock deliberately cannot do

**It cannot enforce Row Level Security.** RLS lives in Postgres. The mock
re-implements the business rules in TypeScript so behaviour matches during
development, but the database remains the real enforcement point. Any test that
asserts an access-control rule **must** run against real Postgres. This is a
limitation to state to a technical audience, not to paper over.

---

## 7. Notifications

WhatsApp primary, email fallback **within the same call** — not a delayed retry,
which is how "within 5 minutes" (Feature 26 scenario 2) is satisfied trivially.
An unverified phone is not a reachable phone, regardless of preference.

`NOTIFICATIONS_DRY_RUN=true` (the default outside production) records the log
row and prints the rendered message instead of calling a provider. WhatsApp
Business verification has a days-to-weeks lead time we do not control; this is
what decouples the build from it.

**Idempotency is structural, not procedural.** `notification_log` is unique on
`(user_id, event_type, entity_id)`, and the INSERT *is* the claim. A retried
cron tick or duplicate trigger gets `deduped` back instead of sending twice.

### Events wired

| Event | Fires when | Recipient |
|---|---|---|
| `invite_received` | a peer is invited to a campaign | the invitee |
| `invite_accepted` | that peer joins | the inviter |
| `pool_reached_floor` | pooled value reaches the viability marker | every member |
| `mentor_accepted_campaign` | a verified mentor claims the pot | every member |
| `campaign_expiring` | deadline within 48h and still under target | every member |
| `verification_approved` | admin approves | the applicant |
| `verification_rejected` | admin rejects | the applicant |

Eight further session-lifecycle templates exist (`payment_due`,
`session_confirmed`, `reminder_24h`, `reminder_1h`, `session_rescheduled`,
`milestone_confirmation`, `refund_processed`, `mentor_accepted`) but have
**nothing to fire from yet** — sessions and payments are not built.

The notification calls live in `src/lib/campaigns/service.ts`, not in route
handlers, because the scheduled sweep raises three of the same events. An event
that fires from a route but not from cron is a silent gap nobody notices until a
learner misses a deadline.

**Transactional notices cannot be switched off**, and `/settings/notifications`
shows them locked **with the reason** rather than hiding them. A setting you
cannot find is indistinguishable from one that was silently ignored.

Time-based events run from `POST /api/cron/campaign-sweep` with
`Authorization: Bearer $CRON_SECRET` — not pg_cron. It **fails closed**: an unset
secret means nobody can run it, which is the safe direction for an endpoint that
messages every learner on the platform. Verified: no secret → 403, wrong secret
→ 403.

---

## 8. API surface

26 route files. `store()` everywhere; no route touches a query builder.

| Route | Methods | Access |
|---|---|---|
| `/api/health` | GET | public |
| `/api/config` | GET | public |
| `/api/me` | GET, PATCH | authenticated |
| `/api/roles` | GET | authenticated |
| `/api/roles/request` | POST | authenticated |
| `/api/roles/switch` | POST | authenticated |
| `/api/register/learner` | POST | authenticated |
| `/api/register/mentor` | POST | authenticated |
| `/api/campaigns` | GET, POST | GET public, POST authenticated |
| `/api/campaigns/[id]` | GET | public |
| `/api/campaigns/[id]/invites` | POST | campaign member |
| `/api/campaigns/[id]/accept` | POST | verified mentor |
| `/api/invites/[token]` | GET | public by token |
| `/api/invites/[token]/accept` | POST | authenticated |
| `/api/invites/[token]/decline` | POST | authenticated |
| `/api/notifications` | GET, POST | authenticated |
| `/api/notifications/preferences` | GET, PATCH | authenticated |
| `/api/verify` | GET, POST | own submission; `?status=` is admin |
| `/api/verify/upload` | POST | authenticated |
| `/api/verify/review` | POST | admin |
| `/api/admin/flags` | GET, PATCH | admin |
| `/api/admin/audit` | GET | admin |
| `/api/admin/roles/grant` | POST | admin |
| `/api/cron/campaign-sweep` | POST | bearer secret |
| `/api/storage/local` | GET | signed URL, mock driver only |
| `/api/dev/mock-signin` | POST, DELETE | mock driver only |

Every route validates at the boundary with Zod before touching a service, and
returns one of two envelopes: `{ok: true, data}` or
`{ok: false, error: {code, message, field?}}`. Repository errors carry stable
codes that map to HTTP statuses identically on both drivers, so client
behaviour does not change with the driver.

11 pages: `/`, `/discover`, `/login`, `/join/learner`, `/join/mentor`,
`/mentor`, `/mentor/verify`, `/admin/flags`, `/admin/verifications`,
`/invite/[token]`, `/settings/notifications`. All 11 render 200 under the mock
driver.

---

## 9. Testing — what is and is not covered

### Automated and passing

| Gate | Result |
|---|---|
| `npm run typecheck` | **passes**, 0 errors (also cleared 4 pre-existing implicit-`any` errors) |
| `npm run lint` | **passes**, 0 warnings — this is what enforces the portability seams |
| `npm run test:unit` | **19 tests, 4 files, all passing** |
| `npm run verify:migrations` | **0 errors, 0 warnings** across 11 migrations |

Unit tests cover pure logic only — channel routing, message copy, boundary
validation, storage paths and signature verification. Highlights:

- a rupee float is rejected where integer paise is required
- a URL is rejected where a storage path belongs
- the conduct acknowledgement defaults to `false`, never `true`
- a rejection note is mandatory, because the applicant is shown it
- an expired, tampered or wrong-path signed URL is refused
- every declared notification event has non-empty copy

### Verified by hand against the running app

Not automated, but executed and observed during this build:

- the six-step invite mechanic in §2, including the second sweep sending nothing
- approval adding the mentor role while learner interests and education stage
  stayed byte-identical
- serving-government approval refused without acknowledgement, accepted with it
- `verified_title` unchanged when a verified mentor was re-approved under a
  different claimed title
- signed document link: valid → 200, tampered signature → 403, expired → 403
- cron sweep: no secret → 403, wrong secret → 403, correct secret → 200
- brand rename: `NEXT_PUBLIC_BRAND_NAME=Sangam` → 6 occurrences of "Sangam",
  0 of "MentorPool"
- all 11 pages returning 200

### Specified but NOT automated

**18 scenarios across 2 feature files are written and tagged `@pending`.** They
are excluded from every runnable cucumber profile, so `strict: true` stays
meaningful. `npm run test:pending` lists them.

| File | Scenarios | Covers |
|---|---|---|
| `verification.feature` | 9 | role addition preserving learner rows, `verified_title` immutability, serving-government acknowledgement, self-review block, duplicate-document flagging, signed-link expiry |
| `notifications.feature` | 9 | one notification per event, dedupe on re-send, pool viability fan-out, locked price in the message, sweep idempotency, transactional notices non-disableable, WhatsApp→email fallback, bell unread count |

They need step definitions running against real Postgres — these are RLS,
trigger and storage assertions the mock cannot prove. Writing them is the single
highest-value next piece of test work.

### Two blockers on running the e2e suite at all

Both found during this handover; the first was pre-existing.

1. **`identity.feature` contained six `Feature:` blocks in one file.** Gherkin
   permits one per file, so the file failed to parse and took the whole suite
   with it. **Fixed** — split into `identity`, `registration`,
   `admin-internal-only`, `role-switching`, `feature-flags` and `timezones`
   feature files, content preserved verbatim. Step definitions match on step
   text, not filename, so nothing else changed.
2. **`tests/support/env.ts` throws without real Supabase credentials.** By
   design — the suite is meant to hit a real RLS-backed database. It therefore
   cannot run in an environment with no QA project, which is the current state.
   **Not fixed**, because it is correct behaviour.

Net: the suite now parses, and the runnable profile selects **8 Sprint-1
scenarios**. Whether existing step definitions cover all 8 is **unverified** —
it cannot be checked without QA Supabase credentials.

| Feature file | Scenarios | Profile |
|---|---|---|
| `identity.feature` | 3 | runnable |
| `registration.feature` | 5 | runnable |
| `admin-internal-only.feature` | 7 | runnable |
| `role-switching.feature` | 5 | runnable |
| `feature-flags.feature` | 4 | runnable |
| `timezones.feature` | 1 | runnable |
| `verification.feature` | 9 | `@pending` |
| `notifications.feature` | 9 | `@pending` |
| **Total** | **43** | 25 runnable-tagged, 18 pending |

---

## 10. What is NOT built

Stated bluntly so nobody plans against it.

### Blocks revenue

- **Payments — nothing exists.** No gateway integration, no escrow, no payout,
  no `src/lib/payments/`. `mentor_accepted_campaign` tells learners to complete
  payment and there is no checkout to send them to. This is the largest single
  gap.
- **Sessions.** No session entity, scheduling, capacity, or meeting links.
  A campaign currently ends at `mentor_accepted` and stops.
- **Phone verification.** Mentor registration *requires* `phone_verified`, but
  nothing sets it — the mock seeds it `true`. On a real database no mentor could
  register. This is a hard blocker for any real deployment (backlog S2.3).

### Blocks launch

- Attendance, ratings and reviews, disputes, refunds, invoices and credit notes
- Campaign creation and browsing **UI** — the APIs work, but `/discover` still
  shows a placeholder and there is no form to create a campaign. Campaigns are
  reachable only via API or a direct invite link.
- Mentor at-risk alerts (Feature 26 scenario 4)
- Sentry and PostHog are unwired

### Operational

- **Migrations 008–011 have never been executed against real Postgres.** They
  pass structural validation only. First run must be against QA, never prod.
- No Supabase project is connected. The Storage bucket
  `verification-documents` must be created as **private** before the Supabase
  driver will work.
- CI workflow files exist under `.github/workflows/` but have not been observed
  running.

---

## 11. Environments and configuration

Two environments, **qa** and **prod**, with separate Supabase projects and
separate Render services. `develop` → QA, `main` → prod. Migrations run against
**QA first, always**. QA has seed data; prod never does.

| Variable | Purpose | Default |
|---|---|---|
| `DB_DRIVER` | `mock` or `supabase` | inferred; `mock` if no project configured |
| `NOTIFICATIONS_DRY_RUN` | log messages instead of sending | `true` outside production |
| `CRON_SECRET` | bearer secret for the sweep | unset — **fails closed** |
| `NEXT_PUBLIC_BRAND_NAME` | product name, everywhere | `MentorPool` |
| `STORAGE_LOCAL_SECRET` | signs local-driver URLs | dev-only fallback |
| `WHATSAPP_TOKEN`, `RESEND_API_KEY` | providers | unset → dry run |

**Production refuses to boot on `DB_DRIVER=mock`.** Losing every user on restart
is not a failure mode worth leaving reachable.

**The product name is not settled.** It lives in `src/config/brand.ts` and is
overridable by one environment variable — no literal appears in any component,
page or message template. Renaming is one variable plus a domain. Candidates
considered: *Sangam* (confluence — matches the pooling mechanic and carries real
resonance for North Indian aspirants), *Milkar* ("together"), *Saathi*
(companion), and MentorPool itself, which is English-first and names the
mechanic rather than the relationship — the audience already has a word for a
senior who just cleared: *bhaiya / didi*.

---

## 11a. Local dev performance on Windows

First compile was taking ~60s per route on webpack. Two causes, one fixed:

**Fixed — Turbopack is now the default.** `npm run dev` runs
`next dev --turbo`; `npm run dev:webpack` is the fallback. Measured on this
machine, cold `.next`:

| | webpack | Turbopack |
|---|---|---|
| Ready | 15.8s | **7.0s** |
| First `GET /` (cold compile) | 63.7s | **14.4s** |
| Second `GET /` (warm) | 451ms | 1.2s |

Turbopack required removing a `require()` from `src/lib/storage/index.ts` —
`require` inside an ES module is a Turbopack hazard, and the lazy load bought
nothing anyway because `src/lib/db/client.ts` already imports the Supabase SDK
unconditionally. `npm run build` (still webpack, as `--turbo` is dev-only)
compiles all 38 routes in 107s.

**Not fixed — needs administrator rights.** Defender real-time protection is
scanning 24,095 node_modules files (452 MB) on every read. Run this once in an
**admin** PowerShell to recover a further large chunk:

```powershell
Add-MpPreference -ExclusionPath "C:\Users\pkumar373\Desktop\mentorpool\mentorpool"
Add-MpPreference -ExclusionProcess "node.exe"
```

The project is **not** inside OneDrive — `C:\Users\pkumar373\Desktop` is a real
local folder, distinct from the redirected `C:\Users\pkumar373\OneDrive - PwC\Desktop`.
Worth keeping it that way; a synced project folder would undo both fixes above.

---

## 12. Recommended next three steps

1. **Stand up the QA Supabase project and run migrations 001–011 against it.**
   Nothing about RLS, triggers or the append-only audit log is proven until this
   happens, and 12 of the enforcement rules in §5 exist only in SQL that has
   never executed.
2. **Write step definitions for the 18 `@pending` scenarios.** They are the
   regression net for the two rules with real legal exposure —
   `verified_title` immutability and the serving-government acknowledgement.
3. **Phone verification (S2.3), then payments.** Phone verification is a small
   piece that currently makes mentor registration impossible on a real
   database. Payments are large, and the notification copy already promises
   them.

A business-side decision worth taking early: the ₹99 exam session and a ₹7,000
professional-topic group are the *same mechanic* at very different economics —
one ₹7k pot is roughly seventy exam seats' worth of revenue for the same
operational effort. Thin margins are what killed most edtech. Which vertical
launches first is a commercial call, not a technical one, and the code supports
either.
