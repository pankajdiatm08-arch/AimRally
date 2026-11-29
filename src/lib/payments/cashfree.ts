/**
 * ═══════════════════════════════════════════════════════════════════════
 *  CASHFREE ADAPTER — Payment Gateway API, version 2023-08-01
 * ═══════════════════════════════════════════════════════════════════════
 *  Plain fetch against their HTTP API, not their SDK, so this file needs no
 *  lint exemption and carries no vendor types outward — the same choice as
 *  `razorpay.ts`.
 *
 *  ⚠️  WRITTEN FROM CASHFREE'S PUBLIC DOCS, NOT FROM A LIVE ACCOUNT. On
 *      16 Oct 2026 no Cashfree keys of any kind existed for this project,
 *      so every request and response shape below is exercised only against
 *      fixtures built from the documented formats (`cashfree.test.ts`). The
 *      sandbox walk-through in docs/PAYMENTS_GATEWAY_SWITCH.md §4 step 3 is
 *      what turns "documented" into "true"; `selfCheck` is the first rung of
 *      it and the admin switch refuses Cashfree until that has passed.
 *
 *  WHAT EACH PIECE DOES, AND THE RULE IT KEEPS
 *
 *  · Money units (rule 1). Our amounts are integer paise; Cashfree's
 *    `order_amount` / `payment_amount` / `refund_amount` are rupees. The
 *    conversion happens HERE ONLY, through strings, never through float
 *    arithmetic: `paiseToRupees` formats `12345` as `"123.45"`, and
 *    `rupeesToPaise` reads `123.45` back as `12345` or refuses it.
 *
 *  · createOrder sends OUR order id as their `order_id`, so a retried
 *    create is idempotent at the gateway (409 → the existing order is read
 *    back and its amount checked). The browser handoff is the order's
 *    `payment_session_id`, opened by their JS SDK as a modal.
 *
 *  · verifyWebhook: base64 HMAC-SHA256 of `x-webhook-timestamp` + the RAW
 *    body, keyed with the API secret, compared in constant time. Their
 *    event names are translated into the vocabulary `handleWebhook` and
 *    `record_payment_event` already act on, and the ids it needs are
 *    handed over explicitly (`gatewayPaymentId`, `gatewayRefundId`) rather
 *    than by rebuilding a Razorpay-shaped payload.
 *
 *  · refund is keyed by ORDER at Cashfree. OUR refund id is sent as their
 *    `refund_id` and as `x-idempotency-key`, so a retry can never refund
 *    twice, and it is the id recorded against the refund (285's pattern
 *    for Cashfree refund ids is a uuid — ours).
 *
 *  · payout is NOT implemented. Cashfree's split product (Easy Split) needs
 *    every partner re-onboarded as a Cashfree vendor, which is the payout
 *    work in §2.2 of the switch doc. Until then a payout for a Cashfree
 *    order is refused and recorded as a failed payout (it retries, then
 *    lands in the admin queue); no money moves from any balance (rule 10).
 *
 *  · settlementReport reads Cashfree's view of each of OUR Cashfree orders
 *    for the day. Every Cashfree order id IS one of our order ids, so there
 *    is no order of theirs we could fail to ask about. Throws, never [].
 * ═══════════════════════════════════════════════════════════════════════
 */
import { createHmac, randomUUID, timingSafeEqual } from "crypto";
import {
  PaymentGatewayNotConfiguredError,
  type CheckoutCustomer,
  type CreatedOrder,
  type PaymentProvider,
  type SelfCheckResult,
  type SettlementRow,
  type WebhookHeaders,
  type WebhookVerdict,
} from "./provider";
import type { CheckoutHandoff } from "./handoff";

/** Pinned. A Cashfree version bump changes response shapes; it must be a deliberate edit. */
export const CASHFREE_API_VERSION = "2023-08-01";

const BASE = {
  sandbox: "https://sandbox.cashfree.com/pg",
  production: "https://api.cashfree.com/pg",
} as const;

type CashfreeEnvironment = keyof typeof BASE;

// ── money at the boundary (rule 1) ──────────────────────────────────────

/** `12345` → `"123.45"`. Integer arithmetic only; refuses anything that is not a positive integer. */
export function paiseToRupees(paise: number): string {
  if (!Number.isSafeInteger(paise) || paise <= 0) {
    throw new Error("cashfree_amount_must_be_positive_integer_paise");
  }
  const whole = Math.floor(paise / 100);
  const fraction = paise % 100;
  return `${whole}.${String(fraction).padStart(2, "0")}`;
}

/**
 * Cashfree's rupee amount → integer paise, or null when it is not one.
 *
 * Read through its decimal TEXT, never multiplied as a float: `0.29 * 100`
 * is `28.999999999999996`. A JSON number prints as the shortest text that
 * round-trips, so `123.45` arrives here as the string "123.45". More than
 * two decimals, an exponent, a sign or NaN is refused, never rounded.
 */
export function rupeesToPaise(value: unknown): number | null {
  const text = typeof value === "number"
    ? (Number.isFinite(value) ? String(value) : "")
    : typeof value === "string" ? value.trim() : "";
  const m = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(text);
  if (!m) return null;
  const whole = Number(m[1]);
  const fraction = Number((m[2] ?? "").padEnd(2, "0"));
  return whole * 100 + fraction;
}

/**
 * The JSON number for an amount. `Number("123.45")` serialises back as
 * exactly `123.45`, so the float exists only as transport text — no
 * arithmetic is ever done on it.
 */
const rupeeAmount = (paise: number): number => Number(paiseToRupees(paise));

// ── configuration ───────────────────────────────────────────────────────

/** `CASHFREE_ENV`: sandbox or production. Anything else refuses — it never guesses (rule 7). */
export function cashfreeEnvironment(raw: string | undefined = process.env.CASHFREE_ENV): CashfreeEnvironment | null {
  const v = (raw ?? "").trim().toLowerCase();
  if (v === "sandbox" || v === "test") return "sandbox";
  if (v === "production" || v === "prod" || v === "live") return "production";
  return null;
}

function config(operation: string): { base: string; env: CashfreeEnvironment; appId: string; secret: string } {
  const env = cashfreeEnvironment();
  const appId = process.env.CASHFREE_APP_ID?.trim();
  const secret = process.env.CASHFREE_SECRET_KEY?.trim();
  if (!env) {
    throw new PaymentGatewayNotConfiguredError("cashfree", operation,
      "CASHFREE_ENV must be `sandbox` or `production`; it is not guessed.");
  }
  if (!appId || !secret) {
    throw new PaymentGatewayNotConfiguredError("cashfree", operation,
      "CASHFREE_APP_ID and CASHFREE_SECRET_KEY are required.");
  }
  return { base: BASE[env], env, appId, secret };
}

function headers(c: { appId: string; secret: string }, extra: Record<string, string> = {}): Record<string, string> {
  return {
    "x-client-id": c.appId,
    "x-client-secret": c.secret,
    "x-api-version": CASHFREE_API_VERSION,
    "Content-Type": "application/json",
    Accept: "application/json",
    ...extra,
  };
}

const enc = encodeURIComponent;

/**
 * Raised when Cashfree needs something about the payer we do not have.
 * Its own code, so the learner reads "add a mobile number" (humanise in
 * lib/api/response.ts) instead of a 500 — and nothing was charged.
 */
export class CashfreeCustomerError extends Error {
  readonly code = "PHONE_REQUIRED_FOR_PAYMENT" as const;
}

/** Cashfree requires a phone on every order. Indian mobile, last ten digits. */
export function customerDetails(customer: CheckoutCustomer | undefined, learnerId: string): Record<string, string> {
  const digits = (customer?.phone ?? "").replace(/\D/g, "");
  const phone = digits.length >= 10 ? digits.slice(-10) : "";
  if (!phone) {
    throw new CashfreeCustomerError(
      "A mobile number is needed on your account to pay. Add one in your settings — nothing has been charged.",
    );
  }
  const details: Record<string, string> = {
    // Their customer_id allows letters, digits, `_` and `-`, up to 50 —
    // a uuid fits, and it names nobody.
    customer_id: (customer?.id ?? learnerId).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 50),
    customer_phone: phone,
  };
  if (customer?.email) details.customer_email = customer.email;
  if (customer?.name) details.customer_name = customer.name.slice(0, 100);
  return details;
}

type CashfreeOrder = {
  order_id?: string;
  order_amount?: number | string;
  order_currency?: string;
  order_status?: string;
  payment_session_id?: string;
};

function handoffFor(order: CashfreeOrder, env: CashfreeEnvironment): CheckoutHandoff {
  if (!order.payment_session_id) throw new Error("cashfree_order_missing_payment_session");
  return { kind: "modal", sdk: "cashfree", paymentSessionId: order.payment_session_id, mode: env };
}

/** The order we asked for, or a refusal. An amount that is not ours is never handed to a payer. */
function checkedOrder(order: CashfreeOrder, orderId: string, amountPaise: number): CashfreeOrder {
  if (order.order_id !== orderId) throw new Error("cashfree_order_id_mismatch");
  if (rupeesToPaise(order.order_amount) !== amountPaise) throw new Error("cashfree_order_amount_mismatch");
  if ((order.order_currency ?? "INR") !== "INR") throw new Error("cashfree_order_currency_mismatch");
  return order;
}

async function getOrder(c: ReturnType<typeof config>, orderId: string): Promise<CashfreeOrder> {
  const res = await fetch(`${c.base}/orders/${enc(orderId)}`, { headers: headers(c) });
  if (!res.ok) throw new Error(`cashfree_get_order_${res.status}`);
  return (await res.json()) as CashfreeOrder;
}

// ── webhooks ────────────────────────────────────────────────────────────

/** How Cashfree signs a webhook. Exported for tests and the self-check. */
export function signCashfreeWebhook(timestamp: string, rawBody: string, secret: string): string {
  return createHmac("sha256", secret).update(timestamp + rawBody).digest("base64");
}

/** Constant-time compare of two base64 signatures. `===` here leaks timing. */
function signatureMatches(expected: string, given: string | null): boolean {
  if (!given) return false;
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(given.trim(), "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

const invalid = (reason: string, eventType = ""): WebhookVerdict => ({
  valid: false, externalEventId: "", eventType, gatewayOrderId: null, amountPaise: null, reason,
});

type CashfreeWebhookBody = {
  type?: string;
  data?: {
    order?: { order_id?: string; order_amount?: number | string; order_currency?: string };
    payment?: {
      cf_payment_id?: number | string; payment_status?: string;
      payment_amount?: number | string; payment_currency?: string;
    };
    refund?: {
      cf_refund_id?: number | string; cf_payment_id?: number | string; refund_id?: string;
      order_id?: string; refund_amount?: number | string; refund_currency?: string;
      refund_status?: string;
    };
  };
};

/**
 * Their event → our vocabulary. `payment.user_dropped` and `cashfree.*`
 * are recorded and audited by `record_payment_event` and move nothing —
 * a payer closing the sheet is not a failed payment, and releasing their
 * held seat on it would punish a retry.
 */
export function cashfreeEventType(body: CashfreeWebhookBody): string {
  switch (body.type) {
    case "PAYMENT_SUCCESS_WEBHOOK": return "payment.captured";
    case "PAYMENT_FAILED_WEBHOOK": return "payment.failed";
    case "PAYMENT_USER_DROPPED_WEBHOOK": return "payment.user_dropped";
    case "REFUND_STATUS_WEBHOOK": {
      const status = (body.data?.refund?.refund_status ?? "").toUpperCase();
      if (status === "SUCCESS") return "refund.processed";
      if (status === "CANCELLED" || status === "FAILED") return "refund.failed";
      return "refund.created"; // PENDING, ONHOLD — submitted, not settled
    }
    default:
      return body.type ? `cashfree.${body.type.toLowerCase()}` : "";
  }
}

const AMOUNT_BEARING = new Set(["payment.captured", "payment.failed", "refund.processed", "refund.failed", "refund.created"]);

export function verifyCashfreeWebhook(rawBody: string, signature: string | null, hdrs?: WebhookHeaders): WebhookVerdict {
  const secret = process.env.CASHFREE_SECRET_KEY?.trim();
  // Fail closed: an unverifiable webhook must never move money.
  if (!secret) return invalid("CASHFREE_SECRET_KEY is not set");

  const timestamp = hdrs?.get("x-webhook-timestamp")?.trim() ?? "";
  /*
   * The timestamp is part of the signed material, so it must be present.
   * It is NOT used to refuse "stale" deliveries: replay is answered by the
   * unique event id (a replay records nothing and moves nothing), while an
   * age cut-off would turn Cashfree's own late retry of a capture we missed
   * into a 400 — a lost capture, which is the worse failure.
   */
  if (!/^\d{1,16}$/.test(timestamp)) return invalid("x-webhook-timestamp is missing or malformed");

  const valid = signatureMatches(signCashfreeWebhook(timestamp, rawBody, secret), signature);

  let body: CashfreeWebhookBody;
  try {
    // null and arrays are valid JSON and are not objects — see provider.ts.
    const raw: unknown = JSON.parse(rawBody);
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return invalid("body is not a JSON object");
    body = raw as CashfreeWebhookBody;
  } catch {
    return invalid("unparseable body");
  }

  const eventType = cashfreeEventType(body);
  const payment = body.data?.payment;
  const refund = body.data?.refund;
  const order = body.data?.order;

  const gatewayPaymentId = payment?.cf_payment_id ?? refund?.cf_payment_id;
  const paymentId = gatewayPaymentId === undefined || gatewayPaymentId === null ? null : String(gatewayPaymentId);
  const refundId = refund?.refund_id ? String(refund.refund_id) : null;
  const gatewayOrderId = order?.order_id ?? refund?.order_id ?? null;

  const rawAmount = refund ? refund.refund_amount : payment?.payment_amount ?? order?.order_amount;
  const amountPaise = rawAmount === undefined ? null : rupeesToPaise(rawAmount);
  const currency = refund ? refund.refund_currency : payment?.payment_currency ?? order?.order_currency;

  /*
   * ⚠️  AN AMOUNT WE CANNOT READ IS A REFUSAL, NOT A NULL. `record_payment_event`
   *     compares the amount only when one is given, so a null here would let
   *     a capture through without the mismatch check that guards every
   *     Razorpay capture. Refused, nothing moves, and reconciliation reports
   *     the order as a missed webhook for a human to look at.
   */
  if (AMOUNT_BEARING.has(eventType) && amountPaise === null) {
    return { ...invalid("amount is not a rupee amount we can read exactly", eventType) };
  }
  if (currency !== undefined && currency !== null && currency !== "INR") {
    return { ...invalid("currency is not INR", eventType) };
  }

  /*
   * Cashfree sends no delivery id. Event + entity is stable across their
   * retries and distinct across state transitions (a refund goes PENDING →
   * SUCCESS under two event types). Namespaced, because `payment_events`
   * shares one unique key across every gateway.
   */
  const entity = eventType.startsWith("refund.") ? refundId : paymentId;
  const externalEventId = valid && entity && eventType ? `cashfree:${eventType}:${entity}` : "";

  return {
    valid,
    externalEventId,
    eventType,
    gatewayOrderId,
    amountPaise,
    gatewayPaymentId: paymentId,
    gatewayRefundId: refundId,
    reason: valid ? undefined : "signature mismatch",
  };
}

// ── reconciliation helpers ──────────────────────────────────────────────

type CashfreePayment = { cf_payment_id?: number | string; payment_status?: string; payment_amount?: number | string };
type CashfreeRefund = { refund_id?: string; refund_status?: string; refund_amount?: number | string };

/** Cashfree's view of one order, in OUR status vocabulary. Throws on any failure. */
export async function cashfreeOrderStatus(gatewayOrderId: string): Promise<SettlementRow & { paymentId: string | null }> {
  const c = config("orderStatus");
  const request = async <T>(path: string): Promise<T> => {
    const res = await fetch(`${c.base}${path}`, { headers: headers(c) });
    if (!res.ok) throw new Error(`cashfree_reconciliation_${res.status}`);
    return (await res.json()) as T;
  };
  const order = await request<CashfreeOrder>(`/orders/${enc(gatewayOrderId)}`);
  const payments = await request<CashfreePayment[]>(`/orders/${enc(gatewayOrderId)}/payments`);
  const refunds = await request<CashfreeRefund[]>(`/orders/${enc(gatewayOrderId)}/refunds`);
  return summariseCashfreeOrder(gatewayOrderId, order, payments, refunds);
}

/** Pure, for tests: Cashfree's three reads → one settlement row. */
export function summariseCashfreeOrder(
  gatewayOrderId: string,
  order: CashfreeOrder,
  payments: CashfreePayment[],
  refunds: CashfreeRefund[],
): SettlementRow & { paymentId: string | null } {
  const paid = (Array.isArray(payments) ? payments : []).find((p) => (p.payment_status ?? "").toUpperCase() === "SUCCESS");
  const failed = (Array.isArray(payments) ? payments : []).some((p) => (p.payment_status ?? "").toUpperCase() === "FAILED");
  const orderPaise = rupeesToPaise(order.order_amount);
  const amountPaise = paid ? rupeesToPaise(paid.payment_amount) : orderPaise;
  if (amountPaise === null) throw new Error("cashfree_reconciliation_unreadable_amount");

  let refundedPaise = 0;
  for (const r of Array.isArray(refunds) ? refunds : []) {
    if ((r.refund_status ?? "").toUpperCase() !== "SUCCESS") continue;
    const p = rupeesToPaise(r.refund_amount);
    if (p === null) throw new Error("cashfree_reconciliation_unreadable_refund");
    refundedPaise += p;
  }

  const status = paid
    ? refundedPaise >= amountPaise ? "refunded" : refundedPaise > 0 ? "partially_refunded" : "captured"
    : failed ? "failed" : "created";
  return {
    gatewayOrderId, status, amountPaise, refundedPaise,
    paymentId: paid?.cf_payment_id === undefined ? null : String(paid.cf_payment_id),
  };
}

// ── the adapter ─────────────────────────────────────────────────────────

export const cashfreeProvider: PaymentProvider & { readonly gateway: "cashfree" } = {
  gateway: "cashfree",
  dryRun: false,

  async createOrder({ orderId, amountPaise, learnerId, notes, customer }): Promise<CreatedOrder> {
    const c = config("createOrder");
    const appUrl = (process.env.NEXT_PUBLIC_APP_URL ?? "").replace(/\/+$/, "");
    const body: Record<string, unknown> = {
      order_id: orderId,
      order_amount: rupeeAmount(amountPaise),
      order_currency: "INR",
      customer_details: customerDetails(customer, learnerId),
      order_tags: Object.fromEntries(Object.entries(notes ?? {}).slice(0, 10).map(([k, v]) => [k, String(v).slice(0, 255)])),
    };
    // https only: Cashfree refuses an http return URL in production, and a
    // missing app URL is better served by the dashboard's webhook setting.
    if (appUrl.startsWith("https://")) {
      body.order_meta = {
        return_url: `${appUrl}/api/payments/return/cashfree?order_id={order_id}`,
        notify_url: `${appUrl}/api/payments/webhook/cashfree`,
      };
    }

    const res = await fetch(`${c.base}/orders`, {
      method: "POST",
      headers: headers(c, { "x-idempotency-key": orderId }),
      body: JSON.stringify(body),
    });

    let order: CashfreeOrder;
    if (res.status === 409) {
      // Our order id already exists there: a retried create. Read it back
      // and reuse it — after checking it is for the same amount.
      order = await getOrder(c, orderId);
    } else if (!res.ok) {
      throw new Error(`cashfree_order_${res.status}`);
    } else {
      order = (await res.json()) as CashfreeOrder;
    }
    checkedOrder(order, orderId, amountPaise);
    return { gatewayOrderId: orderId, amountPaise, publicKey: null, handoff: handoffFor(order, c.env) };
  },

  async resumeCheckout({ gatewayOrderId, amountPaise }): Promise<CheckoutHandoff> {
    const c = config("resumeCheckout");
    const order = checkedOrder(await getOrder(c, gatewayOrderId), gatewayOrderId, amountPaise);
    // PAID, EXPIRED or TERMINATED cannot take a payment; refusing beats a
    // sheet that errors after the learner has typed their UPI id.
    if ((order.order_status ?? "").toUpperCase() !== "ACTIVE") {
      throw new Error(`cashfree_order_not_payable_${(order.order_status ?? "unknown").toLowerCase()}`);
    }
    return handoffFor(order, c.env);
  },

  verifyWebhook(rawBody, signature, hdrs) {
    return verifyCashfreeWebhook(rawBody, signature, hdrs);
  },

  async refund({ gatewayOrderId, amountPaise, reason, idempotencyKey }) {
    const c = config("refund");
    if (!gatewayOrderId) {
      // Cashfree refunds name the ORDER. Without it the request cannot be
      // addressed; recorded as a failed submission and retried.
      throw new Error("cashfree_refund_needs_the_gateway_order_id");
    }
    const path = `${c.base}/orders/${enc(gatewayOrderId)}/refunds`;
    const res = await fetch(path, {
      method: "POST",
      headers: headers(c, { "x-idempotency-key": idempotencyKey }),
      body: JSON.stringify({
        refund_amount: rupeeAmount(amountPaise),
        refund_id: idempotencyKey,
        refund_note: (reason || "Refund").slice(0, 100),
      }),
    });

    let refund: CashfreeRefund;
    if (res.status === 409) {
      // This refund id was already submitted: the retry finds it, it does
      // not create a second one.
      const prior = await fetch(`${path}/${enc(idempotencyKey)}`, { headers: headers(c) });
      if (!prior.ok) throw new Error(`cashfree_refund_lookup_${prior.status}`);
      refund = (await prior.json()) as CashfreeRefund;
    } else if (!res.ok) {
      throw new Error(`cashfree_refund_${res.status}`);
    } else {
      refund = (await res.json()) as CashfreeRefund;
    }
    if (refund.refund_id !== idempotencyKey) throw new Error("cashfree_refund_id_mismatch");
    if (rupeesToPaise(refund.refund_amount) !== amountPaise) throw new Error("cashfree_refund_amount_mismatch");
    return { gatewayRefundId: idempotencyKey };
  },

  async payout() {
    throw new PaymentGatewayNotConfiguredError("cashfree", "payout",
      "Cashfree payouts (Easy Split vendor transfers) are not implemented; partners have no Cashfree vendor account. " +
      "Nothing was transferred. See docs/PAYMENTS_GATEWAY_SWITCH.md §2.2.");
  },

  /**
   * THEIR view of OUR Cashfree orders created on `date`. Imported lazily, as
   * the mock does, so the checkout path never pulls in the database layer.
   * ⚠️  THROWS on any failure; never degrades to [] (see provider.ts).
   */
  async settlementReport(date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("cashfree_reconciliation_invalid_date");
    // Keys first: without them every row below would fail anyway, and a report
    // with no orders to read must not pass for "Cashfree has no record" (rule 7).
    config("settlementReport");
    const { serviceStore } = await import("@/lib/db");
    const ours = (await serviceStore().payments.allOrdersUpTo(date))
      .filter((o) => o.gateway === "cashfree" && o.gatewayOrderId && o.createdAt.slice(0, 10) === date);
    const rows: SettlementRow[] = [];
    for (const o of ours) {
      const { paymentId: _paymentId, ...row } = await cashfreeOrderStatus(o.gatewayOrderId!);
      rows.push(row);
    }
    return rows;
  },

  /**
   * Zero money. Two halves: (1) the keys authenticate — a GET for an order
   * id that cannot exist answers 404 when they do and 401 when they do not;
   * (2) this adapter accepts a body it signed with the configured secret
   * and refuses the same body with one byte changed.
   */
  async selfCheck(): Promise<SelfCheckResult> {
    const env = cashfreeEnvironment();
    const mode = env === "production" ? "live" : env === "sandbox" ? "test" : null;
    let c: ReturnType<typeof config>;
    try {
      c = config("selfCheck");
    } catch (e) {
      return { passed: false, mode, detail: e instanceof PaymentGatewayNotConfiguredError ? e.message.replace(/^\[payments:cashfree\] selfCheck refused: /, "") : "Cashfree is not configured." };
    }

    let status: number;
    try {
      const res = await fetch(`${c.base}/orders/${enc(`selfcheck-${randomUUID()}`)}`, { headers: headers(c) });
      status = res.status;
    } catch {
      return { passed: false, mode, detail: `Could not reach Cashfree's ${c.env} API.` };
    }
    if (status === 401 || status === 403) {
      return { passed: false, mode, detail: `Cashfree's ${c.env} API rejected these keys (HTTP ${status}).` };
    }
    if (status !== 404) {
      return { passed: false, mode, detail: `Cashfree's ${c.env} API answered HTTP ${status} where an unknown order should be 404.` };
    }

    const body = JSON.stringify({ type: "PAYMENT_SUCCESS_WEBHOOK", data: { order: { order_id: "selfcheck" }, payment: { cf_payment_id: 1, payment_amount: 1, payment_currency: "INR" } } });
    const ts = String(Date.now());
    const hdrs = { get: (n: string) => (n.toLowerCase() === "x-webhook-timestamp" ? ts : null) };
    const signed = verifyCashfreeWebhook(body, signCashfreeWebhook(ts, body, c.secret), hdrs);
    const tampered = verifyCashfreeWebhook(body.replace('"cf_payment_id":1', '"cf_payment_id":2'), signCashfreeWebhook(ts, body, c.secret), hdrs);
    if (!signed.valid || tampered.valid) {
      return { passed: false, mode, detail: "Webhook verification did not accept its own signature, or accepted a tampered body." };
    }
    return { passed: true, mode, detail: `Keys accepted by Cashfree's ${c.env} API; webhook signatures verify and a tampered body is refused.` };
  },
};
