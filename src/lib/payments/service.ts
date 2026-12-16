/**
 * ═══════════════════════════════════════════════════════════════════════
 *  PAYMENTS SERVICE
 * ═══════════════════════════════════════════════════════════════════════
 *  We never hold money. This layer asks the aggregator to do things and
 *  records what it says it did. Every state change that involves money is
 *  driven by a signed webhook, never by the browser saying "it worked" —
 *  a client-reported success is a client-forgeable success.
 *
 *  ⚠️  "EVERYTHING HERE IS BEHIND `enablePayments`" IS WHAT THIS COMMENT
 *      USED TO SAY, AND IT WAS FALSE. Six of the eight exported functions
 *      do not call `assertPaymentsOn`, and that is correct — but a header
 *      promising a guarantee the code does not make sent a probe hunting a
 *      bug that was not there. The real rule, stated properly:
 *
 *      MONEY COMING IN is behind `enablePayments`, and fails closed
 *      (rule 7): `startCheckout` and `startSeriesCheckout`. That flag is
 *      described as "master switch for TAKING money" and means exactly that.
 *
 *      MONEY GOING OUT is deliberately NOT behind it, and must not be:
 *
 *        · `requestRefund` / `retryPendingRefunds` — gated on
 *          `enableRefunds` alone. Payments get switched off during an
 *          incident, which is precisely when learners need their money
 *          back; requiring the master flag would trap it. `enableAutoRefunds`
 *          is a guardrail for the same reason — "a mandatory
 *          learner-protection invariant" that cannot be disabled at all.
 *
 *        · `releasePayout` / `retryFailedPayouts` — gated on
 *          `enablePayouts`. A delivered class is owed for whether or not we
 *          are still selling seats.
 *
 *      `handleWebhook` is behind neither, and that is the most important
 *      one: a gateway webhook reports money that has ALREADY moved.
 *      Refusing it because a flag went down afterwards would discard the
 *      only record of it.
 *
 *      `recordPayoutFailure` records a failure; refusing that loses the
 *      failure.
 *
 *      `scripts/audit-money-flag-guards.mjs` encodes this split so the next
 *      reader gets the rule rather than the aspiration.
 */
import { serviceStore, store, DataError } from "@/lib/db";
import type { PaymentOrder, RefundSituation, Role } from "@/lib/db";
import { isEnabled } from "@/lib/config/flags";
import { notify } from "@/lib/notifications/service";
import { track } from "@/lib/analytics/events";
import { enrol, remainingOccurrences } from "@/lib/sessions/service";
import { announceWaitlistOffersQuietly } from "@/lib/sessions/waitlistOffers";
import { refusesCheckout, type GatewaySource } from "./readiness";
import { loadAdapter, payments } from "./index";
import {
  MOCK_GATEWAY_ORDER_PREFIX, PaymentGatewayNotConfiguredError,
  type CheckoutCustomer, type LiveGateway, type PaymentProvider, type WebhookHeaders,
} from "./provider";
import { activeCheckoutGateway, bindingGateway, providerForGateway, readinessForChoice } from "./selection";
import { razorpayHandoff, type CheckoutHandoff } from "./handoff";
// 283. The payout-API seam for the `automatic` payout method (a placeholder today).
import { AUTOMATIC_PAYOUTS_UNAVAILABLE, payoutProvider } from "./payoutProvider";

/** The statuses `attach_gateway_order` will bind (233) — the only ones checkout may send to a gateway. */
const UNPAID_ORDER_STATUSES: ReadonlySet<string> = new Set(["created", "attempted", "failed"]);

/**
 * ⚠️  THE FLAG IS NOT ENOUGH, AND BELIEVING IT WAS COULD CHARGE SOMEBODY
 *     AND LEAVE NO RECORD THAT THEY PAID.
 *
 *     This used to check `enablePayments` alone. Consider an environment
 *     with `PAYMENTS_DRY_RUN=false`, real `RAZORPAY_KEY_ID` and
 *     `RAZORPAY_KEY_SECRET`, and no `RAZORPAY_WEBHOOK_SECRET` — a
 *     plausible half-finished go-live, because the webhook secret is
 *     issued separately in the Razorpay dashboard and is the easiest of
 *     the three to forget.
 *
 *     What happened then:
 *
 *       1. this guard passed — the flag was on
 *       2. a REAL aggregator order was created and the sheet opened
 *       3. the learner paid, with real money
 *       4. Razorpay posted the capture webhook
 *       5. `verifyWebhook` returned `valid: false`, reason
 *          "RAZORPAY_WEBHOOK_SECRET is not set", and refused it
 *
 *     Step 5 is correct and stays: an unverifiable webhook must never move
 *     money. But failing closed AFTER the charge is worse than not failing
 *     closed at all, because the failure is now invisible to the person who
 *     paid. They hold no seat, appear in no paid record, and the only
 *     evidence is on their bank statement. A refund needs a paid order to
 *     compute against, and there isn't one.
 *
 *     So the readiness check belongs HERE, before the sheet opens.
 *     `paymentsReadiness()` already computed this exact condition — it was
 *     wired only to the admin console, under a header claiming it closed
 *     "a visibility gap, not a safety one". That claim is now false and the
 *     header has been corrected.
 *
 * ⚠️  DRY RUN IS NOT A BLOCK. `blockedBy` is non-null under dry run too,
 *     because it answers an operator's question ("why is money not live?").
 *     Treating it as a refusal would break every local and QA checkout,
 *     which is exactly the sort of over-correction that gets a safety guard
 *     reverted. Only a NON-dry-run environment with missing credentials is
 *     dangerous, because only that one can move real money.
 *
 * ⚠️  AND A GATEWAY THAT IS NOT READY IS REFUSED THE SAME WAY. A placeholder
 *     adapter (PAYMENTS_GATEWAY=cashfree today) or an unrecognised
 *     PAYMENTS_GATEWAY refuses here, before an order row exists, rather than
 *     one layer down where the adapter would throw after a seat was held.
 *     The rule lives in `refusesCheckout`, beside the facts it reads.
 */
export async function assertPaymentsOn(
  context?: { userId: string; role: Role },
): Promise<{ gateway: LiveGateway; source: GatewaySource }> {
  const paymentsOn = context
    ? (await store().config.flagForUser("enablePayments", context.userId, context.role)).enabled
    : await isEnabled("enablePayments");
  if (!paymentsOn) {
    throw new DataError(
      "FEATURE_DISABLED",
      "Payments are switched off. Free sessions run without them."
    );
  }

  /*
   * 285: the provider judged is the one this checkout will actually open
   * on — the admin console's choice, else PAYMENTS_GATEWAY, else Razorpay —
   * and it is RETURNED, so the caller opens the provider that was checked
   * rather than reading the setting a second time. An unreadable setting
   * refuses here (`readinessForChoice` reports gateway null).
   */
  const choice = await activeCheckoutGateway();
  const readiness = readinessForChoice(choice);
  if (!choice.ok || refusesCheckout(readiness)) {
    /*
     * `blockedBy` names environment variables, so it goes to the log for
     * whoever is on call — never to the learner. A checkout page that
     * tells a stranger which of our secrets is missing is a different
     * defect from the one being fixed.
     */
    console.error(
      "[payments] refusing to open checkout — environment cannot take real money:",
      readiness.blockedBy,
    );
    throw new DataError(
      "PAYMENTS_NOT_CONFIGURED",
      "Payments are temporarily unavailable. Nothing has been charged — please try again shortly.",
    );
  }
  return { gateway: choice.gateway, source: choice.source };
}

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  285 — THE CHECKOUT HANDOFF, AND WHICH PROVIDER GIVES IT
 * ═══════════════════════════════════════════════════════════════════════
 *  A NEW gateway order is created on the active provider `assertPaymentsOn`
 *  just judged. An order ALREADY bound is reopened through the provider that
 *  bound it (`payment_orders.gateway`) — never the active one, which may have
 *  changed since: its id means nothing to any other provider, and a capture
 *  at the old one would arrive for an order bound elsewhere.
 *
 *  Exported for `seats.ts`, which opens the same handoff.
 */

/** Who is paying, for providers that require it. Razorpay and the mock need nothing, so nothing is read. */
export async function checkoutCustomer(
  data: ReturnType<typeof store>,
  userId: string,
  provider: PaymentProvider,
): Promise<CheckoutCustomer | undefined> {
  if (provider.dryRun || !provider.gateway || provider.gateway === "razorpay" || provider.gateway === "mock") {
    return undefined;
  }
  const profile = await data.identity.getProfile(userId).catch(() => null);
  return { id: userId, name: profile?.fullName ?? null, email: profile?.email ?? null, phone: profile?.phone ?? null };
}

/**
 * The handoff for an order already bound to a gateway order.
 *
 * ⚠️  RAZORPAY'S IS EXACTLY WHAT IT WAS. Every pre-285 order reads gateway
 *     'razorpay' (019's default), and the reuse path always answered
 *     `RAZORPAY_KEY_ID ?? "mock_key"` — `legacyKey` is that expression,
 *     passed in so each caller keeps its own historical spelling of it.
 */
export async function resumeHandoff(
  existing: { id?: string; gateway?: string | null; gatewayOrderId: string; amountPaise: number },
  legacyKey: string | null,
): Promise<{ gateway: string; publicKey: string | null; handoff: CheckoutHandoff }> {
  const provider = providerForGateway(existing.gateway);
  if (provider.dryRun) {
    return { gateway: "mock", publicKey: legacyKey, handoff: { kind: "sandbox" } };
  }
  const gateway = existing.gateway || "razorpay";
  if (gateway === "razorpay") {
    return { gateway, publicKey: legacyKey, handoff: razorpayHandoff({ publicKey: legacyKey, gatewayOrderId: existing.gatewayOrderId }) };
  }
  if (!provider.resumeCheckout) {
    throw new PaymentGatewayNotConfiguredError(gateway, "resumeCheckout", "this adapter cannot reopen an existing order.");
  }
  const handoff = await provider.resumeCheckout({
    orderId: existing.id ?? existing.gatewayOrderId, gatewayOrderId: existing.gatewayOrderId, amountPaise: existing.amountPaise,
  });
  return { gateway, publicKey: null, handoff };
}

/** What a newly created gateway order hands the browser. */
/**
 * Normalize a newly-created provider order into the browser handoff shared by
 * every first-party product. A recording download uses the same licensed
 * gateway, but owns a separate order ledger; keeping this conversion here
 * avoids a second provider-specific checkout implementation.
 */
export function createdHandoff(provider: PaymentProvider, created: { gatewayOrderId: string; publicKey: string | null; handoff?: CheckoutHandoff }): {
  gateway: string; handoff: CheckoutHandoff;
} {
  return {
    gateway: bindingGateway(provider) ?? (provider.dryRun ? "mock" : "razorpay"),
    handoff: created.handoff ?? (provider.dryRun ? { kind: "sandbox" } : razorpayHandoff(created)),
  };
}

/**
 * Start a checkout. Returns what the client SDK needs and nothing secret.
 *
 * Idempotent: a learner who double-clicks gets the same order back, not a
 * second one they could pay twice.
 */
/**
 * Commission is resolved inside Postgres when the order is created. The
 * application deliberately does not calculate or submit a fee percentage:
 * browser/application inputs are not an authority for a money split.
 */

export async function startCheckout(input: {
  sessionId: string;
  learnerId: string;
}): Promise<{
  orderId: string;
  gatewayOrderId: string;
  amountPaise: number;
  publicKey: string | null;
  dryRun: boolean;
  /** 285: the provider this order is (or will be) bound to, and the browser's way there. */
  gateway: string;
  handoff: CheckoutHandoff;
}> {
  const active = await assertPaymentsOn();

  const data = store();
  const order = await data.payments.createOrder(input.sessionId);

  /**
   * ⚠️  A PAID ORDER NEVER REACHES THE GATEWAY AGAIN. Found on Supabase QA,
   *     10 Oct 2026: `create_payment_order` answers a seat already paid for
   *     with that PAID order (`created: false`). If its binding was test-mode
   *     the branch below took it for a stale binding and asked Razorpay for a
   *     NEW order for something already paid — only `attach_gateway_order`
   *     then refused it, as a CONFLICT the learner read as a failed payment.
   *     With a live binding it handed back the paid order's id, i.e. a pay
   *     sheet for a seat that is already theirs. "Unpaid" is exactly the set
   *     `attach_gateway_order` will bind (233); anything else is refused here,
   *     before any gateway call.
   *
   *     Its OWN wording, never 267's "there is nothing left to pay for": the
   *     database raises that when the amount is ₹0 (every part picked is
   *     free), so reusing it told someone who had paid nothing that they had
   *     "already paid". And a refunded order is settled, not paid — the two
   *     are said differently (`curatedConflict` in lib/api/response.ts).
   */
  if (!UNPAID_ORDER_STATUSES.has(order.status)) {
    throw new DataError(
      "CONFLICT",
      order.status === "paid_held" || order.status === "released"
        ? "CONFLICT: this seat is already paid for"
        : "CONFLICT: this order is settled and cannot be paid again"
    );
  }

  // ⚠️  FREEZE THE REFUND TERMS ONTO THE ORDER, before the learner pays.
  //     What they agreed to at checkout is immutable afterwards — the
  //     mentor can retier the session freely and this order keeps what was
  //     sold. Idempotent, so a retried checkout does not raise.
  await data.refundPolicies.freezeForOrder(order.orderId).catch((e) => {
    // A missing policy record must not block a payment the learner is
    // trying to make. compute_refund treats an unfrozen order as the most
    // generous terms, so failing here fails toward the learner.
    console.error("[payments] could not freeze the refund policy", e);
  });

  const existing = await data.payments.order(order.orderId);
  /**
   * ⚠️  A TEST-MODE BINDING IS NOT REUSED BY THE LIVE GATEWAY (233).
   *
   *     An order started while this environment ran in dry run is bound to the
   *     mock aggregator's `mock_order_…`. Reusing it after the switch to the
   *     live gateway handed the learner an id Razorpay never issued — the
   *     sheet refuses it and they could never pay. Found on the Supabase QA
   *     project, 4 Oct 2026. Such an order falls through to a REAL gateway
   *     order below, and 233 lets `attach_gateway_order` replace a mock
   *     binding on an unpaid order — and nothing else.
   */
  const staleTestBinding =
    !payments().dryRun && Boolean(existing?.gatewayOrderId?.startsWith(MOCK_GATEWAY_ORDER_PREFIX));
  if (existing?.gatewayOrderId && !staleTestBinding) {
    // 285: reopened through the provider that BOUND it, not the active one.
    const resumed = await resumeHandoff(
      { ...existing, gatewayOrderId: existing.gatewayOrderId },
      process.env.RAZORPAY_KEY_ID ?? "mock_key",
    );
    return {
      orderId: order.orderId,
      gatewayOrderId: existing.gatewayOrderId,
      amountPaise: existing.amountPaise,
      publicKey: resumed.publicKey,
      dryRun: payments().dryRun,
      gateway: resumed.gateway,
      handoff: resumed.handoff,
    };
  }

  // 285: a NEW gateway order goes to the provider `assertPaymentsOn` judged.
  const provider = providerForGateway(active.gateway);
  const created = await provider.createOrder({
    orderId: order.orderId,
    amountPaise: order.amountPaise,
    learnerId: input.learnerId,
    notes: { sessionId: input.sessionId },
    customer: await checkoutCustomer(data, input.learnerId, provider),
  });

  await data.payments.attachGatewayOrder(order.orderId, created.gatewayOrderId, bindingGateway(provider));

  /**
   * ⚠️  THE BINDING IS RE-READ BEFORE A PAYMENT SHEET IS ALLOWED TO OPEN.
   *
   *     This is defence in depth against the defect 182 fixed, and the
   *     reason it is worth the extra round trip is that the failure mode is
   *     silent by nature.
   *
   *     `attachGatewayOrder` used to be a direct `.update()` on a table with
   *     no UPDATE policy: RLS dropped the write, returned no error, and the
   *     function completed normally. Every layer above it — including this
   *     one — had every reason to believe the order was bound. It was not,
   *     for 163 migrations.
   *
   *     So "the write returned without throwing" is NOT evidence the write
   *     happened. Only reading the row back is. If a future policy change,
   *     a renamed RPC or a revoked grant breaks binding again, this refuses
   *     BEFORE the learner can reach a gateway that would take money against
   *     an order we cannot identify — which is the one outcome worse than a
   *     failed checkout.
   *
   *     Deliberately fails CLOSED (rule 7): no sheet, no charge, a refusal
   *     the learner can retry. The alternative is money at the aggregator
   *     with no internal record of it.
   */
  const bound = await data.payments.order(order.orderId);
  if (!bound?.gatewayOrderId) {
    throw new DataError(
      "GATEWAY_BINDING_FAILED",
      "We could not prepare the payment. Nothing has been charged — please try again."
    );
  }
  if (bound.gatewayOrderId !== created.gatewayOrderId) {
    // Someone else bound this order between the write and the read. Refusing
    // is safer than opening a sheet for a gateway order we did not create.
    throw new DataError(
      "GATEWAY_BINDING_CONFLICT",
      "This order is already being paid for. Check Your payments before trying again."
    );
  }

  return {
    orderId: order.orderId,
    gatewayOrderId: created.gatewayOrderId,
    amountPaise: created.amountPaise,
    publicKey: created.publicKey,
    dryRun: payments().dryRun,
    ...createdHandoff(provider, created),
  };
}

/**
 * I4 — buy every remaining class in a series with one action.
 *
 * ⚠️  N ORDERS, NOT ONE. `series_enrolments` is shaped around a single order
 *     covering every session it snapshots, but no RPC exists anywhere in
 *     the migrations to create that row — like `payment_orders`,
 *     `series_enrolments` grants only SELECT under RLS, and every write to
 *     a table like this happens through a security-definer function.
 *     Writing one means a new migration, which was explicitly out of
 *     bounds for this change.
 *
 *     What this does instead: call `create_payment_order` once per
 *     remaining occurrence — the exact function a learner buying ONE class
 *     already goes through. Each order is independently idempotent and
 *     correctly split, and because each occurrence keeps its own escrow,
 *     a class that does not happen is refunded on its own — arguably a
 *     closer match to "the refund applies per remaining class" than one
 *     lump order would have been.
 *
 *     Not atomic across occurrences, because there is no single
 *     transaction spanning N RPC calls without that missing function. A
 *     failure partway through leaves the earlier occurrences validly paid
 *     for (each a complete purchase on its own — there is nothing to undo)
 *     and the rest unpaid. Retrying the whole action is always safe: every
 *     order already created comes back unchanged rather than charged twice.
 */
/**
 * ⚠️  `publicKey` AND A PER-ORDER `amountPaise` ARE RETURNED BECAUSE WITHOUT
 *     THEM THE UI PHYSICALLY COULD NOT PAY.
 *
 *     This created every gateway order correctly and returned only ids, so
 *     `SeriesCheckoutButton` had nothing to open a payment sheet with and
 *     ended at a literal dead end: "The payment gateway handoff is not wired
 *     yet. Your orders are created and unpaid." A learner clicked Pay, N
 *     unpaid orders appeared against their name, and nothing told them what
 *     to do next.
 *
 *     The handoff was never missing from the SERVICE — it was missing from
 *     the contract between the service and the button. Each order also needs
 *     its own amount: the sheet for class 3 must show class 3's price, not
 *     the series total.
 */
export async function startSeriesCheckout(input: {
  seriesId: string;
  learnerId: string;
}): Promise<{
  seriesId: string;
  amountPaise: number;
  dryRun: boolean;
  publicKey: string | null;
  orders: {
    sessionId: string; orderId: string; gatewayOrderId: string;
    amountPaise: number; title: string; alreadyPaid: boolean;
    /** 285: per order — Cashfree's session is per order. Absent for an already-paid one. */
    handoff?: CheckoutHandoff;
    gateway?: string;
  }[];
}> {
  const active = await assertPaymentsOn();
  // 285: new gateway orders go to the provider just judged; existing
  // bindings are reopened through their own (`resumeHandoff`).
  const provider = providerForGateway(active.gateway);

  const data = store();
  const series = await data.community.seriesSummary(input.seriesId);
  if (!series) throw new DataError("NOT_FOUND", "no such series");
  if (series.pricePaise === 0) {
    throw new DataError(
      "CONFLICT",
      "This series is free - there is nothing to pay. Join classes individually."
    );
  }

  const occurrences = await data.sessions.listBySeries(input.seriesId);
  const remaining = remainingOccurrences(occurrences);
  if (remaining.length === 0) {
    throw new DataError("CONFLICT", "No remaining classes in this series to buy.");
  }

  const orders: {
    sessionId: string; orderId: string; gatewayOrderId: string;
    amountPaise: number; title: string; alreadyPaid: boolean;
    handoff?: CheckoutHandoff; gateway?: string;
  }[] = [];
  let amountPaise = 0;
  let publicKey: string | null = null;
  let customer: CheckoutCustomer | undefined | null = null;

  for (const occurrence of remaining) {
    // Mirrors the single-class path: a seat before an order, never the
    // reverse. Skipped when already held, so a retry after a partial
    // failure does not re-run a capacity check the learner already passed.
    // `hasSeatRow`, not `isParticipant`: the question is whether a row
    // already exists, and a `reserved` row from an abandoned attempt must
    // not send this down the INSERT path into a unique violation.
    if (!(await data.sessions.hasSeatRow(occurrence.id, input.learnerId))) {
      await enrol(occurrence.id, input.learnerId, { afterVerifiedPayment: true });
    }

    const order = await data.payments.createOrder(occurrence.id);
    const existing = await data.payments.order(order.orderId);
    let gatewayOrderId = existing?.gatewayOrderId ?? null;

    /**
     * Anything past `created`/`attempted`/`failed` is money the aggregator
     * already holds. Told to the client so a retry after a partial failure
     * asks only for what is still owed — the alternative is a payment sheet
     * over a class the learner has already bought, which is how a double
     * charge starts. Decided FIRST (10 Oct 2026, found on Supabase QA beside
     * the single-class case): a settled occurrence never reaches the gateway,
     * whatever its binding — an unbound paid order used to ask Razorpay for a
     * new order and then fail the whole series at `attach_gateway_order`.
     */
    const settled = !UNPAID_ORDER_STATUSES.has(existing?.status ?? order.status);

    // Per order, exactly as startCheckout does for one class — the terms
    // frozen here are what THIS occurrence sold under, independent of
    // whatever the mentor changes afterwards. NOT for a settled one:
    // `freeze_order_refund_policy` has no status check, so freezing a paid
    // order that never had terms would write TODAY's terms as what was sold.
    if (!settled) {
      await data.refundPolicies.freezeForOrder(order.orderId).catch((e) => {
        console.error("[payments] could not freeze the refund policy for a series order", e);
      });
    }

    // 233, which only the single-class path had: an UNPAID occurrence bound
    // in dry run (`mock_order_…`) is not handed to the live gateway, whose
    // sheet refuses it — forever, because this is idempotent.
    const staleTestBinding =
      !settled && !payments().dryRun && Boolean(gatewayOrderId?.startsWith(MOCK_GATEWAY_ORDER_PREFIX));

    let handoff: CheckoutHandoff | undefined;
    let gateway: string | undefined;

    if (!settled && (!gatewayOrderId || staleTestBinding)) {
      if (customer === null) customer = await checkoutCustomer(data, input.learnerId, provider);
      const created = await provider.createOrder({
        orderId: order.orderId,
        amountPaise: order.amountPaise,
        learnerId: input.learnerId,
        notes: { seriesId: input.seriesId, sessionId: occurrence.id },
        customer,
      });
      await data.payments.attachGatewayOrder(order.orderId, created.gatewayOrderId, bindingGateway(provider));
      ({ handoff, gateway } = createdHandoff(provider, created));

      /**
       * Same proof as the single-class path, and it matters more here: a
       * series opens N sheets in sequence, so an unbound occurrence part-way
       * through would take money against an order no webhook can find, on a
       * journey the learner is already committed to.
       */
      const verified = await data.payments.order(order.orderId);
      if (verified?.gatewayOrderId !== created.gatewayOrderId) {
        throw new DataError(
          "GATEWAY_BINDING_FAILED",
          `We could not prepare the payment for "${occurrence.title}". ` +
          "Nothing further has been charged — check Your payments and try again."
        );
      }

      gatewayOrderId = created.gatewayOrderId;
      publicKey = created.publicKey;
    } else {
      publicKey = publicKey ?? process.env.RAZORPAY_KEY_ID ?? "mock_key";
      // 285: an unpaid occurrence already bound reopens at ITS provider.
      if (!settled && gatewayOrderId && existing) {
        ({ handoff, gateway } = await resumeHandoff(
          { ...existing, gatewayOrderId }, process.env.RAZORPAY_KEY_ID ?? "mock_key",
        ));
      }
    }

    orders.push({
      sessionId: occurrence.id,
      orderId: order.orderId,
      // A settled occurrence may have no binding at all; the button opens no
      // sheet for an `alreadyPaid` order, so its id is never used.
      gatewayOrderId: gatewayOrderId ?? "",
      amountPaise: order.amountPaise,
      title: occurrence.title,
      alreadyPaid: settled,
      ...(handoff ? { handoff, gateway } : {}),
    });
    // The total is what is still PAYABLE. Including settled occurrences would
    // advertise a figure larger than the sheets will ever ask for.
    if (!settled) amountPaise += order.amountPaise;
  }

  return { seriesId: input.seriesId, amountPaise, dryRun: payments().dryRun, publicKey, orders };
}

/**
 * ⚠️  WHAT A LEARNER IS TOLD ONCE THE GATEWAY HAS TAKEN THEIR MONEY.
 *
 *     This used to send `{ sessionTitle: "your session", free: false }` and
 *     nothing else. With no `paid` the template read "money still owed" and
 *     told somebody who had just paid: `"your session" is confirmed for its
 *     deadline with your mentor. Complete payment of Rs 999.00 to confirm
 *     your seat.` That invites a second payment, in the one message that
 *     exists to say the first one worked.
 *
 *     The copy may only claim what was read:
 *       · `captured` — certain. The signed webhook is the evidence, so no
 *         version of this notice asks for money again.
 *       · `paid` ("your seat is paid for and held") — only when a confirmed
 *         seat is READ BACK. A capture can seat nobody (188: the hold lapsed
 *         and the class could not take one more), and `isParticipant`
 *         answers false on a failed read too. So a false here proves nothing,
 *         and the notice says only that the payment arrived.
 *       · title, date, partner — description, from the existing reads.
 *
 *     BEST-EFFORT, AND THAT IS LOAD-BEARING. `record_payment_event` has
 *     already committed. A throw here would 500 the webhook, the gateway's
 *     retry would come back `duplicate` and return early, and the learner
 *     would never be told anything. Any failure returns the bare notice.
 */
async function capturedNoticePayload(
  data: ReturnType<typeof serviceStore>,
  order: PaymentOrder,
): Promise<Record<string, unknown>> {
  const known: Record<string, unknown> = {
    free: false,
    captured: true,
    pricePaise: order.amountPaise,
  };
  const sessionId = order.sessionId;
  if (!sessionId) return known;

  try {
    const [seatHeld, session] = await Promise.all([
      data.sessions.isParticipant(sessionId, order.learnerId).catch(() => false),
      data.sessions.get(sessionId).catch(() => null),
    ]);
    const partner = session
      ? await data.identity.getProfile(session.mentorId).catch(() => null)
      : null;

    return {
      ...known,
      ...(seatHeld ? { paid: true } : {}),
      ...(session
        ? { sessionTitle: session.title, scheduledAt: session.scheduledAt, timezone: session.timezone }
        : {}),
      ...(partner?.fullName ? { mentorName: partner.fullName } : {}),
    };
  } catch (e) {
    console.error("[payments] could not describe a captured payment; sending the bare notice", e);
    return known;
  }
}

/**
 * Handle a gateway webhook.
 *
 * The signature is verified BEFORE anything is recorded, and an invalid one
 * moves nothing. The unique constraint on the aggregator's event id makes a
 * retry a no-op rather than a second charge.
 *
 * Runs on the service-role store: a webhook has no user session.
 */
/**
 * 285. The adapter a webhook ROUTE verifies with. Razorpay's route keeps its
 * pre-285 meaning — the mock in dry run, so the dev simulator still works —
 * pinned to Razorpay rather than to PAYMENTS_GATEWAY. Every other provider's
 * route trusts only that provider's real signature: the mock's secret is
 * never accepted at `/api/payments/webhook/cashfree`, dry run or not.
 */
function webhookProvider(gateway: LiveGateway | undefined): PaymentProvider {
  if (!gateway) return payments();
  if (gateway === "razorpay") return providerForGateway("razorpay");
  return loadAdapter(gateway);
}

export async function handleWebhook(rawBody: string, signature: string | null, opts: {
  /**
   * 285: the provider whose route received this — pinned per route, NEVER
   * the active setting, so every implemented provider's webhooks stay
   * accepted after a switch. Omitted: `payments()`, as before 285.
   */
  gateway?: LiveGateway;
  headers?: WebhookHeaders;
  /** Tests only, the way `selectProvider` takes a loader: an adapter `require` cannot load under vitest. */
  provider?: PaymentProvider;
} = {}): Promise<{
  ok: boolean;
  duplicate: boolean;
  movedMoney: boolean;
}> {
  const provider = opts.provider ?? webhookProvider(opts.gateway);
  const verdict = provider.verifyWebhook(rawBody, signature, opts.headers);
  /*
   * Razorpay and the mock speak the envelope `record_payment_event` has
   * always read, so they take the pre-285 path with no gateway named. Any
   * other provider names itself and hands its ids over explicitly; Postgres
   * then matches only that provider's orders.
   */
  const named = opts.gateway && opts.gateway !== "razorpay" && provider.gateway !== "mock" ? opts.gateway : undefined;

  // Reject untrusted bytes before they reach the financial database. Keep the
  // observability record deliberately small: no signature, raw body, payer
  // details or arbitrary attacker-controlled payload is logged here.
  if (!verdict.valid) {
    const rejected = {
      eventType: verdict.eventType || "unknown",
      externalEventId: verdict.externalEventId || "unknown",
      reason: verdict.reason || "signature invalid",
    };
    console.warn("[payments] rejected webhook", rejected);
    // 273: a durable forensic row, under a key that is never the claimed id
    // (so the genuine event stays free) and with no payload. It moves no
    // money; failing to write it must never change the answer.
    try {
      await serviceStore().payments.recordRejectedEvent(rejected);
    } catch (e) {
      console.error("[payments] could not record the rejected webhook", e instanceof Error ? e.message : e);
    }
    throw new DataError("FORBIDDEN", "Webhook signature is not valid.");
  }

  let payload: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(rawBody || "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      payload = parsed as Record<string, unknown>;
    }
  } catch {
    // A valid signature over malformed JSON should not happen with the real
    // provider. Keep the payload empty; the database still fails closed on
    // missing stable identifiers rather than trusting reparsed client data.
  }

  const data = serviceStore();
  /*
   * A gateway event can fund either a class seat or the standalone recording
   * product. The recording RPC looks up its own bound gateway order BEFORE it
   * writes an idempotency event; an unmatched event is therefore untouched
   * and falls through to the established class-payment ledger below.
   *
   * This stays outside `enableRecordingDownloads`: a flag may be switched off
   * after a buyer has paid, but a verified webhook still has to be recorded
   * and grant the already-purchased copy. New checkout is guarded separately.
   */
  // A recording order is settled only by a capture. A signed refund can carry
  // the same gateway order id and a smaller amount; sending it to the
  // capture-only RPC would turn a harmless provider notice into an amount
  // conflict before the established payment ledger can acknowledge it.
  const captureEvent = verdict.eventType === "payment.captured" || verdict.eventType === "order.paid";
  if (captureEvent && verdict.gatewayOrderId && verdict.amountPaise != null && verdict.externalEventId) {
    const recordingCapture = await data.recordingDownloads?.recordGatewayEvent({
      gateway: named ?? (provider.gateway === "mock" ? "mock" : provider.gateway || "razorpay"),
      externalEventId: verdict.externalEventId,
      gatewayOrderId: verdict.gatewayOrderId,
      eventType: verdict.eventType,
      amountPaise: verdict.amountPaise,
      gatewayPaymentId: verdict.gatewayPaymentId ?? null,
    });
    if (recordingCapture?.matched) {
      return {
        ok: true,
        duplicate: recordingCapture.duplicate,
        movedMoney: recordingCapture.movedMoney,
      };
    }
  }

  const result = await data.payments.recordEvent({
    externalEventId: verdict.externalEventId,
    gatewayOrderId: verdict.gatewayOrderId,
    eventType: verdict.eventType,
    amountPaise: verdict.amountPaise,
    signatureValid: verdict.valid,
    payload,
    ...(named
      ? { gateway: named, gatewayPaymentId: verdict.gatewayPaymentId ?? null, gatewayRefundId: verdict.gatewayRefundId ?? null }
      : {}),
  });

  // A retry is normal traffic. Say so and stop. (267: so is the gateway
  // reporting a payment we already recorded under a new event id.)
  if (result.duplicate || !result.orderId) {
    return { ok: true, duplicate: result.duplicate, movedMoney: false };
  }

  /**
   * 267. A SECOND payment on an order already paid. Postgres recorded it,
   * audited it and queued its full refund (the retry sweep sends it against
   * that payment). Nothing happened to the order, so none of the capture's
   * follow-ups below may run again: no second "you're in", no second
   * conversion in analytics, no invoice question. The learner hears from the
   * refund itself when the gateway confirms it.
   */
  if (result.secondCapture) {
    return { ok: true, duplicate: false, movedMoney: true };
  }

  const order = await data.payments.order(result.orderId);
  if (!order) return { ok: true, duplicate: false, movedMoney: result.movedMoney };

  if (verdict.eventType === "payment.captured" || verdict.eventType === "order.paid") {
    // Invoice follows payment, and only if invoicing is switched on.
    if (await isEnabled("enableInvoices")) {
      await data.payments.issueInvoice(order.id).catch((e) => {
        // A missing invoice is a compliance problem, not a reason to unwind
        // a payment the aggregator has already taken.
        console.error("[payments] invoice issue failed", e);
      });
    }

    await notify({
      userId: order.learnerId,
      eventType: "session_confirmed",
      entityId: order.sessionId ?? order.id,
      payload: await capturedNoticePayload(data, order),
    }).catch((e) => {
      // The capture is already recorded. A 500 here would buy nothing: the
      // gateway's retry returns early as a duplicate and never re-sends.
      console.error("[payments] session_confirmed failed", e);
    });

    /**
     * ⚠️  "SOMEBODY PAID FOR YOUR SEAT" BELONGS HERE, NOT AT ORDER CREATION.
     *
     *     `buySeats` used to send this the moment the order row existed —
     *     before the payment sheet had even opened. It reads "Someone has
     *     paid ₹X for your seat", it goes to a THIRD PARTY who has no way to
     *     check, and at that point it was simply untrue: the payer could
     *     close the tab and the child would still have been told their seat
     *     was bought.
     *
     *     One notify per beneficiary who is not the payer. `notification_log`
     *     has a unique constraint on `(user, event, entity)`, so a webhook
     *     retry cannot send it twice — idempotency is the database's, not
     *     this loop's.
     */
    const beneficiaries = await data.payments.orderBeneficiaries(order.id).catch(() => []);
    for (const who of beneficiaries) {
      if (who === order.payerUserId) continue;
      await notify({
        userId: who,
        eventType: "seat_paid_for_you",
        entityId: order.id,
        // No placeholder title: the template says "a class" unquoted when
        // there is none, where "your session" read as the class's name.
        payload: {
          pricePaise: order.amountPaise,
        },
      }).catch((e) => {
        // A missed notice must not unwind a payment the aggregator has taken.
        console.error("[payments] seat_paid_for_you failed", e);
      });
    }

    await track("session_confirmed", {
      sessionId: order.sessionId ?? undefined,
      actorId: order.learnerId,
      pricePaise: order.amountPaise,
      free: false,
    });
  }

  if (verdict.eventType === "refund.processed") {
    await notify({
      userId: order.learnerId,
      eventType: "refund_processed",
      entityId: `${order.id}:${verdict.externalEventId}`,
      payload: { amountPaise: verdict.amountPaise ?? 0 },
    });
  }

  return { ok: true, duplicate: false, movedMoney: result.movedMoney };
}

/** Reason codes that must be paid in money unless the learner asks otherwise. */
const CASH_ONLY_REASON_CODES = ["non_delivery", "partial_delivery", "chargeback"];

/**
 * Settle a pending refund as store credit when that is the resolved rail.
 *
 * Returns the settled shape when credit was used, or `null` when the caller
 * should carry on to the gateway. `null` is the safe answer and every
 * unexpected condition produces it.
 *
 * ⚠️  `serviceStore()`, NOT `store()`. `settle_refund_as_credit` demands the
 *     `finance` or `platform` scope or the service role, which is right — it
 *     writes a credit ledger entry and marks a refund processed. A learner
 *     withdrawing from a class has none of those, and their refund still has
 *     to be able to take this rail, so the settlement runs as the platform
 *     rather than as them.
 */
async function settleAsCreditIfThatIsTheRail(args: {
  refundId: string;
  learnerId: string;
  mentorId: string;
  reasonCode: string | null;
  preference?: "cash" | "credit";
  trustedPayments: ReturnType<typeof serviceStore>["payments"];
}): Promise<{ rail: "credit"; railChosenBy: string; status: "processed"; gatewayRefundId: null } | null> {
  const { refundId, learnerId, mentorId, reasonCode, preference, trustedPayments } = args;

  // The rail is its own switch inside the refund family. Off means every
  // refund is cash, which is the behaviour that existed before 159.
  if (!(await isEnabled("enableStoreCreditRail"))) return null;

  // An explicit request for cash ends it — no lookup, no ambiguity.
  if (preference === "cash") return null;

  const rail = await trustedPayments
    .refundRail({ learnerId, mentorId, reasonCode: reasonCode ?? "admin_discretion" })
    .catch((error) => {
      // Fail toward the gateway. A rail lookup that errored is not a reason
      // to hand somebody a voucher.
      console.error("[payments] refund rail lookup failed - settling as cash", error);
      return null;
    });
  if (!rail) return null;

  const learnerAsked = preference === "credit";

  /**
   * ⚠️  A LEARNER CANNOT BE PUT INTO CREDIT THEY DID NOT ASK FOR when the
   *     class did not happen. `settle_refund_as_credit` raises
   *     `CASH_REQUIRED` for exactly this, and the check is repeated here
   *     only to avoid provoking an exception on the ordinary path — the
   *     database remains the authority, because this file is not where that
   *     promise can be allowed to live alone.
   */
  const cashOnly = CASH_ONLY_REASON_CODES.includes(reasonCode ?? "");
  if (cashOnly && !learnerAsked) return null;

  // Nobody asked for credit and the default is cash: nothing to do.
  if (!learnerAsked && rail.defaultRail !== "credit") return null;

  // They asked for credit but the seller does not allow the choice. Their
  // money goes back as money — the restrictive answer here is the generous
  // one for the learner.
  if (learnerAsked && !rail.learnerMayChoose && rail.defaultRail !== "credit") return null;

  try {
    const settled = await trustedPayments.settleRefundAsCredit({ refundId, learnerAsked });
    return {
      rail: "credit",
      railChosenBy: settled.railChosenBy,
      status: "processed",
      // There is no gateway refund: no money moved through Razorpay at all,
      // which is the entire economic point of the rail.
      gatewayRefundId: null,
    };
  } catch (error) {
    // Including `CASH_REQUIRED`, should the database disagree with the check
    // above. The refund is still `pending` and the gateway path below is
    // untouched, so the learner is paid either way.
    console.error("[payments] credit settlement refused - falling back to cash", error);
    return null;
  }
}

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  267 — A REFUND IS REFUSED BEFORE IT CAN BE STRANDED
 * ═══════════════════════════════════════════════════════════════════════
 *  On the live gateway a refund travels on the order's CAPTURED payment id.
 *  `submitQueuedRefund` used to discover that id was missing only after the
 *  intent was queued — and, for a learner's withdrawal, after the seat had
 *  been given up — then recorded a gateway "failure" and threw CONFLICT. The
 *  retry sweep did the same on every pass until 138 marked the refund
 *  failed: money owed, nothing reserved for it, nobody told.
 *
 *  So the id is checked HERE, before anything is written. A paid order with
 *  no captured payment id on the live path is an anomaly finance has to look
 *  at (no capture since 185 can produce one), so this fails closed for every
 *  rail: store credit for a payment we cannot trace is still money out.
 *
 *  ⚠️  DRY RUN IS NOT A BLOCK — the mock aggregator refunds against a stand-in
 *      id, exactly as `submitQueuedRefund` does below.
 */
const MISSING_PAYMENT_ID_NOTE =
  "The captured gateway payment id is not recorded on this order, so the refund cannot be sent to the gateway yet.";

export function assertRefundCanReachTheGateway(order: Pick<PaymentOrder, "gatewayPaymentId">, dryRun: boolean): void {
  if (dryRun || order.gatewayPaymentId) return;
  throw new DataError(
    "PAYMENT_REFERENCE_MISSING",
    "This order has no captured payment reference, so a refund cannot be sent. Nothing was changed.",
  );
}

export async function requestRefund(input: {
  orderId: string;
  amountPaise: number;
  /**
   * Required for staff (the route's schema and the database both insist).
   * May be absent only on the learner's own withdrawal, where 263's
   * `request_refund` stores a neutral sentence for the reason code.
   */
  reason?: string;
  /**
   * Why, when the caller knows. `refundForSituation` computes it from the
   * policy; a hand-entered admin refund does not have one and the
   * repository defaults it to `admin_discretion`.
   */
  reasonCode?: string;
  /**
   * What the learner asked for, when they were offered the choice.
   *
   * Absent means "no preference expressed" — NOT "cash". The two are
   * different: silence lets the configured default apply, and reading it as
   * a request for cash would make the credit rail unreachable for anybody
   * who did not tick a box they never saw.
   */
  railPreference?: "cash" | "credit";
}) {
  if (!(await isEnabled("enableRefunds"))) {
    throw new DataError("FEATURE_DISABLED", "Refunds are switched off.");
  }
  const data = store();
  const trustedPayments = serviceStore().payments;
  const order = await data.payments.order(input.orderId);
  if (!order) throw new DataError("NOT_FOUND", "no such order");
  // 267: before the intent is written — see assertRefundCanReachTheGateway.
  assertRefundCanReachTheGateway(order, payments().dryRun);

  // First create the immutable refund/credit-note intent in our ledger.
  // Then ask Razorpay to execute it. The gateway webhook is what marks it
  // processed; the synchronous API response only records submission.
  const refund = await data.payments.requestRefund(
    input.orderId, input.amountPaise, input.reason ?? null, input.reasonCode
  );

  /**
   * ⚠️  264: THE SAME REQUEST AGAIN IS THE SAME REFUND, AND IS NOT SENT
   *     TWICE. Postgres keys a learner's own refund, so a double click or a
   *     retry after a timeout returns the refund that already exists with
   *     `duplicate: true`. Its first submission — or the retry sweep, which
   *     reuses the refund id as the gateway idempotency key — owns getting
   *     it to the gateway. Submitting it again here would count a second
   *     attempt against its bounded retry budget for no reason.
   */
  if (refund.duplicate) return { ...refund, status: "pending" as const };

  return submitQueuedRefund({
    refund, order, amountPaise: refund.amountPaise, storedReason: refund.reason ?? input.reason ?? "",
    reasonCode: input.reasonCode ?? null, railPreference: input.railPreference, trustedPayments,
  });
}

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  264 — THE LEARNER'S OWN REFUND: SAY WHAT HAPPENED, THE DATABASE DOES
 *        THE REST
 * ═══════════════════════════════════════════════════════════════════════
 *  `request_refund_for_situation` checks the situation is TRUE, computes the
 *  amount and the reason code (net of anything already pending or paid),
 *  keys the intent so a repeat is the same refund, and on a withdrawal from
 *  a class not yet begun gives up the seat — whatever comes back.
 *
 *  ⚠️  ₹0 IS AN ANSWER, NOT AN ERROR. A withdrawal the policy owes nothing
 *      for still gives up the seat, which is what the withdrawal screen
 *      promises ("Your seat is released and the partner keeps the fee").
 *      It used to throw CONFLICT before reaching the database, and nothing
 *      anywhere released a seat on withdrawal at all — not even one with a
 *      full refund, which left the learner refunded AND seated.
 */
export async function requestRefundForSituation(input: {
  orderId: string;
  situation: RefundSituation;
  reason?: string;
  railPreference?: "cash" | "credit";
}) {
  const outcome = await queueAndSubmitRefundForSituation(input);
  /**
   * 271. A withdrawal gave up the seat, and Postgres has already offered it
   * to the first in line (a trigger on the release). Tell them now. AFTER
   * the money outcome exists and never able to change it: the refund above
   * is untouched, and a failure here is logged and left to the sweep.
   */
  if (input.situation === "learner_withdrawal") {
    const sessionId = await store().payments.order(input.orderId)
      .then((o) => o?.sessionId ?? null)
      .catch(() => null);
    await announceWaitlistOffersQuietly(sessionId);
  }
  return outcome;
}

/** The refund itself, unchanged by 271 — see `requestRefundForSituation`. */
async function queueAndSubmitRefundForSituation(input: {
  orderId: string;
  situation: RefundSituation;
  reason?: string;
  railPreference?: "cash" | "credit";
}) {
  if (!(await isEnabled("enableRefunds"))) {
    throw new DataError("FEATURE_DISABLED", "Refunds are switched off.");
  }
  const data = store();
  const trustedPayments = serviceStore().payments;
  const order = await data.payments.order(input.orderId);
  if (!order) throw new DataError("NOT_FOUND", "no such order");
  // 267: before the database gives up the seat or queues anything.
  assertRefundCanReachTheGateway(order, payments().dryRun);

  const result = await data.payments.requestRefundForSituation(
    input.orderId, input.situation, input.reason ?? null,
  );

  // Nothing owed: the seat was given up (or already had been), and no
  // money moves. There is no refund to submit.
  if (result.refundId === null) {
    return { ...result, refundId: null, status: "withdrawn" as const };
  }
  if (result.duplicate) return { ...result, status: "pending" as const };

  return submitQueuedRefund({
    refund: { ...result, refundId: result.refundId },
    order, amountPaise: result.amountPaise, storedReason: result.reason ?? input.reason ?? "",
    reasonCode: result.reasonCode, railPreference: input.railPreference, trustedPayments,
  });
}

/**
 * After the intent exists: the credit rail if that is where it goes, else
 * the gateway, with the immutable refund id as the idempotency key. Shared
 * by staff refunds and the learner's own, so the two cannot drift.
 */
async function submitQueuedRefund<R extends { refundId: string }>(args: {
  refund: R;
  order: PaymentOrder;
  amountPaise: number;
  storedReason: string;
  reasonCode: string | null;
  railPreference?: "cash" | "credit";
  trustedPayments: ReturnType<typeof serviceStore>["payments"];
}) {
  const { refund, order, amountPaise, storedReason, reasonCode, railPreference, trustedPayments } = args;

  /**
   * ═════════════════════════════════════════════════════════════════════
   *  CASH OR CREDIT (159), DECIDED HERE BECAUSE NOTHING ELSE WAS DECIDING IT
   * ═════════════════════════════════════════════════════════════════════
   *  159 built `resolve_refund_rail` and `settle_refund_as_credit`, and
   *  until now neither had a caller: every refund went to the gateway as
   *  cash and the rail could only ever be reached by an admin hand-adjusting
   *  a balance. The rail existed and was not a rail.
   *
   *  ⚠️  AFTER THE INTENT, BEFORE THE GATEWAY. The intent is the immutable
   *      record that money is owed, and it must exist whichever way the
   *      money travels — so the rail cannot be decided earlier. And once
   *      Razorpay has the request the decision is gone, so it cannot be
   *      decided later. There is exactly one correct place and this is it.
   *
   *  ⚠️  NON-DELIVERY IS CASH AND `settle_refund_as_credit` ENFORCES THAT
   *      ITSELF, raising `CASH_REQUIRED` unless the learner explicitly
   *      asked. This code passes the learner's own request through rather
   *      than deciding for them: refusing somebody who WANTS credit is
   *      paternalism about their money, and defaulting them into it is the
   *      thing that turns a refund into a complaint.
   *
   *  ⚠️  FAILS TOWARD CASH. Every error path below falls through to the
   *      gateway. A learner ending up with money they did not expect is
   *      recoverable; a learner ending up with a voucher they did not ask
   *      for is a chargeback and a review.
   */
  const railed = await settleAsCreditIfThatIsTheRail({
    refundId: refund.refundId,
    learnerId: order.learnerId,
    mentorId: order.mentorId,
    reasonCode,
    preference: railPreference,
    trustedPayments,
  });
  if (railed) return { ...refund, ...railed };

  const gatewayPaymentId = order.gatewayPaymentId ??
    (payments().dryRun ? order.gatewayOrderId ?? `mock_payment_${order.id}` : null);
  if (!gatewayPaymentId) {
    /**
     * 267. Unreachable through the two entry points above, which refuse
     * first. Kept for any caller that reaches this without them: the intent
     * already exists, so it is PARKED — still pending (its money stays
     * reserved), listed for finance, and back in the queue the moment the
     * id arrives — rather than recorded as a gateway failure and thrown,
     * which is what exhausted it and stranded the money.
     */
    await trustedPayments.parkRefundAwaitingPaymentReference(refund.refundId, MISSING_PAYMENT_ID_NOTE);
    return { ...refund, gatewayRefundId: null, status: "pending" as const, awaitingPaymentReference: true };
  }

  try {
    // 285: STICKY. The refund goes to the provider that took the money —
    // `order.gateway` — whatever the admin console names today.
    const submitted = await providerForGateway(order.gateway).refund({
      gatewayPaymentId,
      // Cashfree refunds are addressed by ORDER; Razorpay ignores this.
      gatewayOrderId: order.gatewayOrderId,
      // The amount the LEDGER holds — for a learner's refund, the one the
      // policy computed, not anything the caller sent.
      amountPaise,
      reason: storedReason,
      // The immutable internal refund id is the gateway idempotency key.
      // A browser retry, worker retry or timeout can therefore never create
      // a second refund for the same ledger intent.
      idempotencyKey: refund.refundId,
    });
    await trustedPayments.recordRefundGatewayResult({
      refundId: refund.refundId,
      gatewayRefundId: submitted.gatewayRefundId,
      success: true,
      error: null,
    });
    return { ...refund, gatewayRefundId: submitted.gatewayRefundId, status: "pending" as const };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await trustedPayments.recordRefundGatewayResult({
      refundId: refund.refundId, gatewayRefundId: null, success: false, error: message,
    });
    // The money is still reserved and migration 138 has scheduled a bounded
    // retry using this same immutable refund id as the provider idempotency
    // key. Returning the queued state is more accurate than telling the user
    // the refund failed and inviting a second request for the same balance.
    return {
      ...refund, gatewayRefundId: null, status: "pending" as const,
      retryScheduled: true,
    };
  }
}

/** 285: which provider bound an order, or null when it cannot be read (the caller falls back). */
async function gatewayOfOrder(
  trustedPayments: ReturnType<typeof serviceStore>["payments"],
  orderId: string,
): Promise<string | null> {
  try {
    return (await trustedPayments.order(orderId))?.gateway ?? null;
  } catch {
    return null;
  }
}

/**
 * Recover refund submissions after process crashes, provider timeouts, or
 * transient gateway failures. The DB atomically leases due intents; every
 * provider attempt reuses refund.id as the idempotency key.
 */
export async function retryPendingRefunds(limit = 100): Promise<{
  claimed: number; submitted: number; retryScheduled: number;
  /** 267: parked, because the order has no captured payment id yet. */
  awaitingPaymentReference: number;
}> {
  if (!(await isEnabled("enableRefunds"))) {
    return { claimed: 0, submitted: 0, retryScheduled: 0, awaitingPaymentReference: 0 };
  }

  const trustedPayments = serviceStore().payments;
  const due = await trustedPayments.claimRefundsDueForSubmission(limit);
  let submitted = 0;
  let retryScheduled = 0;
  let awaitingPaymentReference = 0;

  for (const refund of due) {
    const gatewayPaymentId = refund.gatewayPaymentId ??
      (payments().dryRun ? refund.gatewayOrderId ?? `mock_payment_${refund.orderId}` : null);
    if (!gatewayPaymentId) {
      /**
       * 267. NOT a provider failure, so it is not recorded as one. 138
       * counted five of these and then marked the refund failed, which
       * released the money it reserved and took it off this sweep for ever.
       * Parked, it stays reserved, finance sees it (admin queue and the
       * reconciliation page), and a trigger puts it back in this queue the
       * moment the order's payment id arrives. Parking twice is a no-op.
       */
      await trustedPayments.parkRefundAwaitingPaymentReference(refund.refundId, MISSING_PAYMENT_ID_NOTE);
      awaitingPaymentReference += 1;
      continue;
    }

    try {
      // 285: STICKY — the provider that bound this refund's order. A row
      // whose order cannot be read is sent where it always was (`payments()`).
      const provider = providerForGateway(await gatewayOfOrder(trustedPayments, refund.orderId));
      const result = await provider.refund({
        gatewayPaymentId, gatewayOrderId: refund.gatewayOrderId, amountPaise: refund.amountPaise, reason: refund.reason,
        idempotencyKey: refund.refundId,
      });
      await trustedPayments.recordRefundGatewayResult({
        refundId: refund.refundId, gatewayRefundId: result.gatewayRefundId,
        success: true, error: null,
      });
      submitted += 1;
    } catch (error) {
      await trustedPayments.recordRefundGatewayResult({
        refundId: refund.refundId, gatewayRefundId: null, success: false,
        error: error instanceof Error ? error.message : String(error),
      });
      retryScheduled += 1;
    }
  }

  return { claimed: due.length, submitted, retryScheduled, awaitingPaymentReference };
}

/**
 * Release a mentor tranche. Admin-only, only from held funds, only after
 * delivery, and only if the gateway has cleared their KYC — all re-checked
 * inside the RPC rather than trusted from here.
 */
export async function releasePayout(orderId: string, tranche = 1) {
  if (!(await isEnabled("enablePayouts"))) {
    throw new DataError("FEATURE_DISABLED", "Payouts are switched off.");
  }

  const data = store();

  /**
   * ⚠️  283. NOTHING IS RELEASED THAT NOTHING COULD SEND. Under `automatic`
   *     the payout provider is a placeholder until a payout account exists,
   *     so a release would write a payout no adapter can pay and that, being
   *     sticky, a switch back to manual could not rescue. Refused here, before
   *     any row is written. An unreadable method raises CONFIGURATION_REQUIRED
   *     from the read itself, and the release function refuses it again.
   */
  const methodSettings = await data.payoutMethods.settings();
  if (methodSettings.method === "automatic" && !payoutProvider().ready) {
    throw new DataError("CONFIGURATION_REQUIRED", AUTOMATIC_PAYOUTS_UNAVAILABLE);
  }

  /**
   * ⚠️  ALWAYS THROUGH THE SPLIT PATH, and that is a bug fix rather than a
   *     preference. This called `payments.releasePayout` directly, which is
   *     the UNSPLIT function — so on a co-taught session the lead was paid
   *     the whole mentor amount and the co-mentor's agreed share went to the
   *     wrong person. F45 was reachable in the database and unreachable from
   *     the app, which is the worst combination: the schema, the RPC and the
   *     tests all said co-teaching worked.
   *
   *     `release_split_payout` falls through to the ordinary release when
   *     there are no accepted co-mentors, so routing everything through it
   *     removes the decision instead of moving it somewhere else.
   */
  const result = await data.community.releaseSplitPayout(orderId, tranche);
  // 283. What the release wrote on its rows; the setting is only the fallback.
  let payoutMethod = methodSettings.method;

  const order = await data.payments.order(orderId);
  if (!order) return { ...result, payoutMethod };

  for (const split of result.splits) {
    // TDS is a separate, dormant payout control. GST invoice presentation and
    // payout withholding are different operational decisions and must never
    // be coupled. When the admin flag is OFF (the shipped default), no TDS
    // mutation runs and the payout remains gross minus the platform fee.
    // When enabled in future, apply it per payout because each co-mentor's
    // threshold and deduction are their own.
    if (await isEnabled("enableTdsDeductions")) {
      try {
        await data.finance.applyTds(split.payoutId);
      } catch (e) {
        // Never transfer the gross amount when the tax ledger could not be
        // finalised. A payout that is visible as failed is recoverable; a
        // silently overpaid payout is not.
        const reason = `TDS calculation failed: ${e instanceof Error ? e.message : String(e)}`;
        console.error("[payments]", reason);
        await recordPayoutFailure(split.payoutId, reason);
        continue;
      }
    }

    // Read the payout again after TDS is applied. `split.amountPaise` is
    // gross; the Route transfer must send the persisted NET amount.
    const payout = await data.payments.payoutById(split.payoutId);
    if (!payout) {
      await recordPayoutFailure(split.payoutId, "Payout ledger row is missing after release.");
      continue;
    }

    /**
     * ⚠️  267. THE LEDGER ROW NAMES THE PAYEE, NOT THE ORDER.
     *
     *     This used `split.mentorId ?? order.mentorId`, and an ordinary
     *     release returned no mentor id — so every single-partner payout was
     *     sent to the ORDER's partner. After a handover the stage belongs to
     *     whoever teaches the class now (`release_payout` writes them on the
     *     row), and the Route transfer would have paid the partner who left.
     *     The payout row is the record the database wrote; it is the one
     *     thing here that cannot disagree with who was released the money.
     */
    if (split.mentorId && split.mentorId !== payout.mentorId) {
      await recordPayoutFailure(split.payoutId, "The release and its payout row name different partners.");
      continue;
    }

    /**
     * 283. ONLY A ROUTE PAYOUT IS SENT FROM HERE, and the row says which it
     *      is — never the setting, which may have changed since the release
     *      read it. A manual payout waits under Tutors to pay until finance
     *      records the reference; an automatic one waits for its schedule.
     *      Neither is a failure, so neither is recorded as one.
     */
    payoutMethod = payout.payoutMethod;
    if (payout.payoutMethod !== "route") continue;

    // ⚠️  EACH MENTOR'S OWN ACCOUNT. Paying a co-mentor's share to the
    //     lead's linked account would move real money to the wrong person
    //     and reconcile cleanly against our own ledger.
    const account = await data.payments.payoutAccount(payout.mentorId);
    if (!account) {
      await recordPayoutFailure(
        split.payoutId,
        "The Learning Partner has no approved Razorpay linked account."
      );
      continue;
    }

    // A Route transfer is funded from the captured learner payment. The
    // mock provider accepts a deterministic placeholder, but a real
    // Razorpay transfer must never silently fall back to an order id.
    const gatewayPaymentId = order.gatewayPaymentId ??
      (payments().dryRun ? `mock_payment_${order.id}` : null);
    if (!gatewayPaymentId) {
      await recordPayoutFailure(split.payoutId, "Captured gateway payment id is missing.");
      continue;
    }

    // The AGGREGATOR moves the money to the Learning Partner. It does not
    // pass through MentorPool at any point. A failure is recorded, not
    // swallowed; a success is attached to the immutable payout row.
    try {
      const submitted = await payments().payout({
        gatewayPaymentId,
        gatewayAccountRef: account.gatewayAccountRef,
        amountPaise: payout.netPaise,
        reference: split.payoutId,
      });
      await serviceStore().payments.recordPayoutGatewaySuccess({
        payoutId: split.payoutId,
        gatewayPayoutId: submitted.gatewayPayoutId,
      });
    } catch (e) {
      console.error("[payments] gateway payout failed", e);
      await recordPayoutFailure(split.payoutId, String(e instanceof Error ? e.message : e));
    }
  }

  return { ...result, payoutMethod };
}

/**
 * Record a failed payout and tell the mentor.
 *
 * The amount stays attributable to them and the row stays. What changes is
 * the attempt count and the next retry time — and after the final attempt
 * `nextRetryAt` becomes null, which is what puts it in the admin queue
 * rather than in a loop.
 */
export async function recordPayoutFailure(payoutId: string, reason: string) {
  const data = serviceStore();
  const result = await data.finance.recordPayoutFailure(payoutId, reason);

  const payout = await data.payments.payoutById(payoutId);
  if (payout) {
    await notify({
      userId: payout.mentorId,
      eventType: "payout_failed",
      // One notification per attempt, not one per payout: the mentor needs
      // to know it failed again, and the attempt number keeps it unique.
      entityId: `${payoutId}:${result.attempt}`,
      payload: { amountPaise: payout.amountPaise, reason },
    });
  }

  return result;
}

/**
 * Retry everything due.
 *
 * Exhausted payouts are surfaced rather than retried — they belong in the
 * admin queue. Nothing is written off here, ever.
 */
export async function retryFailedPayouts(): Promise<{
  retried: number; exhausted: number; stillFailing: number;
}> {
  if (!(await isEnabled("enablePayouts"))) {
    return { retried: 0, exhausted: 0, stillFailing: 0 };
  }

  const data = serviceStore();
  const due = await data.finance.payoutsDueForRetry();

  let retried = 0;
  let stillFailing = 0;
  const exhausted = due.filter((p) => p.exhausted).length;

  for (const p of due) {
    if (p.exhausted) continue;

    // 283. The claim takes route payouts only; this is the second lock on
    // that door. A Route transfer must never pay a payout released by hand.
    const claimedRow = await data.payments.payoutById(p.id);
    if (claimedRow && claimedRow.payoutMethod !== "route") continue;

    const account = await data.payments.payoutAccount(p.mentorId);
    const payout = await data.payments.payoutById(p.id);
    if (!account || !payout || !payout.orderId) {
      stillFailing += 1;
      await recordPayoutFailure(p.id, "Payout account or source order is missing.");
      continue;
    }

    const order = await data.payments.order(payout.orderId);
    const gatewayPaymentId = order?.gatewayPaymentId ??
      (payments().dryRun && order ? `mock_payment_${order.id}` : null);
    if (!gatewayPaymentId) {
      stillFailing += 1;
      await recordPayoutFailure(p.id, "Captured gateway payment id is missing.");
      continue;
    }

    /**
     * ⚠️  THE RETRY PATH BYPASSED TDS ENTIRELY, UNDOING THE RELEASE PATH'S
     *     MOST DELIBERATE GUARD.
     *
     *     `releasePayout` applies TDS before transferring and, if that
     *     calculation fails, FAILS the payout rather than sending the gross
     *     amount — its comment says why: "a payout that is visible as failed
     *     is recoverable; a silently overpaid payout is not."
     *
     *     That failed payout then lands in this sweep, which read
     *     `payout.netPaise` and transferred it. With no TDS ledger row,
     *     `net_paise` still equals the GROSS amount — so the retry paid out
     *     in full exactly the payout the release refused to pay in full. The
     *     guard held for one attempt and was reversed by the next.
     *
     *     Applying it here closes that. `apply_payout_tds` is idempotent by
     *     unique constraint on `tds_ledger.payout_id` — "asking twice is a
     *     no-op rather than a double deduction" — so a payout that already
     *     has TDS is unaffected, which is what makes it safe to call on
     *     every attempt rather than trying to detect which attempt this is.
     *
     *     Dormant today: `enableTdsDeductions` ships off, so this is a
     *     landmine being removed rather than a live leak being stopped.
     */
    if (await isEnabled("enableTdsDeductions")) {
      try {
        await data.finance.applyTds(p.id);
      } catch (e) {
        stillFailing += 1;
        await recordPayoutFailure(
          p.id,
          `TDS calculation failed: ${e instanceof Error ? e.message : String(e)}`
        );
        continue;
      }
    }

    // Re-read AFTER TDS: the row fetched above still carries the pre-
    // deduction net, and sending that is the whole defect.
    const settled = await data.payments.payoutById(p.id);
    if (!settled) {
      stillFailing += 1;
      await recordPayoutFailure(p.id, "Payout ledger row is missing after TDS.");
      continue;
    }

    try {
      const submitted = await payments().payout({
        gatewayPaymentId,
        gatewayAccountRef: account.gatewayAccountRef,
        amountPaise: settled.netPaise,
        reference: p.id,
      });
      await data.payments.recordPayoutGatewaySuccess({
        payoutId: p.id,
        gatewayPayoutId: submitted.gatewayPayoutId,
      });
      retried += 1;
    } catch (e) {
      stillFailing += 1;
      await recordPayoutFailure(p.id, String(e instanceof Error ? e.message : e));
    }
  }

  return { retried, exhausted, stillFailing };
}

/**
 * 283. Send the automatic payouts that are due, through the payout provider.
 *
 * The schedule and the hold (a pending refund, an open dispute or recovery
 * case, a payouts hold) are decided in Postgres by
 * `claim_due_automatic_payouts`; this only sends what it was handed.
 *
 * ⚠️  WHILE THE PROVIDER IS A PLACEHOLDER NOTHING IS CLAIMED. The queue is
 *     read so the cron report says how much is waiting, and the claim is
 *     never made, so no row moves to `processing` and no attempt is spent
 *     on a send that cannot happen.
 */
export async function runAutomaticPayouts(): Promise<{
  due: number; held: number; sent: number; failed: number; notSentReason: string | null;
}> {
  if (!(await isEnabled("enablePayouts"))) {
    return { due: 0, held: 0, sent: 0, failed: 0, notSentReason: "Payouts are switched off." };
  }
  const data = serviceStore();
  const queue = await data.payoutMethods.automaticQueue(500);
  const held = queue.filter((q) => q.holdReasons.length > 0).length;
  const due = queue.filter((q) => q.isDue && q.holdReasons.length === 0 && q.hasUpi && q.status !== "processing").length;

  const provider = payoutProvider();
  if (!provider.ready) {
    return { due, held, sent: 0, failed: 0, notSentReason: provider.notReadyReason };
  }

  let sent = 0;
  let failed = 0;
  for (const c of await data.payoutMethods.claimDueAutomatic(50)) {
    try {
      const r = await provider.send({ reference: c.payoutId, amountPaise: c.owedPaise, vpa: c.vpa });
      await data.payments.recordPayoutGatewaySuccess({ payoutId: c.payoutId, gatewayPayoutId: r.providerPayoutId });
      sent += 1;
    } catch (e) {
      failed += 1;
      await recordPayoutFailure(c.payoutId, String(e instanceof Error ? e.message : e));
    }
  }
  return { due, held, sent, failed, notSentReason: null };
}
