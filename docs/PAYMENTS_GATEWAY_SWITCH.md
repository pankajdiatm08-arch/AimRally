# Switching payment gateway (Razorpay → Cashfree)

Razorpay is the live gateway and stays that way until someone decides otherwise. This file is the checklist for moving to Cashfree if cost or terms make it worth doing. It lists everything in the codebase that assumes Razorpay, so the switch is a list to work through rather than a search.

> **Nothing about Cashfree's API in this file has been verified.** The Cashfree notes come from memory of their public docs and say what needs checking, not what is true. Read the current docs at https://www.cashfree.com/docs/ before implementing anything.

---

## 1. The switch itself

| Variable | Values | Effect |
|---|---|---|
| `PAYMENTS_DRY_RUN` | `true` / `false` | `true` uses the mock aggregator **whatever gateway is named**. Unchanged. |
| `PAYMENTS_GATEWAY` | unset (= `razorpay`), `razorpay`, `cashfree` | Picks the live adapter when dry run is off. |
| `CASHFREE_APP_ID`, `CASHFREE_SECRET_KEY`, `CASHFREE_ENV` | placeholders | We chose these names; they haven't been checked against Cashfree's docs. Nothing reads them for money yet. |

How it behaves today, all enforced in code and covered by tests:

- **Unset or blank means Razorpay**, so existing deploys behave exactly as before.
- **Any unrecognised value refuses to start a payment, in dry run too.** It is never treated as Razorpay. A typo should fail in QA, not on the first real checkout. `payments()` throws `PaymentGatewayNotConfiguredError` (code `PAYMENTS_NOT_CONFIGURED`, so a 503 with the "Nothing has been charged" copy), and `paymentsReadiness()` reports it without throwing, so `/admin/flags` keeps working.
- **`cashfree` is a placeholder** (`src/lib/payments/cashfree.ts`). Every money method rejects with `PaymentGatewayNotConfiguredError`, and `verifyWebhook` never returns valid. Readiness reports the gateway as **not ready**, so `startCheckout` and `startSeriesCheckout` refuse *before* an order row exists, and the admin console says why.
- **`mock` cannot be named.** Only `PAYMENTS_DRY_RUN` picks the mock.

Code: `src/lib/payments/provider.ts` (`parseGateway`, `configuredGateway`, `PaymentGatewayNotConfiguredError`), `src/lib/payments/index.ts` (`selectProvider`, `payments`, the typed `LOADERS` table), `src/lib/payments/readiness.ts` (`GATEWAY_ENV`, `refusesCheckout`), `scripts/preflight.mjs` (the Payments row).

**To make Cashfree selectable for real:** implement `cashfree.ts`, then set `implemented: true` for `cashfree` in `GATEWAY_ENV` in `readiness.ts`. If you forget the flip, checkout keeps refusing, so the mistake fails closed.

---

## 2. Inventory: everything outside the adapter that assumes Razorpay

Legend: **[code]** an application change · **[migration needed]** a schema or SQL-function change. Not written; it goes through `migration-author` and runs on QA first. · **[ops]** configuration or dashboard work · **[copy]** user-visible wording.

### 2.1 Blockers: a Cashfree payment cannot complete until these change

- [ ] **[code] Provider interface: the webhook signature needs a timestamp.** `PaymentProvider.verifyWebhook(rawBody, signature)` carries one header value. Cashfree, as far as we know, signs `timestamp + body` and sends the timestamp separately (`x-webhook-timestamp`). Change the signature, the route and both existing adapters together.
- [ ] **[code] Provider interface: `CreatedOrder` hands the browser a `publicKey` and an order id.** Cashfree's browser SDK opens a `payment_session_id` instead. Add a gateway-neutral handoff field.
- [ ] **[code] Provider interface: `refund` receives the captured *payment* id.** Cashfree refunds are keyed by *order*. Pass both, or look the order up in the adapter.
- [ ] **[code] Money units.** Razorpay takes paise, so no conversion exists anywhere today. Cashfree amounts are rupee decimals. Convert only inside the adapter, with integer arithmetic both ways (rule 1).
- [ ] **[code] `src/app/api/payments/webhook/route.ts`** reads `x-razorpay-signature`, falling back to `x-webhook-signature`, and passes only that value. Pass the timestamp too. Better still, split into one route per gateway (see §3).
- [ ] **[code] `src/lib/payments/service.ts` → `handleWebhook`** acts on Razorpay event names: `payment.captured` / `order.paid` (invoice, notifications) and `refund.processed`. The Cashfree adapter's verdict must translate into this vocabulary.
- [ ] **[migration needed] `record_payment_event` (latest definition: `supabase/migrations/188_a_seat_is_taken_by_paying.sql`)**:
  - reads the payment id from Razorpay's JSON paths `{payload,payment,entity,id}` / `{payload,refund,entity,payment_id}` and the refund id from `{payload,refund,entity,id}`;
  - **refuses any payment id not matching `^pay_[A-Za-z0-9]+$`** on capture;
  - switches on Razorpay event names (`payment.captured`, `order.paid`, `payment.failed`, `refund.processed`, `refund.failed`, `refund.created`).

  Accept the payment and refund ids, plus the gateway, as explicit parameters from the verdict, and make the id check per-gateway. Don't rebuild a Razorpay-shaped payload to satisfy it: the payload column is the audit record of what the gateway actually sent. The mock mirrors this in `src/lib/db/mock/rpc.ts` (`startsWith("pay_")` in the payment-event handler) and must change with it.
- [ ] **[migration needed] `record_refund_gateway_result` (latest: `138_refund_submission_recovery.sql`)** refuses any refund id not matching `^rfnd_[A-Za-z0-9]+$`. Mock: `src/lib/db/mock/rpc.ts`, same regex. The mock provider's `rfnd_mock…` prefix exists only to satisfy this check (see the note in `provider.ts`).
- [ ] **[code] `src/app/api/payments/confirm/route.ts`** imports `verifyRazorpayCheckoutSignature` from `razorpay.ts` and validates with `confirmRazorpayPaymentSchema` (`src/lib/api/validation.ts`: `^order_`, `^pay_`, 64-hex signature). A Cashfree id fails validation, so this returns 400. It never moves money (the webhook does), so it is safe, but the browser handoff needs a per-gateway path.
- [ ] **[code] Browser checkout: `src/components/payments/razorpayClient.ts`** loads `https://checkout.razorpay.com/v1/checkout.js` and maps Razorpay's `razorpay_*` callback fields. Its three callers call `openRazorpayCheckout` directly:
  - `src/app/sessions/[id]/checkout/CheckoutButton.tsx`
  - `src/app/series/[id]/checkout/SeriesCheckoutButton.tsx`
  - `src/app/sessions/[id]/seats/SeatPicker.tsx` (also checks for `.razorpay-container` in the DOM)

  Add a Cashfree client with the same three exits (success, dismiss, failure), and pick it from a `gateway` field the server returns. `SandboxCheckoutSheet` already mirrors those three exits.
- [ ] **[code] `publicKey` read straight from `RAZORPAY_KEY_ID`** outside the adapter, in `src/lib/payments/service.ts` (`startCheckout` for an already-bound order, `startSeriesCheckout`) and `src/lib/payments/seats.ts` (`buySeats`, `payForSomeoneElse`). Return whatever the adapter produced.
- [ ] **[ops] CSP in `next.config.mjs` → `headers()`.** `script-src`, `connect-src` and `frame-src` allow only `*.razorpay.com`. Add the Cashfree SDK and API hosts from their docs. Ideally derive them from `PAYMENTS_GATEWAY` the way the RealtimeKit origins are derived. This wasn't done now on purpose: editing `next.config.mjs` restarts every running dev server, and the Cashfree hosts are unverified.

### 2.2 Payouts (Easy Split instead of Route)

- [ ] **[migration needed] `payout_onboarding_requests.provider`** has `check (provider = 'razorpay')`, and `gateway_account_ref` has `check (… ~ '^acc_[A-Za-z0-9]+$')` (`072_payout_onboarding_requests.sql`). `admin_resolve_payout_onboarding` checks `^acc_` again and inserts `payout_accounts.gateway = 'razorpay'`.
- [ ] **[code] `src/lib/api/validation.ts`**: the payout-onboarding schema requires `^acc_` with Razorpay wording. Mock: `src/lib/db/mock/rpc.ts` (onboarding request, `provider: "razorpay"`, `^acc_`, `gateway: "razorpay"`).
- [ ] **[code] Types pinned to the literal:** `src/lib/db/types.ts` and `src/lib/db/rows.ts` (`provider: "razorpay"` on the onboarding request), `src/lib/db/repositories/payments.ts` (maps `provider: "razorpay"`).
- [ ] **[code] `releasePayout` in `service.ts`** is gateway-neutral apart from its failure text ("no approved Razorpay linked account"). The adapter must transfer **from the captured payment** and never from a balance (rule 10), and must look up an existing split by our `reference` before creating one, as `razorpay.ts` does for Route.
- [ ] **[copy]** `src/app/admin/payout-onboarding/page.tsx`, `PayoutOnboardingActions.tsx`, `src/app/mentor/payouts/PayoutOnboardingCard.tsx`, `src/lib/admin/consoles.ts` (hint text), and the `enablePayoutOnboarding` / `enableOfflineConsultingPayments` flag descriptions (`072`, `src/lib/db/mock/store.ts`, `mock-data/feature_flags.csv`).
- [ ] **[ops]** Every learning partner's linked account has to be re-onboarded at Cashfree. Razorpay `acc_…` references don't carry over.

### 2.3 Reconciliation and ledger labels

- [ ] **[migration needed] Nothing ever writes the `gateway` column.** `payment_orders.gateway`, `payment_events.gateway` and `payout_accounts.gateway` default to `'razorpay'` (`019_payments.sql`). `reconciliation_runs.gateway` is written from the provider (`021`). No RPC writes the order or event column (`attach_gateway_order`, `183`, takes no gateway). `run_reconciliation` (`075`) finds phantom orders with `o.gateway = p_gateway`, so **after a switch, a Cashfree reconciliation would compare against zero of our orders and report clean**, and a Razorpay run would flag every Cashfree order as phantom. Write the gateway when the order is bound. The mock's `run_reconciliation` (`src/lib/db/mock/rpc.ts`) filters the same way.
- [ ] **[code]** `settlementReport` must speak our status vocabulary (`captured` / `paid`, `failed`, `refunded`, `partially_refunded`), which `run_reconciliation` matches on, and must throw rather than return `[]`.

### 2.4 Cutover: orders the old gateway still holds

This is the part that is easy to miss. **`payments()` is chosen per deploy, not per order.** `requestRefund`, `retryPendingRefunds`, `releasePayout`, `retryFailedPayouts` and `runReconciliation` all call `payments()`. Once `PAYMENTS_GATEWAY=cashfree`:

- a refund or payout for an order **Razorpay** captured would be sent to Cashfree, which has never heard of it. With the placeholder it fails and burns its bounded retries, and refunds end in `failed`;
- Razorpay keeps sending `refund.processed` and similar webhooks for refunds submitted before the switch. The single webhook route checks them with the Cashfree adapter and rejects them.

Pick one before switching:

- [ ] **Drain:** stop selling (`enablePayments` off), then wait until no order is `paid_held` or `partially_refunded`, no refund is `pending`, and no payout is unsettled. Only then flip the variable. Simple, but it pauses the business.
- [ ] **[code + migration needed] Route by order:** record the gateway on each order (see §2.3) and choose the adapter from `order.gateway` for refunds, payouts and per-gateway reconciliation. Give each gateway its own webhook route. The live-video seam already works this way (`src/lib/live/index.ts`: "every later join … MUST go through the SAME provider", using the stored `live_rooms.provider`).

### 2.5 Readiness, preflight and operator surfaces

- [x] `src/lib/payments/readiness.ts`: per-gateway env names, `implemented: false` for Cashfree, unknown values reported without throwing. **Done.**
- [x] `src/lib/payments/service.ts` → `assertPaymentsOn` uses `refusesCheckout()`. **Done.**
- [x] `scripts/preflight.mjs`: Razorpay keys count only while Razorpay is selected. **Done.** Still Razorpay-only: the `Razorpay Route` row (`RAZORPAY_ROUTE_READY`) and the "TEST keys in production" / "LIVE keys in QA" hard-fails, which check the `rzp_test` / `rzp_live` prefixes. Cashfree tells sandbox from production by base URL, so these need a `CASHFREE_ENV` equivalent.
- [x] `src/lib/payments/seats.ts`: `buySeats` and `payForSomeoneElse` now call the same `assertPaymentsOn` as `startCheckout`, before any seat is held — and `verify:money-guards` scans `seats.ts` too, so neither can drop it unnoticed. **Done (3–4 Oct 2026).**
- [ ] **[copy] `src/app/admin/flags/FlagsConsole.tsx`** heads every `blockedBy` with "Money is simulated in this environment… against the mock aggregator". Under a placeholder or unknown gateway, money isn't simulated, it's refused. The sentence underneath is right; the heading isn't.
- [ ] **[ops] Secret scanning:** `.gitleaks.toml` and `scripts/scan-secrets.mjs` know Razorpay's secret names. Add `CASHFREE_SECRET_KEY`.
- [ ] **[ops] Env examples:** `PAYMENTS_GATEWAY` and the `CASHFREE_*` placeholders are in `.env.example`, `.env.qa.example` and `.env.prod.example`. The other profiles (`.env.production.vercel.example`, `.env.production.native.example`, `.env.budget.cloudflare.example`) still list only Razorpay.

### 2.6 Scripts and docs that name Razorpay

These don't block a switch, but they will be wrong after one:

- `scripts/probe-razorpay-live.mjs`, `scripts/probe-razorpay-route.mjs` (`npm run probe:razorpay-live` / `probe:razorpay-route`): Cashfree equivalents are needed for the live test below.
- `scripts/probe-webhook-replay.mjs` and `scripts/journey-ui.mjs` (Razorpay envelope, `x-razorpay-signature` header), `scripts/capacity/run-http-load.mjs` (`RAZORPAY_WEBHOOK_SECRET`) and `src/app/api/dev/payments/simulate/route.ts` all build Razorpay-shaped envelopes. That's correct as long as the mock speaks Razorpay's format. It also means **a dry run exercises nothing Cashfree-specific**.
- `docs/architecture.md` (ADR-004), `docs/compliance.md`, `docs/VENDOR_BOUNDARIES.md`, `docs/ENVIRONMENTS.md`, `docs/portability-identity-timezones.md` (which already notes that Route's split semantics don't map cleanly onto Cashfree).
- Currency is hard-coded `INR` in `razorpay.ts` and `razorpayClient.ts`. This is not a switch blocker, but a Cashfree client should not copy the hard-coding blindly.

---

## 3. Webhook URL to register

```
POST https://<your app host>/api/payments/webhook
```

That is `NEXT_PUBLIC_APP_URL` + `/api/payments/webhook`: QA uses the QA host, prod the prod host. The route reads the raw body as text and must stay that way, because the HMAC covers exact bytes. Answer codes:

- 200 for anything well-formed, including duplicates;
- 400 for a bad signature;
- 409 for an amount mismatch;
- 500 only for an internal failure, so the gateway retries.

With the placeholder selected, every delivery gets **400**, because `verifyWebhook` never returns valid. If an unknown gateway is configured, deliveries get **500**, so the gateway retries once the variable is fixed.

Recommended when implementing: give each gateway its own path (`/api/payments/webhook/razorpay`, `/api/payments/webhook/cashfree`), so both can be live during a cutover (§2.4).

Event subscriptions: the code acts on `payment.captured`, `payment.failed`, `order.paid`, `refund.created`, `refund.processed`, `refund.failed`. Those are the Razorpay names; check what the Razorpay dashboard actually subscribes to, because this repo doesn't record it. For Cashfree, subscribe to the payment success, payment failure, user-dropped and refund status events (names unverified), and map them to that vocabulary.

---

## 4. Test plan

**QA first, always** (`docs/ENVIRONMENTS.md`). Never test on prod first.

1. **Unit:** `npx vitest run src/lib/payments`. Covers selection, readiness and the checkout guard for `razorpay`, `cashfree` and unknown values.
2. **QA, dry run, Cashfree selected:** `PAYMENTS_DRY_RUN=true`, `PAYMENTS_GATEWAY=cashfree`. Expect checkout to work against the mock, and `/admin/flags` to show the dry-run notice plus "selects a placeholder adapter". This proves the variable and the readiness path, **not** Cashfree, because the mock speaks Razorpay's envelope.
3. **QA, live sandbox (after the adapter and the §2.1 migrations exist):** `PAYMENTS_DRY_RUN=false`, sandbox keys, `CASHFREE_ENV=sandbox`, webhook registered to the QA URL. Walk through:
   - order created and bound (`gateway_order_id`, and the `gateway` column once the migration exists);
   - browser checkout success, dismiss and failure;
   - signed webhook moves the order to `paid_held`;
   - **replay the same webhook**: it must be a no-op;
   - a tampered body is rejected with 400;
   - an amount mismatch is rejected with 409;
   - a full and a partial refund each reach `refund.processed`;
   - a refund retried with the same id is not refunded twice;
   - a payout split to a test vendor, retried without creating a second split;
   - next-day reconciliation is clean, and with a deliberately missed webhook it raises `missed_webhook`.

   If a migration touched grants, run `npm run qa:anon-surface`.
4. **Prod, one ₹1 live test:** ship with `enablePayments` at `rollout = 'listed'` plus a per-user override for the tester only (see the resolver notes in `CLAUDE.md`). Then:
   - create a 100-paise class and pay it with a real instrument;
   - confirm `paid_held` and the webhook row;
   - refund it in full and confirm `refund.processed` and the credit note;
   - check the next day's reconciliation.

   Only then widen the rollout.

---

## 5. Rollback

- **Fastest, no deploy:** switch `enablePayments` off (`rollout = 'none'` is the kill switch). Money-in stops. Refunds and payouts are deliberately not behind it.
- **Gateway:** unset `PAYMENTS_GATEWAY`, or set it to `razorpay`, and redeploy. New checkouts go back through Razorpay.
- **Rollback is only clean if no live order was taken on Cashfree.** Any Cashfree order still held, refunding or awaiting payout has the §2.4 problem in reverse: its refund, payout and webhooks would now go to Razorpay. Either finish those orders before rolling back, or roll back only after per-order routing exists.
