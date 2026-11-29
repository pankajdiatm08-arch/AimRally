/**
 * Razorpay adapter — the licensed aggregator.
 *
 * Plain fetch against their HTTP API, not their SDK, so this file needs no
 * lint exemption and carries no vendor types outward.
 *
 * ROUTE is what keeps money out of our account: the aggregator settles the
 * mentor's share directly to the mentor's linked account and our commission
 * to ours, in one transfer instruction. We never hold the learner's money
 * and therefore never need a PPI licence.
 */
import { createHmac, timingSafeEqual } from "crypto";
import {
  verifyHmac, type CheckoutHandoff, type CreatedOrder, type PaymentProvider, type SelfCheckResult, type WebhookVerdict,
} from "./provider";

const API = "https://api.razorpay.com/v1";

function credentials(): { key: string; secret: string } {
  const key = process.env.RAZORPAY_KEY_ID;
  const secret = process.env.RAZORPAY_KEY_SECRET;
  if (!key || !secret) {
    throw new Error("RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET are required for live payments.");
  }
  return { key, secret };
}

function authHeader(): string {
  const { key, secret } = credentials();
  return `Basic ${Buffer.from(`${key}:${secret}`).toString("base64")}`;
}


/** Verify the browser checkout response before treating it as a genuine Razorpay handoff.
 * This confirms only that Razorpay signed the browser result. The signed webhook remains
 * the source of truth for moving the order into paid_held.
 */
export function verifyRazorpayCheckoutSignature(input: {
  gatewayOrderId: string; paymentId: string; signature: string;
}): boolean {
  const { secret } = credentials();
  const expected = createHmac("sha256", secret)
    .update(`${input.gatewayOrderId}|${input.paymentId}`)
    .digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(input.signature, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

export const razorpayProvider: PaymentProvider & { readonly gateway: "razorpay" } = {
  gateway: "razorpay",
  dryRun: false,

  async createOrder({ orderId, amountPaise, notes }): Promise<CreatedOrder> {
    const res = await fetch(`${API}/orders`, {
      method: "POST",
      headers: { Authorization: authHeader(), "Content-Type": "application/json" },
      body: JSON.stringify({
        // Razorpay's `amount` is already in the smallest unit — paise — so
        // it lines up with rule 1 with no conversion, which is one fewer
        // place a rounding error can hide.
        amount: amountPaise,
        currency: "INR",
        receipt: orderId,
        notes: notes ?? {},
      }),
    });
    if (!res.ok) throw new Error(`razorpay_order_${res.status}`);
    const data = (await res.json()) as { id: string; amount: number };
    const publicKey = process.env.RAZORPAY_KEY_ID ?? null;
    return {
      gatewayOrderId: data.id,
      amountPaise: data.amount,
      publicKey,
      // 285: the same two fields the sheet has always been opened with.
      handoff: { kind: "modal", sdk: "razorpay", publicKey, gatewayOrderId: data.id },
    };
  },

  /** Razorpay reopens an order by id; nothing to fetch. */
  async resumeCheckout({ gatewayOrderId }): Promise<CheckoutHandoff> {
    return { kind: "modal", sdk: "razorpay", publicKey: process.env.RAZORPAY_KEY_ID ?? null, gatewayOrderId };
  },

  /**
   * 285. Zero money: an authenticated read (`GET /orders?count=1` lists, it
   * creates nothing), then this adapter's own webhook verification against
   * a body signed with the configured secret, and the same body tampered.
   */
  async selfCheck(): Promise<SelfCheckResult> {
    const key = process.env.RAZORPAY_KEY_ID ?? "";
    const mode = key.startsWith("rzp_test_") ? "test" : key.startsWith("rzp_live_") ? "live" : null;
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
    if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) {
      return { passed: false, mode, detail: "RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET are not configured." };
    }
    if (!secret) return { passed: false, mode, detail: "RAZORPAY_WEBHOOK_SECRET is not configured." };
    let status: number;
    try {
      status = (await fetch(`${API}/orders?count=1`, { headers: { Authorization: authHeader() } })).status;
    } catch {
      return { passed: false, mode, detail: "Could not reach Razorpay's API." };
    }
    if (status !== 200) return { passed: false, mode, detail: `Razorpay's API rejected these keys (HTTP ${status}).` };

    const body = JSON.stringify({ event: "payment.captured", payload: { payment: { entity: { id: "pay_selfcheck", order_id: "order_selfcheck", amount: 100 } } } });
    const signature = createHmac("sha256", secret).update(body).digest("hex");
    const signed = razorpayProvider.verifyWebhook(body, signature);
    const tampered = razorpayProvider.verifyWebhook(body.replace('"amount":100', '"amount":101'), signature);
    if (!signed.valid || tampered.valid) {
      return { passed: false, mode, detail: "Webhook verification did not accept its own signature, or accepted a tampered body." };
    }
    return { passed: true, mode, detail: "Keys accepted by Razorpay's API; webhook signatures verify and a tampered body is refused." };
  },

  verifyWebhook(rawBody, signature): WebhookVerdict {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
    if (!secret) {
      // Fail closed: an unverifiable webhook must never move money.
      return {
        valid: false, externalEventId: "", eventType: "",
        gatewayOrderId: null, amountPaise: null,
        reason: "RAZORPAY_WEBHOOK_SECRET is not set",
      };
    }

    const valid = verifyHmac(rawBody, signature, secret);

    let body: {
      event?: string;
      payload?: {
        payment?: { entity?: { id?: string; order_id?: string; amount?: number } };
        refund?: { entity?: { id?: string; payment_id?: string; amount?: number } };
        order?: { entity?: { id?: string; amount?: number; amount_paid?: number } };
      };
    } = {};
    try {
      /**
       * ⚠️  null AND ARRAYS ARE VALID JSON AND ARE NOT OBJECTS.
       *
       *     `JSON.parse("null")` returns null, the catch below never fires,
       *     and the next property access throws a TypeError that escapes as
       *     a 500 from the money webhook — which tells the gateway to retry
       *     forever. Same defect as the mock provider; both were found by
       *     one unauthenticated request with the body `null`.
       */
      const raw: unknown = JSON.parse(rawBody);
      if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
        return { valid: false, externalEventId: "", eventType: "", gatewayOrderId: null, amountPaise: null, reason: "body is not a JSON object" };
      }
      body = raw as typeof body;
    } catch {
      return { valid: false, externalEventId: "", eventType: "", gatewayOrderId: null, amountPaise: null, reason: "unparseable body" };
    }

    const eventType = body.event ?? "";
    const payment = body.payload?.payment?.entity;
    const refund = body.payload?.refund?.entity;
    const order = body.payload?.order?.entity;
    // Razorpay does not expose a separate webhook-delivery id. The same
    // entity can legitimately emit several event types (for example
    // payment.authorized and payment.captured), so the entity id alone is
    // not an idempotency key. Event type + entity id is stable across
    // retries and distinct across state transitions.
    const entityId = refund?.id ?? payment?.id ?? order?.id ?? "";
    const externalEventId = entityId && eventType ? `${eventType}:${entityId}` : "";
    const amount = refund?.amount ?? payment?.amount ?? order?.amount_paid ?? order?.amount;
    return {
      valid,
      // Razorpay does not include a separate event id. Payment/refund ids
      // are stable across retries; order-only events use event+order.
      externalEventId,
      eventType,
      gatewayOrderId: payment?.order_id ?? order?.id ?? null,
      amountPaise: typeof amount === "number" ? amount : null,
      reason: valid ? undefined : "signature mismatch",
    };
  },

  async refund({ gatewayPaymentId, amountPaise, reason, idempotencyKey }) {
    const res = await fetch(`${API}/payments/${gatewayPaymentId}/refund`, {
      method: "POST",
      headers: {
        Authorization: authHeader(), "Content-Type": "application/json",
        "X-Refund-Idempotency": idempotencyKey,
      },
      body: JSON.stringify({ amount: amountPaise, notes: { reason, reference: idempotencyKey } }),
    });
    if (!res.ok) throw new Error(`razorpay_refund_${res.status}`);
    const data = (await res.json()) as { id: string };
    return { gatewayRefundId: data.id };
  },

  async payout({ gatewayPaymentId, gatewayAccountRef, amountPaise, reference }) {
    // Route transfer FROM THE CAPTURED PAYMENT. This is intentionally not
    // POST /transfers, which creates a direct transfer from an account
    // balance and would contradict the product's no-custody boundary.
    //
    // The endpoint does not expose the same idempotency header as direct
    // transfers, so recover a prior transfer by our immutable payout id
    // before creating another one. The database also records one gateway id
    // per payout, giving retries two independent guards.
    const prior = await fetch(`${API}/payments/${gatewayPaymentId}/transfers`, {
      headers: { Authorization: authHeader() },
    });
    if (prior.ok) {
      const body = (await prior.json()) as { items?: Array<{ id?: string; notes?: Record<string, string> }> };
      const existing = (body.items ?? []).find((item) => item.notes?.reference === reference);
      if (existing?.id) return { gatewayPayoutId: existing.id };
    } else if (prior.status !== 404) {
      throw new Error(`razorpay_transfer_lookup_${prior.status}`);
    }

    const res = await fetch(`${API}/payments/${gatewayPaymentId}/transfers`, {
      method: "POST",
      headers: { Authorization: authHeader(), "Content-Type": "application/json" },
      body: JSON.stringify({
        transfers: [{
          account: gatewayAccountRef,
          amount: amountPaise,
          currency: "INR",
          notes: { reference },
          on_hold: false,
        }],
      }),
    });
    if (!res.ok) throw new Error(`razorpay_payment_transfer_${res.status}`);
    const data = (await res.json()) as {
      items?: Array<{ id?: string }>;
      transfers?: Array<{ id?: string }>;
      id?: string;
    };
    const id = data.items?.[0]?.id ?? data.transfers?.[0]?.id ?? data.id;
    if (!id) throw new Error("razorpay_payment_transfer_missing_id");
    return { gatewayPayoutId: id };
  },

  /**
   * Their ledger for one day.
   *
   * ⚠️  THROWS on any failure — a non-200, a parse error, anything. It must
   *     never degrade to an empty array: reconciliation reads "no rows" as
   *     "the aggregator has no record of these orders" and raises a
   *     phantom_order for every one of them. A transport failure would
   *     then look like the aggregator losing our entire day's takings.
   *
   * Paginated: Razorpay caps `count` at 100, and a day with more than 100
   * orders reconciling only its first 100 is worse than not reconciling.
   */
  async settlementReport(date) {
    const fromDate = new Date(`${date}T00:00:00.000Z`);
    const toDate = new Date(`${date}T23:59:59.999Z`);
    if (!Number.isFinite(fromDate.getTime()) || !Number.isFinite(toDate.getTime())) {
      throw new Error("razorpay_reconciliation_invalid_date");
    }
    const from = Math.floor(fromDate.getTime() / 1000);
    const to = Math.floor(toDate.getTime() / 1000);

    type Payment = {
      id: string; order_id?: string | null; status: string; amount: number;
      amount_refunded?: number;
    };
    type Refund = { id: string; payment_id: string; status: string; amount: number };
    const rows = new Map<string, {
      gatewayOrderId: string; status: string; amountPaise: number; refundedPaise: number;
    }>();
    const paymentCache = new Map<string, Payment>();

    const request = async <T>(url: string): Promise<T> => {
      const res = await fetch(url, { headers: { Authorization: authHeader() } });
      if (!res.ok) throw new Error(`razorpay_reconciliation_${res.status}`);
      return (await res.json()) as T;
    };
    const rank = (status: string) => status === "captured" ? 3 : status === "authorized" ? 2 : status === "failed" ? 1 : 0;
    const mergePayment = (payment: Payment) => {
      if (!payment.order_id) return;
      paymentCache.set(payment.id, payment);
      const current = rows.get(payment.order_id);
      const candidate = {
        gatewayOrderId: payment.order_id,
        status: payment.status,
        amountPaise: payment.amount,
        refundedPaise: Math.max(0, Number(payment.amount_refunded ?? 0)),
      };
      if (!current || rank(candidate.status) > rank(current.status)) rows.set(payment.order_id, candidate);
      else if (rank(candidate.status) === rank(current.status)) {
        current.refundedPaise = Math.max(current.refundedPaise, candidate.refundedPaise);
      }
    };

    // Payment entities carry `amount_refunded`; order entities do not.
    // Fetching payments therefore avoids reporting every refunded order as
    // fully paid. Pagination is mandatory because Razorpay caps a page.
    const PAGE = 100;
    for (let skip = 0; ; skip += PAGE) {
      const data = await request<{ items?: Payment[] }>(
        `${API}/payments?from=${from}&to=${to}&count=${PAGE}&skip=${skip}`
      );
      const items = data.items ?? [];
      for (const payment of items) mergePayment(payment);
      if (items.length < PAGE) break;
    }

    // A refund can be created for a payment from an earlier day. Include
    // those affected orders in today's report by resolving the payment id.
    const refundPaymentIds = new Set<string>();
    for (let skip = 0; ; skip += PAGE) {
      const data = await request<{ items?: Refund[] }>(
        `${API}/refunds?from=${from}&to=${to}&count=${PAGE}&skip=${skip}`
      );
      const items = data.items ?? [];
      for (const refund of items) {
        if (refund.status === "processed" && refund.payment_id) refundPaymentIds.add(refund.payment_id);
      }
      if (items.length < PAGE) break;
    }
    for (const paymentId of refundPaymentIds) {
      let payment = paymentCache.get(paymentId);
      if (!payment) payment = await request<Payment>(`${API}/payments/${paymentId}`);
      mergePayment(payment);
    }

    return [...rows.values()];
  },
};
