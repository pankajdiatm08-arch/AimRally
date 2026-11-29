# Runbook

What to do when something breaks, written before it does.

Each entry: **symptom · diagnosis · action · who to tell.** Nothing here
assumes you remember how the system works — you will be reading this at
11pm.

**Two standing rules.**

1. **Never edit money rows by hand.** Every correction has an RPC with an
   audit trail. A manual `update payment_orders` is invisible to
   reconciliation and to the next person.
2. **The kill switch is `enablePayments` → "Off for everyone"
   (`rollout = 'none'`)** at `/admin/flags` — not merely the master toggle:
   under a `listed` rollout a per-user override is evaluated before the
   master, so named people would stay on. New charges stop within about
   5 seconds per server (the config cache is 5 s) plus the learner's next
   page load, without a deploy. It does not unwind anything already taken.

---

## 1. A webhook arrives for an order we do not have

**Symptom.** `payment_events` rows with `error = 'no matching order'`.

**Diagnosis.** Either the aggregator is sending events for another
integration, or our order creation failed after their order was made.
Check whether `gateway_order_id` exists in `payment_orders` at all.

**Action.** Nothing automatic. The event is already recorded, which is the
important part — `record_payment_event` stores it and marks the error
rather than dropping it. If the learner is out of pocket, refund from the
aggregator dashboard and record it through the refund flow so a credit
note is issued.

**Do not** create a matching order by hand to make the webhook process.
That fabricates a purchase nobody made.

**Tell:** the learner, same day, if money left their account.

---

## 2. The gateway is down at capture

**Symptom.** Checkout returns 5xx from the provider; learners report
payment failing.

**Diagnosis.** `GET /api/health` will be fine — it does not touch the
gateway. Check the provider's status page.

**Action.** Set `enablePayments` to **Off for everyone** (`rollout = 'none'`, see rule 2). Checkout then returns
`403 FEATURE_DISABLED` with a clear message instead of an opaque gateway
error. Free sessions keep running.

**Tell:** nobody outside, unless it lasts more than an hour. Then a notice
on `/discover`.

---

## 3. A payout fails after release

**Symptom.** A `payouts` row with `status = 'failed'`.

**Diagnosis.** Almost always the mentor's linked account: closed, or KYC
lapsed at the gateway. `failure_reason` carries the provider's text.

**Action.** Nothing urgent. The retry schedule is 1h, 6h, 24h and the
amount **stays attributable to that mentor** — it is not lost. After the
final attempt `next_retry_at` becomes null and the payout appears in the
admin queue flagged `exhausted`. Ask the mentor to re-check their payout
details, then re-run the batch.

**Tell:** the mentor. They are already notified automatically, but a human
message after the second failure is worth it.

---

## 4. A chargeback arrives AFTER we released the money

**The expensive one.**

**Symptom.** A `chargebacks` row with `after_release = true`, and a
`recovery_cases` row against the mentor.

**Diagnosis.** A learner disputed with their bank rather than with us. The
money has already gone to the mentor, so somebody is out of pocket and
right now it is the platform.

**Action.**
1. The evidence was assembled automatically at intake — attendance,
   session state, materials delivered, declared vs completed milestones.
   Read it before doing anything.
2. If delivery is clearly evidenced, submit representment from the admin
   queue. Most banks decide in 30–75 days.
3. The mentor's payouts are **held automatically** while the recovery case
   is open. Do not unhold them manually; close the case with an outcome
   and the hold lifts on its own.
4. Outcomes are `recovered` (the mentor repaid), `written_off` (we absorb
   it) or `waived` (we choose not to pursue). All three require a note and
   are audited.

**Tell:** the mentor, immediately and personally. They are notified
automatically, but a payout hold arriving by SMS with no human behind it
is how you lose a good mentor.

---

## 5. A reconciliation discrepancy older than 48 hours

**Symptom.** An escalated row in the admin queue.

**Diagnosis.** Our ledger and the aggregator's disagree. The four kinds
each mean something different — the queue shows a plain-language headline
and a suggested action for every one.

**Action.** Depends on the kind:

| Kind | What it means | What to do |
|---|---|---|
| `missed_webhook` | They captured; we never heard | Replay the webhook. **Do not** mark it paid by hand — the seat and invoice will not follow. |
| `phantom_order` | We think it settled; they have no record | Confirm at the aggregator first. This is the one where a wrong correction costs real money. |
| `amount_mismatch` | The amounts differ | Usually a partial capture or currency conversion. Anything else, phone them. |
| `unrecorded_refund` | They refunded more than we recorded | Record it through the refund flow so the learner gets a credit note. |

**The reconciliation job never changes money state.** Every correction is
a deliberate act with a reason, and the reason is what the next person
reads.

**Tell:** nobody outside, unless a learner or mentor is affected.

---

## 6. A mentor no-show with learners waiting

**Symptom.** A session in `mentor_no_show`.

**Diagnosis.** The sweep detected it: past the grace window, the mentor
never joined, and at least one learner did.

**Action.** **The refunds have already fired.** Since migration 027 the
sweep refunds every held order on the session in full, reason
`non_delivery`, without waiting for anyone. Verify that happened —
`payment_orders` for that session should be `refunded`.

An abandonment flag is on the mentor's profile and is shown publicly. If
they contest it (`no_show_contest`), an admin with the `finance` scope can
move the session to `completed`, which is the only route out of that state.

**Tell:** the learners — automatic. The mentor — worth a human
conversation before the flag becomes a pattern.

---

## 7. The flag store is unreachable

**Symptom.** Features silently unavailable; `degraded: true` in
`/api/config`.

**Diagnosis.** `getConfig()` could not read Postgres and **failed closed**.
Every flag resolves false.

**Action.** This is the designed behaviour, not a bug — a feature that
cannot prove it is enabled stays off. Fix the database connection. Note
the one exception: `enableRefundPolicies` off means every session is
*Flexible*, the most generous terms, because failing closed on a rule
about withholding money would mean withholding it.

**Tell:** nobody. It self-resolves within about 5 seconds of the database
returning (the config cache is 5 s — `CACHE_MS` in `src/lib/config/flags.ts`).

**⚠️ Locally, this presents as "the entire app is down", not as degraded
features.** On `DB_DRIVER=pglite` a database that fails to boot makes
`GET /` itself answer 500, because failing closed happens *before* anything
renders. If you see `[flags] store unreachable` on every route, the database
never came up — check `serverExternalPackages` in `next.config.mjs` first.
Bundling PGlite turns its extension tarballs into static asset URLs it
cannot read, and both Turbopack and webpack do it, so `dev:webpack` is not a
workaround. Use `npm run dev:pglite`.

---

## 7b. A flag is ON in the console but a user still cannot see the feature

**Symptom.** `/admin/flags` shows the flag enabled. The learner (or mentor,
or a signed-out visitor) still gets a 404 or an empty surface.

**Diagnosis.** **A flag has four switches, not one.** `feature_flags`
carries `enabled` plus `learner_enabled`, `mentor_enabled` and
`anonymous_enabled`, and `/api/config` resolves what a caller sees by
combining them. The master being on is necessary and not sufficient: an
audience pinned to an explicit `false` stays off for everybody in it.
`enableCohorts.learner_enabled` is `false` by design (migration 037) — it is
a partner and staff surface today.

**Action.** Check the audience pins on the row, not just the master toggle:

```sql
select key, enabled, learner_enabled, mentor_enabled, anonymous_enabled
  from public.feature_flags where key = '<theFlag>';
```

`null` means "inherit the master" and is the normal state. An explicit
`false` is a product decision — confirm it is meant to change before you
change it, then set it through the console's per-audience control (which
audits the change) rather than by SQL.

Also check `parent_key`: since migration 160 a child flag under an OFF
parent stores `true` and resolves `false`. The stored value is not the
answer; `/api/config` is.

**Check `rollout` too, and check it FIRST.** Since migration 125 the real
switch is `rollout` (`none` | `listed` | `all`) and **`enabled` is derived
from it by a trigger.** `rollout = 'none'` is the kill switch and is
evaluated *before* the audience columns, so a row reading
`anonymous_enabled = true` under `rollout = 'none'` is off for everyone —
that combination is legitimate pre-staging ("public the moment it launches"),
not a bug.

**Tell:** whoever asked, with which switch was closed. "The flag is on but
not for learners" is a different answer from "the flag is off", and the
distinction is usually the whole question.

---

## 7c. The product name, logo or colours are wrong in production

**Symptom.** The header shows the wrong brand, or a palette change has made
text unreadable. Reported after somebody used `/admin/branding` (177/178).

**Diagnosis.** Brand text and four theme tokens are runtime configuration in
`runtime_branding`, gated by `enableRuntimeBranding`. There is no deploy to
roll back — and no need for one.

**Action, fastest first.**

1. **Switch `enableRuntimeBranding` to `rollout = 'none'` in `/admin/flags`.**
   This is the whole undo. The flag gates the *read*, not the write, so every
   surface reverts to the compiled brand within ~5s plus one navigation, and
   the operator's stored values are untouched for when they want to try again.
2. If a single field is wrong, fix that field: `/admin/branding` → the field →
   **Use built-in**, which deletes the row rather than storing an empty
   string. Every change needs a reason and writes an `audit_log` row with
   `action = 'branding.updated'` carrying the before and after values, so
   `select * from audit_log where action = 'branding.updated' order by
   created_at desc` tells you who changed what.

**Two things that are working as intended, not faults.**

- **A change does not reach an already-open tab.** There is no push. Allow
  ~5s plus a navigation; on multi-instance production other instances carry
  the old value until their own 5s TTL lapses.
- **Colours apply to light mode only.** Dark mode keeps its own hand-tuned
  palette on purpose — `.dark` and `:root` have equal CSS specificity, so
  overriding both would put a light background token under light text.

**What cannot happen, so do not look for it.** Arbitrary CSS or a remote logo
URL: `theme.*` accepts only `H S% L%` (a CHECK constraint plus application
re-validation, because these values reach a `<style>` element) and
`brand.logoPath` is a storage path with no scheme and no traversal.

---

## 8. A migration fails halfway on production

**Symptom.** `npm run migrate -- --env prod` errors partway.

**Diagnosis.** Read which file. `schema_migrations` records what applied;
anything after the failure did not.

**Action.**
1. **Do not edit the failed migration.** The runner refuses an edited file
   that has already been applied, and rightly.
2. Fix forward: write the next numbered migration to correct the state.
3. If the failure left a partial transaction, Postgres already rolled that
   file back — migrations run one statement batch at a time.
4. Re-run. Applied files are skipped by checksum.

**This should never be the first time you have seen it.** Migrations go to
QA first, always.

**Tell:** nobody, if the app is still serving. If it is not, a status
notice.

---

## 9. Restore from backup

**Symptom.** Data loss, corruption, or a bad manual change.

**Diagnosis.** Establish the last known-good time before touching
anything.

**Action.** Supabase point-in-time recovery, from the dashboard, to a
**new project** rather than over the top of the existing one. Point QA at
the restored project, verify, then cut over.

**On the free tier there is no PITR and no Supabase backup at all.** The
backup is the latest `backups/<env>-<stamp>/` folder from
`npm run backup:db`: migrate a new project, then
`npm run restore:db -- --from <folder> --url-env <VAR> --dry-run`, then
without `--dry-run`. Full procedure and its refusals: `docs/BACKUPS.md`.
After restoring, re-apply every account deletion completed since the
backup's timestamp.

> ⚠️ **UNTESTED AS OF THIS WRITING.** No restore drill has been performed
> and the plan may not include PITR. An untested backup is a hope, not a
> backup. This entry is a plan, not a procedure, and it stays marked that
> way until somebody has actually done it once.

**Tell:** everyone, immediately, if data was lost.

---

## 9b. A learner says "it says my number has no account" (6 Sep 2026)

**Symptom.** Someone reports that `/login/phone` refuses their number with
*"That number does not have an account yet."*

**This is correct behaviour, not an outage.** Phone OTP signs you in; it
never creates an account. Until 6 Sep 2026 it did the opposite — any
unrecognised number was silently turned into an account with `username: null`
— which is where every findable-by-nobody profile came from. See the locked
note in `CLAUDE.md`; do not "restore" it.

**Action.**
- Point them at **`/signup`**. Their number will work there, and afterwards
  `/login/phone` works for them permanently.
- If they insist they already have an account, check
  `profiles.phone_verified` for that number. Sign-in requires a **verified**
  phone (mirroring migration 041), so a row with `phone_verified = false`
  will be refused. That is the `9b`→`10` case: use recovery, not a manual
  flag flip.

**What NOT to do.** Do not set `phone_verified = true` by hand to unblock
somebody. That column is the only evidence the number was ever proven, and
`verify_phone_otp` (013) is the sole legitimate writer.

## 9c. A learner cannot start a payment ("Could not start the payment")

**Symptom.** `POST /api/payments/checkout` answers **500**.

**First diagnosis — check the log for SQLSTATE `23502`.** From migration 024
until **175**, `create_payment_order` did not set the NOT NULL
`payer_user_id`, so *every newly created order* raised
`null value in column "payer_user_id" … violates not-null constraint`. If
production is on a migration between 024 and 174, **the ordinary buy path
cannot create an order at all** and the fix is to apply 175.

**Why it was invisible:** the seeded dataset already had an order for the
session the tests use, so the function always took its idempotent "asking
twice returns the same order" branch and the INSERT never ran. The mock
driver set the column correctly, so all 1197 unit tests passed throughout.

**Second diagnosis.** If the SQLSTATE is not `23502`, check
`enablePayments` — including its **audience** switches, not just the master
(see `7b`).

## 10. Somebody cannot get into their account

**Symptom.** "I've lost access to my email."

**Diagnosis.** Check whether their phone is verified —
`profiles.phone_verified`.

**Action.**
- **Phone verified:** point them at the recovery flow. It is self-service
  and needs no admin.
- **Neither email nor phone:** admin recovery, which needs the `platform`
  scope and at least 20 characters describing the identity evidence you
  actually checked. "Verified" is not evidence. Write down what you saw.
- **An admin account:** refused outright, by design. Handing an admin
  account to a new email on one person's say-so is a full platform
  takeover, and it is exactly the shape a social-engineering attempt
  takes. Escalate to the founder.

**Tell:** nobody. Every recovery is audited with the approving admin named.

---

## Quick reference

```bash
npm run preflight -- --env prod   # what is real vs mock, before deploying
npm run verify:migrations         # structural check, no DB needed
npm run migrate -- --env qa       # QA first. Always.
```

| Thing | Where |
|---|---|
| Kill switch for new charges | `/admin/flags` → `enablePayments` → **Off for everyone** (`rollout = 'none'`) |
| Everything waiting on a human | `/admin/queue` |
| What actually happened | `audit_log`, append-only |
| Who has which admin scope | `/api/admin/scopes` |
