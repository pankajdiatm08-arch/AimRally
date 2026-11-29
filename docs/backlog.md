# Epic & Story Backlog

15 epics, 68 stories. Every story is **vertically sliced** — it delivers database, API, and UI together, so each one is independently shippable and demonstrable. That's the industry standard practice; horizontal slicing ("build all the tables", then "build all the APIs") means nothing works until everything works.

**Estimates** use Fibonacci story points where 1 ≈ a focused evening, 3 ≈ a weekend day, 8 ≈ a full weekend. Sized for a solo developer working weekends.

**AC refs** point to the scenario documents already written.

---

## Legend

| Marker | Meaning |
|---|---|
| 🔴 **M1** | Free-onboarding launch — must ship |
| 🟠 **M2** | First paid sessions |
| 🟡 **M3** | Scale-readiness |
| ⚪ **M4** | Later / flagged off |

---

# EPIC 1 — Foundation & Platform Configuration
*Everything else sits on this. Build first.*

### S1.1 — Project skeleton and CI 🔴 `5pts`
Next.js 15 + TypeScript strict + Tailwind + shadcn/ui, Supabase connected, GitHub Actions running lint, typecheck and unit tests on push.
- **DB:** migration tooling, empty baseline schema
- **API:** `/api/health`
- **UI:** app shell, layout, theme tokens
- **Done when:** a push runs CI green and the shell deploys to Render.

### S1.2 — Feature flag service and admin toggle 🔴 `5pts`
**AC:** F7 (dormant verticals), ADR-005
- **DB:** `feature_flags`, `verticals`, `flag_audit`
- **API:** `GET /api/flags`, `PATCH /api/admin/flags` (admin-only)
- **UI:** admin flag panel with live toggles; server components read flags and pass to client
- **Rules:** 30s in-memory cache, fail-closed, every toggle writes an audit row
- **Done when:** toggling a vertical off removes it from the learner UI on next load without a deploy.

### S1.3 — Audit log and structured logging 🔴 `3pts`
- **DB:** `audit_log` (actor, action, entity_type, entity_id, reason, created_at) — append-only
- **API:** service helper `audit()` called by every privileged mutation
- **UI:** admin audit viewer with filters

### S1.4 — Observability wiring 🔴 `2pts`
Sentry error capture, PostHog event tracking, correlation ID per request.
- **Done when:** the six moat-funnel events from ADR-012 appear in PostHog.

---

# EPIC 2 — Identity & Access
*AC refs: Features 1, 2 (auth portion), 41 (phone verification)*

### S2.1 — Passwordless auth and profile bootstrap 🔴 `5pts`
- **DB:** `profiles` (id → auth.users, role, full_name, email, phone, created_at) with RLS; new-user trigger
- **API:** Supabase Auth magic link; `GET /api/me`
- **UI:** `/login`, post-login redirect, header session state
- **AC:** F2 scenarios 1–2

### S2.2 — Role-based access guards 🔴 `3pts`
- **DB:** RLS policies for consumer / provider / admin; `is_admin()` function
- **API:** `requireRole()` guard on every privileged route; 401 vs 403 distinction
- **UI:** role-aware navigation, unauthorised state
- **AC:** Auth guard scenarios in the escrow suite

### S2.3 — Phone verification 🔴 `3pts`
- **DB:** `phone_verifications`; unique phone per mentor account
- **API:** OTP send/verify via Supabase Auth + MSG91
- **UI:** phone step in onboarding
- **AC:** F41 scenario 3 — one mentor account per phone number

### S2.4 — Learner profile and interests 🔴 `3pts`
- **DB:** `learner_interests` (user_id, vertical_key, sub_vertical)
- **API:** `GET/PUT /api/profile/interests`
- **UI:** interest picker that excludes dormant verticals
- **AC:** F1 scenarios 1–3

---

# EPIC 3 — Mentor Verification & Trust
*The strongest-evidenced feature set. AC refs: Features 2, 41*

### S3.1 — Verification submission with document upload 🔴 `8pts`
- **DB:** `verification_submissions` (claimed_title, exam, stage, service_status, doc paths, status, reviewer_note) with RLS
- **API:** `POST /api/verify` (authenticated), signed-upload URL issuance
- **UI:** `/mentor/verify` — form + private-bucket upload + serving-govt warning
- **AC:** F2 scenarios 1, 4
- **Note:** documents go to a **private** Supabase Storage bucket; admin reads via signed URL only.

### S3.2 — Admin review queue and promotion 🔴 `5pts`
- **DB:** review decision fields; on approve, create `providers` row and set `profiles.role = 'provider'`
- **API:** `GET /api/verify?status=pending`, `POST /api/verify/review` (admin-only)
- **UI:** `/admin/verifications` with approve/reject, serving-govt flag, signed document links
- **AC:** F2 scenarios 3, 5

### S3.3 — Publish gate on verification 🔴 `2pts`
- **API:** session creation rejects unverified mentors with `verification_pending`
- **UI:** mentor dashboard shows verification state and what's blocked
- **AC:** F2 scenario 2

### S3.4 — Verified-wording lock 🟠 `3pts`
Mentor's public title is constrained to the exact approved wording.
- **DB:** `providers.verified_title` immutable post-approval; `display_title` validated against it
- **AC:** F41 scenario 4 — protects you from CCPA-style inflated-claim exposure

### S3.5 — Verification fraud controls 🟡 `5pts`
- **DB:** `document_hashes` (sha256, submission_id) unique; duplicate-identity flagging
- **API:** hash on upload, flag duplicates for admin rather than auto-rejecting
- **UI:** admin sees "duplicate document" / "duplicate identity" badges
- **AC:** F41 scenarios 1–2

---

# EPIC 4 — Catalog, Scheduling & Session Creation
*AC refs: Features 5, 6, 25, 31, 39*

### S4.1 — Session data model and creation form 🔴 `8pts`
- **DB:** `sessions` (title, vertical, category, difficulty, tags[], provider_id, price_paise, floor, target, capacity, status, language, mode, meeting_link), `milestones`
- **API:** `POST /api/sessions` with Zod validation; milestone-sum check
- **UI:** mentor session-creation form with live card preview
- **AC:** F5 scenarios 1, 5; F18 scenario 6 (minimum price)

### S4.2 — Scheduling: date, time, duration, timezone 🔴 `5pts`
- **DB:** `scheduled_at timestamptz`, `duration_minutes`, per-milestone schedule rows
- **API:** validation — cannot publish without schedule; conflict detection against mentor's other sessions
- **UI:** date/time picker; learner sees local time with IST alongside
- **AC:** F25 scenarios 1, 3, 4, and Feature 34 scenario 3

### S4.3 — Mode and language declared and frozen 🔴 `3pts`
- **DB:** `mode` enum, `language`; immutable after first paid join
- **API:** reject changes with `mode_locked`
- **UI:** mode + language shown prominently on the card pre-join
- **AC:** F25 scenario 2; F39 scenarios 1–2
- **Why it matters:** directly prevents the "I expected a live call" dispute pattern.

### S4.4 — Capacity cap and waitlist 🟠 `5pts`
- **DB:** `capacity`, `waitlist` (session_id, user_id, position, offered_at, expires_at)
- **API:** seat purchase blocked at capacity; waitlist offer on seat release with 12h expiry (pg_cron)
- **UI:** waitlist join, position display, offer notification
- **AC:** F31 all scenarios

### S4.5 — Reschedule flow 🟠 `5pts`
- **DB:** `schedule_changes` (old, new, notice_hours, learner_response)
- **API:** reschedule endpoint; <24h marks `late_reschedule` on mentor history
- **UI:** mentor reschedule modal; learner accept-or-refund choice
- **AC:** F25 scenarios 5–6

---

# EPIC 5 — Discovery & Search
*AC refs: Features 4, 13, 17*

### S5.1 — Search with fuzzy deep matching 🔴 `8pts`
- **DB:** `tsvector` column over title + tags + milestone text + mentor title; GIN index; `pg_trgm` for typo tolerance
- **API:** `GET /api/search?q&vertical&poolMin&poolMax&difficulty&language&page&pageSize`
- **UI:** search bar, result cards, empty state
- **AC:** F4 scenarios 1, 5; F13 scenarios 2–3

### S5.2 — Filters, sort and pagination 🔴 `5pts`
- **API:** five sort orders (relevance, price asc, closing soon, rating, newest); filter persistence
- **UI:** filter matrix, per-page selector (10/25/50), Prev/1/2/3/Next
- **AC:** F13 scenarios 3–6

### S5.3 — Session detail with recommendations 🟠 `5pts`
- **API:** `GET /api/sessions/:id` returning session + provider + `{sameCategory, related}`
- **UI:** detail page, milestone timeline, deliverables, "you will leave with"
- **AC:** F4 scenarios 2–3

### S5.4 — Unified discovery across origins 🟠 `3pts`
Mentor-created and learner-requested campaigns in one result set, labelled and state-distinguished.
- **AC:** F17 all scenarios

---

# EPIC 6 — Demand Aggregation & Pooling
*The moat. AC refs: Features 14, 15, 16*

### S6.1 — Learner creates a demand campaign 🔴 `8pts`
- **DB:** `demand_campaigns` (topic, vertical, originator_id, price_paise, floor, viability_marker, status, expires_at)
- **API:** `POST /api/campaigns/demand`; duplicate-topic detection offering the existing campaign; daily creation limit
- **UI:** creation form pre-filled from a zero-result search; market-rate guidance showing per-learner price at group sizes 5/7/10
- **AC:** F14 scenarios 1, 9–11; F16 scenarios 1–2

### S6.2 — Peer invites and pool growth 🔴 `8pts`
- **DB:** `invites` (campaign_id, inviter_id, token, status, expires_at, chain_depth), `campaign_members`
- **API:** invite link generation with 14-day expiry, accept/decline, 50/day abuse guard, chain depth ≤3
- **UI:** invite share sheet (WhatsApp-first), pooled-value display, member count with privacy defaults
- **AC:** F16 scenarios 3–7, 14–15
- **Instrument:** `invite_sent`, `invite_accepted` — this is the moat funnel.

### S6.3 — Viability threshold and mentor notification 🔴 `5pts`
- **DB:** status transition `gathering_learners` → `open_to_mentors`
- **API:** threshold evaluation on each join; notify matching verified mentors once
- **UI:** mentor demand feed showing pooled value and learner count, never identities
- **AC:** F16 scenarios 8–9

### S6.4 — Mentor claims and price locks 🔴 `5pts`
- **DB:** `mentor_proposals`; on accept, lock `price_paise` and create the session
- **API:** `POST /api/campaigns/:id/claim` with milestone outline
- **UI:** mentor claim form; learners notified with outline and payment prompt
- **AC:** F16 scenarios 10–11; F18 scenario 3

### S6.5 — Multi-mentor proposals 🟡 `5pts`
Side-by-side proposals, learners commit rather than bid, 72-hour window, most commitments wins.
- **AC:** F14 scenarios 6–7

### S6.6 — Mid-campaign hop-on 🟡 `5pts`
- **DB:** `hopon_requests` (from_milestone, prorated_paise, archives_flagged, status)
- **API:** pro-rate calculation, prerequisite-gap flagging, provider approval routing
- **UI:** hop-on quote panel on active sessions
- **AC:** Feature 4.C scenarios
- ⚠️ **This exact design — `hopon_requests`, pro-rating, `proRateHopOn` — was never
  built. A prior revision of this doc claimed the pro-rate logic was "already
  written and tested"; it was not, and nothing by those names exists in source
  (verified by search before writing this correction).** What migration 043
  built instead, covering the same underlying need with a simpler mechanism:
  a mentor-configured join window per session (auto-admit or manual-approve),
  letting a learner join a class already under way — or, for a multi-session
  series, join starting at any later occurrence — at the session's **full,
  unprorated price**. See `docs/STATUS.md` F60 and `tests/REGRESSION.md`
  "Migration 043". If pro-rated pricing for a partial series is still wanted,
  that remains unbuilt and would be new work on top of 043, not a rename of it.

---

# EPIC 7 — Payments, Escrow & Payouts
*Highest risk. Test in Razorpay test mode with ₹1 before real money. AC refs: Features 18, 20–24, 28, 30*

### S7.1 — Razorpay Route integration and mentor KYC 🟠 `8pts`
- **DB:** `provider_payout_accounts` (provider_id, razorpay_account_ref, kyc_status) — **no bank details or PAN stored**
- **API:** onboarding redirect to Razorpay KYC; webhook for status
- **UI:** mentor payout onboarding; paid sessions blocked until KYC clears (free sessions allowed)
- **AC:** F28 all scenarios
- **ADR:** 004

### S7.2 — Order creation and checkout 🟠 `8pts`
- **DB:** `payment_orders` (session_id, user_id, amount_paise, razorpay_order_id, status)
- **API:** `POST /api/pay/order` — amount locked at join
- **UI:** checkout with policy acceptance recorded (version + timestamp)
- **AC:** F18 scenarios 4–5; F20 scenario 5

### S7.3 — Webhook, idempotency and escrow state 🟠 `8pts`
- **DB:** `payment_events` with unique `provider_event_id`
- **API:** signature verification, event dedup, amount verification, `paid_held` transition, single pool increment
- **AC:** F8 escrow scenarios; already logic-tested at 13/13
- **Rule:** integer paise only; every mutation idempotent.

### S7.4 — Milestone release and disputes 🟠 `8pts`
- **DB:** `payout_tranches` (milestone_id, gross, fee, net, status), `disputes`
- **API:** mentor marks complete → 72h learner confirmation window (pg_cron auto-confirm) → Route transfer; dispute holds only that tranche
- **UI:** learner confirmation prompt; escrow status per milestone; mentor payout schedule
- **AC:** F22 all; F23 scenarios 3–5

### S7.5 — Non-delivery refunds 🟠 `5pts`
Unfilled pool, mentor cancellation, mentor no-show → refund to source. Voluntary drop-out → no refund.
- **AC:** F20 scenarios 1–4; F21 all
- **Rule:** *"You chose not to come" = no refund. "It didn't happen" = money back.*

### S7.6 — Invoices, credit notes and payout statements 🟠 `5pts`
- **DB:** `invoices` with a gapless sequential series, `credit_notes`, `payout_statements`
- **API:** generation on payment, refund and tranche release
- **UI:** learner invoice download; mentor statement per tranche
- **AC:** F30 all scenarios — sequence must never skip or reuse a number.

---

# EPIC 8 — Session Delivery
*AC refs: Features 6, 27, 35, 36*

### S8.1 — Meeting link and join flow 🔴 `3pts`
- **DB:** `meeting_link`, `meeting_provider`
- **API:** link visible only to confirmed participants, released 30 minutes before start
- **UI:** join button with countdown
- **ADR:** 006 — no video build in v1

### S8.2 — Attendance recording 🔴 `5pts`
- **DB:** `attendance` (session_id, user_id, joined_at, duration_seconds, status)
- **API:** learner self-join marks attendance; mentor confirms the roster; 15-minute grace triggers `mentor_no_show`
- **UI:** mentor attendance roster; learner join records automatically
- **AC:** F27 all scenarios

### S8.3 — Deliverables and materials 🟠 `5pts`
- **DB:** `deliverables` (session_id, label), `materials` (milestone_id, file_path, uploaded_at)
- **API:** upload to private storage; download restricted to paid attendees; retained post-completion
- **UI:** deliverables listed on the card pre-join; download panel after
- **AC:** F35 all scenarios

### S8.4 — Recording access control 🟡 `5pts`
Consent disclosed pre-join, entitlement-based viewing, access window, mentor removal request.
- **AC:** F36 all scenarios

---

# EPIC 9 — Notifications
*AC refs: Feature 26*

### S9.1 — Notification service and log 🔴 `8pts`
- **DB:** `notification_log` unique on `(user_id, event_type, entity_id)`, `notification_preferences`
- **API:** channel router — WhatsApp primary, email fallback on failure within 5 minutes
- **UI:** preferences page; transactional notices non-disableable
- **AC:** F26 scenarios 1–3

### S9.2 — Lifecycle triggers 🔴 `5pts`
Nine learner events plus mentor at-risk alerts, driven by pg_cron for time-based ones.
- **AC:** F26 scenario 1 examples table, scenario 4

---

# EPIC 10 — Free Sessions (the six-month onboarding phase)
*AC refs: Feature 29 — this is your M1 revenue-free launch path*

### S10.1 — Zero-price session path 🔴 `5pts`
- **API:** price 0 → no payment order, no escrow, immediate seat reservation
- **UI:** free badge; checkout replaced by a reserve action
- **AC:** F29 scenarios 1–2
- **Note:** verification, scheduling, attendance and ratings all still apply.

### S10.2 — Free-session no-show controls 🔴 `2pts`
Three no-shows → future free reservations require mentor approval.
- **AC:** F29 scenario 3

### S10.3 — Invite-to-unlock on free sessions 🔴 `3pts`
The moat test without the price variable. Records invites sent, accepted, conversion rate and originator.
- **AC:** F29 scenario 4
- **This is the single most important measurement in M1.**

---

# EPIC 11 — Trust, Reviews & Safety
*AC refs: Features 32, 33, 37*

### S11.1 — Ratings and written reviews 🟠 `5pts`
- **DB:** `reviews` (session_id, user_id, rating, text, status); attendance-gated
- **API:** submission requires recorded attendance; average hidden below 5 reviews
- **UI:** review form, profile review list, "new mentor" label
- **AC:** F32 scenarios 1, 5

### S11.2 — Mentor reply and review moderation 🟠 `3pts`
One reply per review, review locks after reply, reporting hides pending admin review.
- **AC:** F32 scenarios 2–4

### S11.3 — Safety: report, block, leave 🟠 `5pts`
- **DB:** `safety_reports`, `blocks`
- **API:** report creates an admin case; block prevents joining, feed visibility, invites and scouting; 3 upheld reports suspend
- **UI:** in-session report and leave; block from profile
- **AC:** F33 all scenarios

### S11.4 — Abandonment flags and withdrawal 🟠 `3pts`
Withdrawal-before-start distinct from mid-session abandonment; pool preserved and reopened to other mentors.
- **AC:** F37 all scenarios

### S11.5 — Transparency profile 🟠 `5pts`
Credentials, verified title, completed count, ratings, endorsements, abandonment flags, best-shot demo recording.
- **AC:** F3 scenarios 1–2, 5

---

# EPIC 12 — Admin Operations
*AC refs: Feature 40*

### S12.1 — Operations console 🟠 `8pts`
Single view with queues for verifications, disputes, refund requests, reported reviews, safety reports and at-risk sessions; every action attributed and immutable.
- **AC:** F40 all scenarios

### S12.2 — At-risk detection 🟠 `3pts`
pg_cron surfaces sessions below floor near deadline, and milestones unconfirmed 48h past schedule.

---

# EPIC 13 — Growth & Referrals
*AC refs: Feature 42*

### S13.1 — Referral rewards as discount codes 🟡 `5pts`
- **DB:** `referrals`, `discount_codes` (single-use, percentage, expiry)
- **API:** double-sided reward issued only on attended session; device/phone fraud guard; self-referral rejected
- **UI:** reward shown *before* the invitee registers
- **AC:** F42 all scenarios
- **Design:** discount code, never stored cash — keeps you clear of PPI territory.

---

# EPIC 14 — Compliance & Data Rights
*AC refs: Feature 47*

### S14.1 — Consent, policy versioning and grievance contact 🟠 `5pts`
- **DB:** `policy_versions`, `policy_acceptances` (user, version, timestamp)
- **UI:** cancellation policy accepted at checkout; published grievance officer contact
- **AC:** F20 scenario 5; F47 scenario 5

### S14.2 — Data export and deletion 🟠 `5pts`
Export in machine-readable form; deletion removes profile, signals and documents, anonymises reviews, **retains financial records** with disclosure.
- **AC:** F47 all scenarios

### S14.3 — Document retention job 🟡 `3pts`
pg_cron deletes verification IDs past the retention period, keeping only the decision and verified title.
- **Blocked on:** actual retention period from a CA.

---

# EPIC 15 — Personalisation & Accessibility
*Deferred deliberately — the research found the weakest evidence here*

### S15.1 — Interest-based feed and recent searches ⚪ `5pts`
Keep the evidenced parts only. **Not** the like/dislike/watch-signal engine.
- **AC:** F10 scenarios 1, 4, 9

### S15.2 — Accessibility pass ⚪ `5pts`
Keyboard navigation, screen-reader labels, contrast, reduced motion. Largely inherited from shadcn/Radix.
- **AC:** F44 all scenarios

### S15.3 — Volume tiers ⚪ `5pts`
Ratchet-down only, wallet-free credit handling required first.
- **AC:** F19 all scenarios

---

# Release plan

## 🔴 M1 — Free onboarding launch (target: 8–10 weekends)
**Goal:** a verified mentor runs a free session that learners unlocked by inviting peers, and you measure the funnel.

Epics 1, 2, 3 (S3.1–3.3), 4 (S4.1–4.3), 5 (S5.1–5.2), 6 (S6.1–6.4), 8 (S8.1–8.2), 9, 10.

**Approximately 34 stories, ~150 points.**

**What you learn:** whether invite-to-unlock works — the one thing no research could answer.

## 🟠 M2 — First paid sessions (target: +6 weekends)
Epic 7 entire, plus S3.4, S4.4–4.5, S5.3–5.4, Epic 11, Epic 12, S14.1–14.2.

**Gate:** Razorpay test mode, ₹1 transactions, full escrow and refund paths verified before live keys.

## 🟡 M3 — Scale readiness
S3.5, S6.5–6.6, S8.3–8.4, S12.2, Epic 13, S14.3.

## ⚪ M4 — Flagged off
Epic 15, co-teaching, auctions, additional verticals.

---

# Definition of Done

A story is done when **all** of these hold:

1. Vertical slice complete — DB migration, API with Zod validation, UI wired to real data.
2. RLS policy written and tested for the new tables.
3. Referenced Gherkin scenarios pass in Cucumber + Playwright.
4. Unit tests cover pure logic; money paths tested for idempotency.
5. Feature flag added if the story is optional or vertical-specific.
6. Audit row written for any privileged mutation.
7. Analytics events emitted where the story touches the moat funnel.
8. Accessible via keyboard; visible focus state.
9. No `any` types in payments, auth or verification code.
10. Deployed to staging and demonstrably working.

---

# The critical path

```
S1.1 → S1.2 → S2.1 → S2.2 → S3.1 → S3.2 → S4.1 → S4.2 → S6.1 → S6.2 → S6.3 → S6.4 → S10.1 → S10.3
```

Fourteen stories from empty repository to **a free session unlocked by peer invites, with the funnel measured.** That's the shortest path to answering the only question that still matters.
