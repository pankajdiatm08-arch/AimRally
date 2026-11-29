# Refunds — every scenario, and where each one is answered

The goal stated for this work: a refund system a real market would accept.
That means the interesting cases are enumerated somewhere a person can audit,
not discovered one support ticket at a time.

**Status column is measured, not aspirational.** `built` means there is a
code path and a test; `db only` means the SQL exists with no app path;
`not built` means exactly that.

---

## 1. Who may start a refund

| Initiator | Scope | Reason bar | Status |
|---|---|---|---|
| **Payer / learner** | their own order | 3 chars | built — 4 unrelated personas measured at 403, anonymous 401 |
| **Platform staff** | any order | 3 chars | built |
| **Mentor** | their own class only | **10 chars** | **157** — the learner reads the reason, so the bar is higher |
| **Institution** | a class attached to their cohort, for a learner on their roster | **10 chars** | **157** — all three conditions, not any of them |
| **Automatic (non-delivery)** | swept | n/a | built — `enableAutoRefunds` is a guardrail and cannot be switched off |

A mentor or institution refund is **additional**, never a settlement:
`compute_refund` quotes against the remaining balance, so a partial goodwill
refund composes with a later policy claim instead of capping it. That is why
no minimum amount is imposed — a token refund cannot make an order look
settled.

## 2. Whose terms apply

Precedence, narrowest wins, and **nothing is retroactive**:

1. `order_refund_policy` — what this learner agreed to at checkout.
   **Immutable**, enforced by a trigger raising `POLICY_FROZEN`. Not the
   mentor, not an admin, not us.
2. `session_refund_policy` — what the class is sold under going forward.
3. `institution_refund_policy` — **157.** Which tiers a class may be sold
   under to reach this institution's students. Applies when a class is
   attached to a cohort; never revises an existing order.
4. `user_policy_overrides` — one mentor restricted to a subset (a new mentor
   capped at Flexible; a mentor with complaints forced to Flexible).
5. `refund_policy_settings` — the platform default and the tiers that exist
   at all.

An institution may **narrow** the platform's list and never widen it —
otherwise a college could offer a tier the platform has withdrawn.

## 3. Situations and what each owes

Computed by `compute_refund` from the frozen policy row, in integer paise.

| Situation | Owed | Status |
|---|---|---|
| Learner cancels, far out | `refund_bps_far` | built |
| Learner cancels, mid window | `refund_bps_mid` | built |
| Learner cancels, near | `refund_bps_near` | built |
| Learner no-show | `refund_bps_no_show` | built |
| **Mentor cancels** | `non_delivery_bps` — full on every shipped tier | built |
| **Mentor no-show** | full | built, swept automatically |
| **Class not held** | full | built, swept automatically |
| Mentor goodwill, above policy | any amount up to the balance | **157** |
| Institution goodwill | any amount up to the balance | **157** |
| Partial, then a later policy claim | quoted on the remaining balance | built |
| Over-refund attempt | refused | built |
| Already fully refunded | `CONFLICT` | built — measured |
| Order not in `paid_held` / `partially_refunded` | `CONFLICT` | built |

## 4. Things that must never happen

| Rule | Where it lives |
|---|---|
| Money never lands in a platform account | the aggregator holds and splits; rule 10, regulatory |
| A refund is never double-written on a double click | `queue_refund_intent_internal` takes an idempotency key |
| Refund amounts are integer paise | `amount_paise integer check (> 0)`; rule 1 |
| A refund survives payments being switched off | `enableRefunds` alone gates it — blocking refunds during an incident would trap a learner's money. See the header of `payments/service.ts` |
| Every refund writes an audit row | rule 6; `initiated_as` records the authority, not just the clicker |
| A dry-run refund id is well-formed | `record_refund_gateway_result` rejects anything but `^rfnd_` |

## 5. Not built, and honest about it

| Gap | Why it matters | Note |
|---|---|---|
| **Institution refund UI** | 157 gives the functions; a college cannot yet reach them from a screen | an API with no screen is not a shipped feature |
| **Mentor refund UI** | same | |
| **`enableRefundTermsAtCreation`** | a mentor cannot choose refund terms while publishing | flagged `beta`, badged "not built yet" — accurate |
| **Fee treatment on goodwill refunds** | should a mentor's voluntary refund claw back the platform fee? | `fee_refund_policy` (032) exists; commission is 0% today so nothing is at stake yet, but this needs a decision before it is |
| **Institution-level refund reporting** | a college cannot see what its cohort was refunded | |
| **No migration has ever run against real Postgres** | every rule above is an intention until it does | the standing gate on all of it |
