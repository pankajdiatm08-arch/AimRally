# Technical Decisions — Round 2

Covers: the database choice with a portability guarantee, the story dependency map (with two hidden blockers), external lead times that can delay M1, and the session-delivery design.

---

# ADR-013: Supabase now, Neon documented as the migration target — with portability enforced in code

## The comparison

| | **Supabase** | **Neon** |
|---|---|---|
| What it is | Postgres **platform** — DB + Auth + Storage + Realtime + RLS tooling | Pure **serverless Postgres**, done very well |
| Free tier | ~500MB DB, ~1GB storage, 2 projects | ~0.5GB storage, scale-to-zero compute |
| Standout feature | Auth + Storage + RLS integration included | **Database branching** (a branch per PR), autoscaling, instant wake |
| Free-tier annoyance | Project pauses after ~1 week of inactivity (manual restore) | Scales to zero but wakes automatically |
| Next paid tier | Pro ~$25/mo | Launch ~$19/mo |
| What you'd still need | Nothing — Auth and Storage included | **Auth** (Auth.js/Clerk) + **Storage** (Cloudflare R2) as separate integrations |

## Decision: Supabase for M1

Not because it's better Postgres — **Neon is arguably better Postgres**, and its branching feature is genuinely excellent for a QA-minded developer (a real database per pull request). But:

You need **Auth**, **private file storage** for verification documents, and **RLS with JWT integration** — and Supabase gives you all three in one free tier. On Neon you'd integrate three vendors before writing your first feature. For a solo developer with a day job racing to one measurement, that's two weekends spent on plumbing instead of the moat.

**And critically: Supabase's free tier covers your entire six-month free-onboarding phase at ₹0.**

## The portability guarantee — this is the part that matters

You asked whether the codebase can handle a move later. It can, **if** you keep three seams clean. This is enforceable and cheap:

### Seam 1 — Data access
All queries go through a repository layer. Never a Supabase client call inside a component or route handler.

```
src/lib/db/
  client.ts          ← the ONLY file that imports the Supabase SDK
  repositories/
    sessions.ts      ← getSession(), listSessions(), createSession()
    campaigns.ts
    payments.ts
```
Migrating to Neon = rewrite `client.ts` and any raw-SQL helpers. Repositories and every caller stay untouched.

### Seam 2 — Auth
```
src/lib/auth/
  provider.ts        ← interface: signIn, signOut, getSession, getUser
  supabase-auth.ts   ← current implementation
```
Application code depends on the interface, never on `supabase.auth` directly. Swapping to Auth.js means one new file.

### Seam 3 — Storage
```
src/lib/storage/
  provider.ts        ← interface: upload, getSignedUrl, delete
  supabase-storage.ts
```
Swapping to Cloudflare R2 means one new file. Store **paths** in the database, never full URLs — URLs embed the vendor.

### Non-negotiable portability rules

1. **Migrations are plain SQL files in the repo**, applied by a migration tool — never edited in the Supabase dashboard. Plain SQL runs on any Postgres.
2. **No Supabase-proprietary features in business logic.** RLS is fine (standard Postgres). Realtime and Edge Functions are not — avoid them; use polling and your own API routes.
3. **`pg_cron` is standard Postgres** — portable. Safe to use.
4. **Integer paise for money**, standard types throughout. No vendor-specific column types.
5. **One integration test suite that runs against a bare Postgres container** — if your tests pass against plain Postgres in Docker, you are genuinely portable. This is your proof, and as a QA engineer it's the natural way for you to guarantee it.

## The scale path

```
M1 (free onboarding)     Supabase free                        ₹0
M2 (first paid)          Supabase free → Pro when needed      ₹0 → ~₹2,100
Growth (~5k users)       Supabase Pro + read replica          ~₹2,100+
Scale (if ever)          Neon Scale, or self-hosted Postgres  varies
```

**Revisit the choice when:** you want a database branch per pull request (Neon's real advantage), you exceed Supabase Pro's limits, or storage costs make Cloudflare R2 worth splitting out. None of these happen before you have paying customers.

**One operational note:** Supabase free-tier projects pause after about a week of inactivity. During onboarding you'll have weekly activity anyway, but add a trivial `pg_cron` heartbeat or an uptime pinger so a quiet fortnight doesn't leave you restoring a project by hand.

---

# ADR-014: Session delivery — bring-your-own provider, platform-owned chat

You described it exactly right: a mix of Meet, Zoom, LinkedIn, Topmate-style — whatever is lightweight and works on a weak connection. Here's how that translates into design.

## What the platform does and doesn't own

**Doesn't own:** the video stream. The mentor supplies a link from any provider.

```
meeting_provider   google_meet | zoom | jitsi | teams | linkedin | whatsapp_video | other
meeting_link       text
```

**Does own:** the **chat**, on-platform, per session.

This is the important inversion. If the video is BYO but the chat lives on your platform, you get three things a BYO-video setup would otherwise lose:
1. **It survives video failure.** Weak connection kills the call, the session continues in chat. On a Bihar 4G connection that's not an edge case, it's Tuesday.
2. **You hold the record.** Chat transcript is dispute evidence — directly useful for the milestone-confirmation and non-delivery scenarios.
3. **It works in every mode**, including audio-only and low-bandwidth.

## Interaction mode — agreed upfront, both sides

Your point about mentor and learner agreeing the communication style becomes a declared field, shown before anyone joins:

```
interaction_mode
  two_way          learners may speak and be seen
  chat_questions   mentor presents; learners ask via platform chat
  listen_qa_end    mentor presents; questions in the final segment
```

Two reasons this earns its place: it **sets expectations** (killing the "I thought I could ask questions" dispute), and it **manages bandwidth** — `chat_questions` on a group call is dramatically lighter than nine video streams.

## Low-bandwidth design, deliberately

- **Audio-only is a first-class mode**, not a degraded fallback. Many of your learners are on metered mobile data.
- Session page works without the video embed — link, chat, materials, timeline all render independently.
- Materials download separately, so a learner who drops off still gets the deliverable.
- The 1-hour reminder includes the meeting link, so a learner who can't load the app still joins.

## On background and green screen — honest answer

You can't implement virtual backgrounds if you don't own the video layer. What you *can* do in v1:

- **Meet, Zoom and Teams all have built-in background blur/replace.** So this is a *mentor guidance* item, not a platform feature: a pre-session checklist telling mentors to enable blur, plus a `professional_background_confirmed` flag on the session for trust.
- **When you embed a video SDK later** (100ms or Daily, per ADR-006), virtual backgrounds become a real platform feature — both support it.

I'd rather tell you it's a v2 platform feature than spec something the architecture can't deliver.

---

# ADR-015: External approvals have lead times — start them this week

This is the one that quietly delays launches. Three things in your stack require **third-party approval measured in days-to-weeks**, and none of them can be rushed at the end:

| Dependency | Needed for | Realistic lead time | Start when |
|---|---|---|---|
| **WhatsApp Business Cloud API** — Meta business verification | S9.1 notifications | Days to weeks; business verification can bounce | **Now, in parallel with S1.1** |
| **SMS/DLT registration** (MSG91 or similar) — India requires DLT template registration for transactional SMS | S2.3 phone OTP | 1–3 weeks including template approval | **Now** |
| **Razorpay account + Route activation** | Epic 7 | Days for KYC; Route may need explicit enablement | Before M2, not before M1 |

**Practical consequence:** apply for WhatsApp and DLT on day one, while you're still building the project skeleton. If you leave them until you need them, they become the reason M1 slips by a month — and it'll feel like an infrastructure problem when it's actually a paperwork problem.

**Fallback if WhatsApp isn't approved in time:** email via Resend plus in-app notifications get you through M1. Don't let it block the launch — just start early enough that it probably won't.

---

# Story dependency map

## The two hidden blockers

Reading the backlog naively, you'd schedule notifications and legal paperwork late. Both are wrong:

### 🚨 Blocker 1 — Notifications are on the moat's critical path

**S9.1 (notification service) blocks S6.2 and S6.3.**

The invite mechanic is *entirely* notification-dependent. "I invited six friends" only works if those friends get a message. "The pool reached its floor" only works if mentors are told. Without notifications, invite-to-unlock is a database table nobody sees.

Notifications look like a supporting feature. For you they are **core moat infrastructure**. Build S9.1 before S6.2, not after.

### 🚨 Blocker 2 — Policy acceptance blocks checkout

**S14.1 (policy versioning and acceptance) blocks S7.2 (checkout).**

Your own AC requires the accepted policy version and timestamp stored against the order. You cannot legitimately take a payment before that exists — and retrofitting consent records onto historical orders is not possible. Small story, hard dependency.

## The dependency graph

```
FOUNDATION
S1.1 skeleton
 ├── S1.2 flags ────────────────────┐
 ├── S1.3 audit                     │
 └── S1.4 observability             │
                                    │
IDENTITY                            │
S2.1 auth ──┬── S2.2 roles          │
            ├── S2.3 phone (needs DLT)
            └── S2.4 interests ◄────┘ (needs verticals)

VERIFICATION
S2.1 + S2.2 ──► S3.1 submission ──► S3.2 review queue ──► S3.3 publish gate
                      │                    ├── S3.4 wording lock
                      └── S3.5 fraud       └──────────────┐
                                                          │
CATALOG                                                   ▼
S1.2 + S3.3 ──► S4.1 session model ──┬── S4.2 scheduling ──► S8.1 meeting link
                                     ├── S4.3 mode/language          │
                                     ├── S4.4 capacity/waitlist      ▼
                                     └── S4.5 reschedule       S8.2 attendance
                                                                  │
DISCOVERY                                                         │ (high fan-out)
S4.1 ──► S5.1 search ──► S5.2 filters                             │
     └── S5.3 detail + recommendations                            │
                                                                  │
NOTIFICATIONS  ⚠️ build early                                     │
S2.1 ──► S9.1 notification service ──► S9.2 lifecycle triggers    │
              │                                                   │
POOLING (the moat)                                                │
S5.1 + S9.1 ──► S6.1 demand campaign ──► S6.2 invites ──► S6.3 viability
                                                              │
                                          S3.3 + S4.1 ──► S6.4 mentor claim
                                                              │
FREE SESSIONS (M1 goal)                                       ▼
S4.1 + S4.2 ──► S10.1 zero-price ──┬── S10.2 no-show (needs S8.2)
                                   └── S10.3 invite-on-free (needs S6.2)

COMPLIANCE  ⚠️ S14.1 blocks checkout
S1.1 ──► S14.1 policy acceptance ─────────────┐
                                              ▼
PAYMENTS (M2)                                 │
S3.2 ──► S7.1 Route KYC ──► S7.2 checkout ◄───┘
                                 │
                                 ▼
                            S7.3 webhook ──┬── S7.4 milestone release (needs S8.2, S4.2)
                                           ├── S7.5 refunds ──► S11.4 abandonment
                                           └── S7.6 invoices

TRUST
S8.2 ──► S11.1 reviews ──► S11.2 moderation
S8.1 ──► S11.3 safety
S3.2 + S11.1 ──► S11.5 transparency profile

ADMIN
S3.2 + S7.4 + S11.3 ──► S12.1 ops console ──► S12.2 at-risk detection

GROWTH
S6.2 + S8.2 ──► S13.1 referral rewards
```

## High fan-out stories — build these solidly

Three stories are depended on by many others. A weak implementation here costs you repeatedly:

| Story | Blocks | Why it matters |
|---|---|---|
| **S8.2 attendance** | S7.4 milestone release, S10.2 no-show, S11.1 reviews, S13.1 referral rewards | Four downstream features read attendance. Get the data model right first time. |
| **S9.1 notifications** | S4.4, S4.5, S6.2, S6.3, S9.2, S12.2 | Moat infrastructure. Idempotent from day one. |
| **S4.1 session model** | Almost everything in catalog, discovery, pooling, payments, delivery | The core entity. Model it carefully; migrations later are painful. |

## Revised M1 build order

Reordered to respect the hidden blockers:

```
 1. S1.1  skeleton + CI                    ← apply for WhatsApp & DLT today, in parallel
 2. S1.2  feature flags
 3. S1.3  audit log
 4. S2.1  auth + profiles
 5. S2.2  role guards
 6. S9.1  notification service             ← moved EARLY (blocks the moat)
 7. S3.1  verification submission
 8. S3.2  admin review queue
 9. S3.3  publish gate
10. S4.1  session model
11. S4.2  scheduling
12. S4.3  mode + language + interaction mode
13. S8.1  meeting link + on-platform chat
14. S8.2  attendance                       ← high fan-out, build solidly
15. S5.1  search
16. S5.2  filters + pagination
17. S6.1  demand campaign
18. S6.2  peer invites
19. S6.3  viability threshold
20. S6.4  mentor claim
21. S10.1 free sessions
22. S10.3 invite-to-unlock on free         ← the measurement everything exists for
23. S1.4  observability + funnel events
24. S2.4  learner interests
```

Twenty-four stories to M1. The difference from the naive order is that **notifications move from position 19 to position 6**, and attendance is built before anything depends on it.

## Parallelisable work

If you ever get help, or want to alternate to stay motivated, these are independent:

- **Track A:** identity → verification → admin queue
- **Track B:** session model → scheduling → search
- **Track C:** notification service → templates → channel routing
- **Track D:** the paperwork — WhatsApp verification, DLT registration, policy drafting, CA conversation

Track D needs no code and has the longest lead time. Start it now.
