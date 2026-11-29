# External audit register — 29 Sep 2026

Five review documents arrived in 24 hours: a code/UX/commercial audit, a
UI-distinctiveness audit, a copy audit, a cards/badges/widgets audit, and a
flag-consistency audit.

Every claim below was **checked against the tree** before being accepted.
Three turned out to be wrong, and one of those had a user-facing conclusion
built on top of it — so "verified" in this document means a file was read, a
script was run, or a value was selected from a database, not that a reviewer
asserted it.

---

## The framing correction that matters most

Four of the six payment/exam defects were presented as the product's biggest
problem. They are **real code defects** — all six confirmed by reading the
source — but **none is reachable by a user today**:

| Surface | Gating flag | State |
|---|---|---|
| `sessions/[id]/checkout` | `enablePayments` | `rollout='none'` |
| `series/[id]/checkout` | `enablePayments` | `rollout='none'` |
| `ExamRunner` | `enableAssessments` | `rollout='none'` |

The reviewer could not see this: dependency installation failed in their
environment, so they executed component code with stubs rather than running
the app. That method finds real bugs and cannot see reachability.

**So these were launch blockers, not live incidents** — and they are now
fixed, which is the right order regardless: they become live the moment
`enablePayments` flips, and that flip is the revenue decision.

---

## Fixed and verified

| # | Finding | Evidence it is fixed |
|---|---|---|
| 1 | Profile banner contrast **3.12:1**, below AA for 14px semibold | now `text-urgent-foreground`: **4.80:1** light, **7.68:1** dark. Token pair already existed and was already used by `.chip-urgent` |
| 2 | `release:check` failed at step 1 — `@next/env` and `eslint-config-next` at 15.5.24 against Next 15.5.26 | both aligned to 15.5.26; `verify:framework` prints "✓ Next.js security baseline satisfied (15.5.26)" |
| 3 | Gateway script loader **cached a rejected promise** — one flaky moment killed checkout for the session | `razorpayClient.test.ts`, 6 tests. **Mutation-verified**: 2 fail against the old code, 4 pass in both |
| 4 | Checkout left `busy=true` on two early returns — Pay button dead after the error inviting a retry | `handedOff` flag; every exit resets unless a sheet legitimately owns it |
| 5 | A throw in the confirm call after **bank success** stalled the sheet with no message | wrapped; copy says the payment went through, do not pay again, never offers a retry |
| 6 | Series checkout `void`-discarded the SDK promise — `await` hung forever, `finally` never ran | `.catch()` resolves the outcome; the loop stops cleanly |
| 7 | Series produced **"payment went through … Nothing has been charged."** | extracted to `seriesStopMessage`; 15 tests, the invariant asserted across every outcome shape |
| 8 | Exam submit had **no `catch`** — a dropped connection left the guard set, so the second press made no request and showed nothing | catch added; guard released for a candidate submit, held for an expired one |
| 9 | App icon: "M" glyph, `aria-label="MentorPool"`, `#4338ca` | brand mark, `LearnRelay`, `#4c40d4` (the real `--primary`) |
| 10 | Insider vocabulary on real screens — "Campaign waiting room", "Share this campaign", "Copy campaign link", "abandonment flag" ×4, "clearer terms convert better" | all reworded |
| 11 | Mechanism-explaining landing copy — "written once and never quietly changed", "not by this platform" | replaced with the guarantee, not the trigger |
| 12 | Three slogans, after a "no slogans" decision | partner-home slogan replaced by the mentor's verified title; `brand.slogan` guarded at all 3 surfaces so empty is a supported setting |
| 13 | No gate on any of the above | `check-user-facing-copy.mjs` extended: `campaign`, `abandonment flag`, `tranche`, `escrow`, `converts better`, `conversion rate`. **It immediately found 3 leaks I had missed** |

Green after all of it: typecheck 0, lint 0, **126 test files / 1,789 tests**
(up from 124 / 1,768 — 21 new).

---

## Claims that did not survive checking

| Claim | What is actually true |
|---|---|
| `enableWiderNetworkResults` is **"mock on / production off"**, so the empty-state CTA leads nowhere | **False.** Migration 198 sets `rollout='all'`, all audiences on, and raises an exception if it did not take. The reviewer was reading `insert` statements; 196 seeds it off and 198 turns it on. A user-facing conclusion was built on this |
| Payment and exam defects are the product's biggest live problem | Real defects, **unreachable today** — see the framing note above |
| `enablePlatformFee=false` means monetisation is broken | **Deliberate.** The flag's own description says it stages a rate for review before it charges anyone. A pending business decision, not a defect |

The first is the one worth remembering: **a flag's final state is not readable
from its `insert`.** `sync_flag_rollout` derives `enabled` and discards what
you wrote, and later migrations update earlier rows. That is why
`verify:flag-parity` below boots the migrations instead of parsing them.

---

## Found, verified, NOT fixed — and why

### Needs your decision

| Finding | Why it is yours |
|---|---|
| **Colour direction** — 96.5% of saturated pixels in the 240–270° band (Tailwind default indigo) | The audit recommending it says explicitly: *"Do NOT pick one yourself."* It ties to the product name, still unsettled |
| **Card / badge redesign** — inverted hierarchy, decorative blob as the largest element, `Free` and `You're in` both green | Depends on the semantic colour system, which depends on the colour decision |
| **`brand.slogan` removal** | Operator-configurable with an admin UI and 4 consumers. I made empty a *supported* setting; deleting the field is a product call |

### Real work, not yet done

| Finding | Status |
|---|---|
| **6 flags ON in production, OFF in the mock** — `enablePartnerRefundRuleSetting`, `enableIdleSessionTimeout`, `enableMentorReconfirmation`, `enableSingleDeviceLiveJoin`, `enableStandingPoolRequests`, `enableQuickMatch` | **New verifier `npm run verify:flag-parity`.** These are live for users and exercised by no test, journey, screenshot or monkey run. Fixing means editing seed data every test reads — deliberate change, own blast radius |
| 31 audience divergences between mock and database | same verifier; `null` inherits the master, so they resolve differently whenever the master is off |
| **Screenshots cannot prove layout** — `shoot-screens.mjs` injects `*, *::before, *::after { position: static !important }` | Confirmed at the stated lines. The repo already patched the `sr-only` consequence; the broader one (absolute/fixed decorative layers collapsing into flow) is unaddressed. **The "huge blank hero" in the screenshots is likely this, not a real defect** |
| No **public privacy notice** — footer "Privacy" → `/settings/privacy` → sign-in wall | Confirmed. Needs a new public page |
| Orders page promises *"will move to Held once it lands"* with **no polling, subscription or refresh** | Confirmed by reading every file under `src/app/orders` |
| `brand.logoPath` accepted, validated, tested — **never rendered** | Confirmed: 6 references, zero render consumers |
| Touch targets 36×36 / 40px / ~24×24 | Not yet measured myself |
| Exam confirm modal: `aria-modal` with no focus trap, initial focus, restore or Escape | Not yet verified myself |
| Sentry logs "SDK not installed" with `SENTRY_DSN` set | Not yet verified myself |

---

## Standing limits

- **Razorpay Route is not enabled** (`/v2/accounts` → 404). Rule 10 is
  implemented entirely through Route transfers, so the payout path stays
  unverifiable. Account-level action, and **test keys are fine** — going live
  would not enable Route.
- **Next 16 is reverted.** It clears the last two production advisories and
  passes typecheck, lint, build and all unit tests, but journeys drop
  64/1 → 44/16/5 with client components never hydrating. Reproduced warm and
  under webpack. Needs its own migration.
- **No load or soak testing** against Supabase.
