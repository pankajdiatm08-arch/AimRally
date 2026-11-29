# Test personas — who they are, and what each one can reach

**Measured 3 Aug 2026 against a running app on `DB_DRIVER=mock`.** Every
status in the tables below was observed, not assumed.

**Seven** seeded identities. The point of having seven rather than three is
that each lands you in a *different* state of the product — an unverified
mentor, a learner with a block, a mentor with money held against a recovery
case. A dataset of happy paths is how "what does a refunded order look
like?" becomes a production question.

> ⚠️  **Meera is the persona that was missing for eight sprints.** Every
> other identity here is richly populated, which is exactly why nobody had
> seen the product the way a real first user sees it: no roles onboarded, no
> interests, no sessions, no orders, no verified phone. Good fixtures hid
> the empty state the same way the mock sign-in panel hid that real sign-in
> had never worked.
>
> Sign in as `newbie` before shipping any screen.
>
> ⚠️  **`mentor3` exists for the same reason, one class of bug later.**
> Co-teaching was complete — schema, RPC, unit tests — and could not be
> exercised through the UI at all, because the dataset held exactly one
> verified mentor and a co-teaching invitation needs two in the same track.
> Missing fixtures do not read as missing fixtures; they read as a broken
> feature.

> **If a persona 404s or resolves to nobody, run `npm run mock:reset --
> --force` and restart.** `mock-data/*.csv` is written once and never
> overwritten — deliberately, since it is the demo you are about to show
> someone — so fixtures added later are absent until you reset. That has
> looked like a broken feature twice.

---

## How to sign in as one

> ### ⚠️ Corrected 6 Sep 2026 — the one-click panel is not on `/login`
>
> The persona buttons were moved to **`/demo/personas`**, which now requires
> the lower-environment credential (`TEST_LOGIN_USERNAME` +
> `TEST_LOGIN_PASSWORD_SCRYPT`, set with
> `npx tsx scripts/set-lower-env-login.ts <user> <password>`). A row of
> one-click accounts on the public sign-in page, including "Staff admin",
> read as though the product hands out admin access.
>
> **There are no passwords for the personas.** They never had any. Password
> login needs Supabase GoTrue, which does not exist on a local driver, and
> rule 9 forbids us storing passwords. If someone asks for "ravi's password",
> the answer is that there isn't one — use one of the three routes below.
>
> **Three ways in, and only two work for every persona:**
>
> | Route | Works for | Notes |
> |---|---|---|
> | `/demo/personas` | **all** | Identity *switching*, not signing in |
> | `/login/phone` | only a **verified** phone | Real sign-in. **Meera** and **Staff Admin** have no phone; **Sunil** is `phone_verified = false` — those three are `/demo/personas` only |
> | `/signup` | n/a — makes a **new** account | The only route a stranger can use, and the one to test before a release |
>
> Phone numbers are in `docs/LOWER-ENVIRONMENT-TESTING.md`; the OTP prints to
> the terminal running the dev server.

**Offline (`DB_DRIVER=mock`):** the one-click panel is at
[`/demo/personas`](../src/app/demo/personas/page.tsx) behind the owner
credential. Or, unchanged and still the fastest for scripts:

```bash
curl -X POST localhost:3000/api/dev/mock-signin \
  -H 'content-type: application/json' -d '{"as":"admin"}'
```

Valid values for `as`: `learner` · `dual` · `admin` · `learner2` ·
`mentor2` · `learner3` · `newbie` · `mentor3`.

Sign out: `POST /api/auth/signout` (works in both modes).

> `/api/dev/mock-signin` returns **404 when `DB_DRIVER=supabase`**, so it
> cannot be reached on any real deployment. It is gated on the driver, and
> the driver is itself gated: production refuses to boot on the mock.

**On a real deployment:** email magic link → `/auth/callback` → session.
There are no seeded personas; you create real accounts.

---

## The seven

| | Persona | Roles | Lands on | Exists to demonstrate |
|---|---|---|---|---|
| `learner` | **Ravi Learner** | learner | `/discover` | the ordinary case — paid a seat, attended, left a review |
| `dual` | **Anita Qualifier** | learner **+** mentor | `/discover` | one human, two roles. Runs every demo session |
| `admin` | **Staff Admin** | admin | `/admin/verifications` | the internal queues |
| `learner2` | **Priya Sharma** | learner | `/discover` | Hindi UI, a released order, and a chargeback against it |
| `mentor2` | **Vikram Rao** | learner + mentor **pending** | `/discover` | applied and *not yet approved* — the gate |
| `learner3` | **Sunil Verma** | learner | `/discover` | the awkward one: unverified phone, London timezone, a block, a partial refund. Also holds an unpaid **chapter quote** |
| `newbie` | **Meera Nair** | learner (not onboarded) | `/discover` | **the empty account.** Registered two minutes ago and holds nothing — no interests, no sessions, no orders, no phone. What a real first user sees |
| `mentor3` | **Sanjay Iyer** | mentor (verified, BPSC) | `/mentor` | **the second verified mentor.** Co-teaching needs two people verified in the *same* track, and Anita was the only verified mentor in the dataset — so `add_co_mentor` refused every invitation the UI could make and F45 looked broken when it was not. KYC is cleared, because a split release checks it per mentor |

### Sessions worth opening

Not personas, but the states nothing had ever been rendered against:

| Session | State | Exists to demonstrate |
|---|---|---|
| `…0007` | **live right now** | room open, mentor present, chat running with one hidden message, three pulse signals, two of three milestones delivered. Open it as `dual` for the mentor console and as `learner` for the learner view |
| `…0008` | completed **with a recording** | attendee-only playback. `learner` attended and may play it; `learner3` enrolled, never turned up, and may not |
| `…0009` | **chaptered, individually priced** | first chapter free, three paid. `learner3` has a live quote for two of them |

> The live session's attendance is seeded asymmetrically on purpose: Ravi
> and Priya are above the 50% threshold, Sunil is at 180 seconds of 90
> minutes. Closing the room marks the first two present and leaves him
> absent — which is the difference between enrolment and attendance, and
> what decides who gets a certificate.

### Detail

**`learner` — Ravi Learner** · `…0001` · `learner@mock.local`
Phone verified, `Asia/Kolkata`, interested in BPSC, education stage
graduate. Holds a confirmed seat on the free upcoming session, the paid
upcoming session and the completed one. Two orders: one `paid_held`, one
fully `refunded`. Two invoices with a credit note against one.

**`dual` — Anita Qualifier** · `…0002` · `mentor@mock.local`
`canSwitch: true` — the only persona with a role switcher. Verified title
*BPSC 2024 Mains Qualifier*, immutable. Mentor of every demo session.
Rating 4.5 from 2 reviews — **stored but withheld publicly**, because
`get_public_mentor` suppresses the average below 5 ratings. KYC verified,
**but `payouts_held = true`**: there is an open recovery case against her
from a chargeback that landed after release.

> She lands on `/discover`, not `/mentor`, because her stored `active_role`
> is `learner`. That is correct — she *is* a learner — and the role
> switcher is the thing worth exercising. Use it, or go to `/mentor`
> directly.

**`admin` — Staff Admin** · `…0003` · `admin@mock-staff.local`
`isInternal: true`, email on an allowlisted domain. The only persona that
can reach `/admin/*`. **Not** a party to any session, which is what lets it
resolve disputes — an admin who *is* a party gets `SEPARATION_OF_DUTIES`.

**`learner2` — Priya Sharma** · `…0004` · `priya@mock.local`
`preferredLanguage: hi`, class 12, goal *CUET 2027*. Her order is
`released` — and carries the after-release chargeback that opened Anita's
recovery case. A reserved (not confirmed) seat on the paid session.

**`mentor2` — Vikram Rao** · `…0005` · `vikram@mock.local`
Mentor role **pending**, so every mentor page refuses him. No
`verifiedTitle`, `serviceStatus: serving` — a serving government employee,
whose approval needs an explicit conduct acknowledgement. Payout account
KYC pending. Has a payout that **failed twice** and is scheduled for a
third attempt.

**`learner3` — Sunil Verma** · `…0006` · `sunil@mock.local`
**Phone NOT verified** and **timezone `Europe/London`** — the two together
are the reason he exists. Every `<SessionTime>` renders differently for
him, which is how you check the dual-timezone display without changing
your own clock. Has a block against Vikram, sits on a waitlist, and holds
a partially refunded order.

---

## Pages — measured

`OK` = the page rendered its content. `GATED` = it rendered its
access-required state.

| Page | learner | dual | admin | mentor2 |
|---|---|---|---|---|
| `/discover` | OK | OK | OK | OK |
| `/campaigns/new` | OK | OK | OK | OK |
| `/settings/phone` | OK | OK | OK | OK |
| `/settings/notifications` | OK | OK | OK | OK |
| `/mentor/verify` | OK | OK | OK | OK |
| `/mentor` | GATED | **OK** | GATED | GATED |
| `/mentor/links` | GATED | **OK** | GATED | GATED |
| `/mentor/sessions/new` | GATED | **OK** | GATED | GATED |
| `/admin/verifications` | GATED | GATED | **OK** | GATED |
| `/admin/flags` | GATED | GATED | **OK** | GATED |
| `/admin/profile-links` | GATED | GATED | **OK** | GATED |

Two things this table is worth reading for:

- **`mentor2` is GATED on every mentor page.** A *pending* role is not an
  active one. That is the verification gate doing its job.
- **`/mentor/verify` is open to everyone**, deliberately — it is where you
  apply. Gating the application behind the role it grants would be a
  closed loop.

### Public, no sign-in needed

`/` · `/login` · `/mentors/[id]` (404s unless the mentor is active and
verified) · `/invite/[token]` · `/sessions/[id]` · `/campaigns/[id]`

---

## Endpoints — measured

Every admin endpoint against a **learner** session:

| Endpoint | learner | Note |
|---|---|---|
| `GET /api/admin/flags` | **403** | |
| `PATCH /api/admin/flags` | **403** | the mutation, refused too |
| `GET /api/admin/profile-links` | **403** | |
| `GET /api/admin/disputes` | **403** | |
| `GET /api/admin/chargebacks` | **403** | |
| `GET /api/admin/reconciliation` | **403** | |

And unauthenticated, everything returns **401 `UNAUTHENTICATED`** — never a
500. That distinction matters: 401 tells the UI to show a login prompt, 403
tells it to show access-denied.

### What each persona is for, by endpoint

| Persona | Exercise |
|---|---|
| `learner` | `/api/sessions/[id]/enrol`, `/api/payments/checkout`, `/api/sessions/[id]/rating`, `/api/disputes` |
| `dual` | `/api/sessions` (create), `/api/sessions/[id]/attendance`, `/api/sessions/[id]/milestones`, `/api/payments/payouts` (GET), `/api/roles/switch` |
| `admin` | every `/api/admin/*`, `/api/verify/review`, `/api/safety/reports/resolve` |
| `learner2` | pooled campaigns, invites, the chargeback path |
| `mentor2` | `/api/verify` + `/api/verify/upload` — the application, and the refusals that follow it |
| `learner3` | `/api/auth/otp/send` + `/verify` (his phone is unverified), `/api/sessions/[id]/waitlist`, `/api/safety/blocks` |

---

## What these personas do **not** cover

Named here rather than left to be discovered. All three are Sprint 6 gaps:

- **A payer who is not the learner.** In Indian exam prep a parent usually
  pays. Every order here has payer = learner.
- **A scoped admin.** `admin_profiles.scopes` exists and nothing enforces
  it, so `admin` can do everything. There is no "verification only" or
  "finance only" persona because the concept is not implemented.
- **An anonymous visitor mid-flow.** Reachable, but not a seeded identity.

---

## Refreshing the dataset

The seed runs **only on a first install** — after that `mock-data/*.csv`
wins, which is the point of persisting it. Two consequences:

- Config tables (`feature_flags`, `verticals`, `tax_rates`,
  `dispute_settings`, `tax_identity`, `policy_versions`) are **topped up**
  on every load, so a flag added by a new migration appears without you
  doing anything.
- Data tables are **not**. If a migration adds a column to a data table,
  existing rows read it as null.

So after pulling changes that add fixtures:

```bash
rm -rf mock-data     # Remove-Item -Recurse mock-data
npm run dev
```

To poke at the data without risking the set you have been curating, point
the app somewhere else — the same switch the test suite uses:

```bash
MOCK_DATA_DIR=.scratch-mock-data npm run dev
```
