/**
 * ═══════════════════════════════════════════════════════════════════════
 *  EASEBUZZ ADAPTER — hosted checkout (initiateLink → /pay/<access key>)
 * ═══════════════════════════════════════════════════════════════════════
 *  Plain fetch, no SDK, no vendor types outward — the choice cashfree.ts made.
 *
 *  ⚠️  WRITTEN FROM EASEBUZZ'S OFFICIAL INTEGRATION KITS AND DOCS, NOT FROM A
 *      LIVE ACCOUNT. No Easebuzz keys existed on 16 Oct 2026. Every shape here
 *      is exercised only against fixtures (`easebuzz.test.ts`). Sources:
 *        github.com/easebuzz/paywitheasebuzz-nodejs-lib (utils.js, refund.js,
 *          transaction.js, index.js), github.com/easebuzz/paywitheasebuzz-php-lib
 *        docs.easebuzz.in …/8ec545c331e6f-initiate-payment-api,
 *          …/c2ac48618b3bd-refund-api-v2, …/paw9n1qc3kuoz-transaction-webhook,
 *          …/y50x2qvuqc785-refund-webhook
 *      `registry.ts` keeps `implemented: false` until a sandbox run confirms
 *      them (see UNVERIFIED below).
 *
 *  · Money (rule 1): integer paise in, rupee TEXT ("499.00") out, through
 *    cashfree.ts's string converters. Easebuzz refuses an amount without a
 *    decimal point, which `paiseToRupees` always has.
 *  · Hashes are SHA-512, lowercase hex:
 *      request  key|txnid|amount|productinfo|firstname|email|udf1..udf10|salt
 *      response salt|status|udf10..udf1|email|firstname|productinfo|amount|txnid|key
 *      refund   key|merchant_refund_id|easebuzz_id|refund_amount|salt
 *      retrieve key|txnid|salt
 *      refund webhook  key|easepayid|salt
 *  · txnid IS our order id (a uuid fits their `^[A-Za-z0-9_|\-/]{1,40}$`), so
 *    the binding is deterministic and every webhook names our order.
 *  · Webhooks are form-urlencoded; the hash is a FIELD of the body, so the
 *    route's `signature` argument is ignored unless the body carries none.
 *
 *  UNVERIFIED (needs the sandbox): whether initiateLink re-issues an access
 *  key for a txnid it has seen (resumeCheckout relies on it); the exact
 *  easepayid alphabet; the retrieve response's `msg` shape; how an invalid
 *  key/hash is answered (selfCheck reads it from the error text).
 *
 *  ⚠️  THE REFUND WEBHOOK HASH (key|easepayid|salt) DOES NOT COVER THE AMOUNT
 *      OR THE STATUS. It proves the sender knows the salt for that payment,
 *      nothing more, so a refund event is accepted only when it names OUR
 *      refund uuid as `merchant_refund_id` — `record_payment_event` then
 *      checks the amount against the refund intent we created.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { createHash, randomUUID, timingSafeEqual } from "crypto";
import {
  PaymentGatewayNotConfiguredError,
  type CreatedOrder,
  type PaymentProvider,
  type SelfCheckResult,
  type SettlementRow,
  type WebhookVerdict,
} from "./provider";
import { paiseToRupees, rupeesToPaise } from "./cashfree";
import type { CheckoutHandoff } from "./handoff";

const HOSTS = {
  test: { pay: "https://testpay.easebuzz.in", dashboard: "https://testdashboard.easebuzz.in" },
  live: { pay: "https://pay.easebuzz.in", dashboard: "https://dashboard.easebuzz.in" },
} as const;

type Mode = keyof typeof HOSTS;
type Config = { mode: Mode; key: string; salt: string; pay: string; dashboard: string };

/** `EASEBUZZ_ENV`: their kit uses `test` / `prod`. Anything else refuses (rule 7). */
export function easebuzzMode(raw: string | undefined = process.env.EASEBUZZ_ENV): Mode | null {
  const v = (raw ?? "").trim().toLowerCase();
  if (v === "test" || v === "sandbox") return "test";
  if (v === "prod" || v === "production" || v === "live") return "live";
  return null;
}

function config(operation: string): Config {
  const mode = easebuzzMode();
  const key = process.env.EASEBUZZ_KEY?.trim();
  const salt = process.env.EASEBUZZ_SALT?.trim();
  if (!mode) throw new PaymentGatewayNotConfiguredError("easebuzz", operation, "EASEBUZZ_ENV must be `test` or `prod`; it is not guessed.");
  if (!key || !salt) throw new PaymentGatewayNotConfiguredError("easebuzz", operation, "EASEBUZZ_KEY and EASEBUZZ_SALT are required.");
  return { mode, key, salt, ...HOSTS[mode] };
}

export const sha512 = (text: string): string => createHash("sha512").update(text, "utf8").digest("hex");

const UDFS = ["udf1", "udf2", "udf3", "udf4", "udf5", "udf6", "udf7", "udf8", "udf9", "udf10"] as const;

type Fields = Record<string, string>;
const f = (o: Fields, k: string): string => o[k] ?? "";

export function requestHash(p: Fields, salt: string): string {
  return sha512([p.key, p.txnid, p.amount, p.productinfo, p.firstname, p.email, ...UDFS.map((u) => f(p, u)), salt].map((v) => v ?? "").join("|"));
}

export function responseHash(p: Fields, salt: string): string {
  return sha512([salt, f(p, "status"), ...[...UDFS].reverse().map((u) => f(p, u)),
    f(p, "email"), f(p, "firstname"), f(p, "productinfo"), f(p, "amount"), f(p, "txnid"), f(p, "key")].join("|"));
}

export function refundWebhookHash(p: Fields, salt: string): string {
  return sha512([f(p, "key"), f(p, "easepayid"), salt].join("|"));
}

/** Constant-time hex compare. `===` leaks timing. */
function hashMatches(expected: string, given: string | null | undefined): boolean {
  if (!given) return false;
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(given.trim().toLowerCase(), "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

const TXNID = /^[A-Za-z0-9_|\-/]{1,40}$/;

/** Our order id as their txnid. Deterministic, so a retried create names the same transaction. */
export function easebuzzTxnid(orderId: string): string {
  const t = orderId.trim();
  if (!TXNID.test(t)) throw new Error("easebuzz_order_id_not_a_valid_txnid");
  return t;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Raised when Easebuzz needs something about the payer we do not have. */
export class EasebuzzCustomerError extends Error {
  readonly code = "VALIDATION_FAILED" as const;
}

async function postForm(url: string, body: Fields): Promise<unknown> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams(body).toString(),
  });
  if (!res.ok) throw new Error(`easebuzz_http_${res.status}`);
  return (await res.json()) as unknown;
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

async function initiate(c: Config, input: { orderId: string; amountPaise: number; customer?: { name?: string | null; email?: string | null; phone?: string | null }; notes?: Record<string, string> }): Promise<CheckoutHandoff> {
  const digits = (input.customer?.phone ?? "").replace(/\D/g, "");
  const phone = digits.length >= 10 ? digits.slice(-10) : "";
  const email = (input.customer?.email ?? "").trim();
  if (!phone || !email) {
    throw new EasebuzzCustomerError("A mobile number and an email address are needed on your account to pay. Add them in your settings — nothing has been charged.");
  }
  const firstname = ((input.customer?.name ?? "").replace(/[^A-Za-z0-9&'\-._ ()/,@]/g, "").trim() || "Learner").slice(0, 150);
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL ?? "").replace(/\/+$/, "");
  const back = `${appUrl}/api/payments/return/easebuzz`;
  const p: Fields = {
    key: c.key,
    txnid: easebuzzTxnid(input.orderId),
    amount: paiseToRupees(input.amountPaise),
    productinfo: "Class seat",
    firstname,
    email,
    phone,
    surl: back,
    furl: back,
    udf1: (input.notes?.sessionId ?? "").replace(/[^A-Za-z0-9-]/g, "").slice(0, 40),
  };
  p.hash = requestHash(p, c.salt);
  const out = await postForm(`${c.pay}/payment/initiateLink`, p);
  if (!isObject(out) || Number(out.status) !== 1 || typeof out.data !== "string" || !/^[A-Za-z0-9]{16,128}$/.test(out.data)) {
    throw new Error("easebuzz_initiate_refused");
  }
  return { kind: "redirect", url: `${c.pay}/pay/${encodeURIComponent(out.data)}` };
}

// ── webhooks ────────────────────────────────────────────────────────────

const invalid = (reason: string, eventType = ""): WebhookVerdict => ({
  valid: false, externalEventId: "", eventType, gatewayOrderId: null, amountPaise: null, reason,
});

/** The raw urlencoded body as fields, or null when it is not one. */
export function parseForm(rawBody: unknown): Fields | null {
  if (typeof rawBody !== "string") return null;
  const t = rawBody.trim();
  // JSON (including `null` and arrays) is not what Easebuzz sends.
  if (t === "" || t.startsWith("{") || t.startsWith("[") || t === "null") return null;
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(t);
  } catch {
    return null;
  }
  const out: Fields = {};
  for (const [k, v] of params) {
    if (k in out) return null; // a repeated field is ambiguous; refuse it
    out[k] = v;
  }
  return Object.keys(out).length > 0 ? out : null;
}

export function easebuzzEventType(p: Fields, isRefund: boolean): string {
  if (isRefund) {
    const s = f(p, "refund_status").trim().toLowerCase();
    if (s === "refunded") return "refund.processed";
    if (s === "queued" || s === "accepted") return "refund.created";
    if (s === "failed" || s === "cancelled" || s === "rejected") return "refund.failed";
    return s ? `easebuzz.refund_${s.replace(/[^a-z0-9_]/g, "")}` : "";
  }
  const s = f(p, "status").trim().toLowerCase();
  if (s === "success") return "payment.captured";
  if (s === "failure") return "payment.failed";
  // pending, usercancelled, dropped, bounced: recorded, move nothing.
  return s ? `easebuzz.${s.replace(/[^a-z0-9_]/g, "")}` : "";
}

const AMOUNT_BEARING = new Set(["payment.captured", "payment.failed", "refund.processed", "refund.failed", "refund.created"]);

export function verifyEasebuzzWebhook(rawBody: string, signature: string | null): WebhookVerdict {
  const salt = process.env.EASEBUZZ_SALT?.trim();
  const key = process.env.EASEBUZZ_KEY?.trim();
  if (!salt || !key) return invalid("EASEBUZZ_KEY / EASEBUZZ_SALT are not set");

  const p = parseForm(rawBody);
  if (!p) return invalid("body is not a form-encoded Easebuzz notification");

  const isRefund = "refund_status" in p || "merchant_refund_id" in p;
  const given = f(p, "hash") || signature;
  const expected = isRefund ? refundWebhookHash(p, salt) : responseHash(p, salt);
  const valid = f(p, "key") === key && hashMatches(expected, given);

  const eventType = easebuzzEventType(p, isRefund);
  const paymentId = f(p, "easepayid").trim() || null;
  const refundRef = f(p, "merchant_refund_id").trim();
  const refundId = UUID.test(refundRef) ? refundRef.toLowerCase() : null;
  const gatewayOrderId = f(p, "txnid").trim() || null;
  const rawAmount = isRefund ? p.refund_amount : p.amount;
  const amountPaise = rawAmount === undefined ? null : rupeesToPaise(rawAmount);

  if (AMOUNT_BEARING.has(eventType) && amountPaise === null) {
    return invalid("amount is not a rupee amount we can read exactly", eventType);
  }
  // The refund hash binds no amount or status: only OUR refund id may move one.
  if (isRefund && AMOUNT_BEARING.has(eventType) && !refundId) {
    return invalid("refund notification does not name our refund id", eventType);
  }

  const entity = isRefund ? refundId : paymentId;
  const externalEventId = valid && entity && eventType ? `easebuzz:${eventType}:${entity}` : "";
  return {
    valid, externalEventId, eventType, gatewayOrderId, amountPaise,
    gatewayPaymentId: paymentId, gatewayRefundId: refundId,
    reason: valid ? undefined : "signature mismatch",
  };
}

// ── reconciliation ──────────────────────────────────────────────────────

/** Pure, for tests: one retrieve answer → one settlement row. Throws on anything unreadable. */
export function summariseEasebuzzTransaction(txnid: string, answer: unknown): SettlementRow {
  if (!isObject(answer)) throw new Error("easebuzz_reconciliation_unreadable");
  const msg = Array.isArray(answer.msg) ? answer.msg : [answer.msg];
  const tx = msg.find((m): m is Record<string, unknown> => isObject(m) && m.txnid === txnid);
  if (!tx) {
    if (answer.status === false || Number(answer.status) === 0) return { gatewayOrderId: txnid, status: "created", amountPaise: 0, refundedPaise: 0 };
    throw new Error("easebuzz_reconciliation_unreadable");
  }
  const amountPaise = rupeesToPaise(tx.amount);
  if (amountPaise === null) throw new Error("easebuzz_reconciliation_unreadable_amount");
  const refundedPaise = tx.refund_amount === undefined || tx.refund_amount === "" ? 0 : rupeesToPaise(tx.refund_amount);
  if (refundedPaise === null) throw new Error("easebuzz_reconciliation_unreadable_refund");
  const s = String(tx.status ?? "").toLowerCase();
  const status = s === "success"
    ? refundedPaise >= amountPaise ? "refunded" : refundedPaise > 0 ? "partially_refunded" : "captured"
    : s === "failure" ? "failed" : "created";
  return { gatewayOrderId: txnid, status, amountPaise, refundedPaise };
}

async function retrieve(c: Config, txnid: string): Promise<unknown> {
  return postForm(`${c.dashboard}/transaction/v2/retrieve`, { key: c.key, txnid, hash: sha512(`${c.key}|${txnid}|${c.salt}`) });
}

// ── the adapter ─────────────────────────────────────────────────────────

export const easebuzzProvider: PaymentProvider & { readonly gateway: "easebuzz" } = {
  gateway: "easebuzz",
  dryRun: false,

  async createOrder({ orderId, amountPaise, notes, customer }): Promise<CreatedOrder> {
    const c = config("createOrder");
    const handoff = await initiate(c, { orderId, amountPaise, customer: customer ?? undefined, notes });
    return { gatewayOrderId: easebuzzTxnid(orderId), amountPaise, publicKey: null, handoff };
  },

  /**
   * NOT BUILT. Reopening means re-initiating the same txnid, which needs the
   * payer's details (a resume does not carry them) and an Easebuzz behaviour
   * on a repeated txnid that is unverified. Refused, so nothing is charged.
   */
  async resumeCheckout(): Promise<CheckoutHandoff> {
    config("resumeCheckout");
    throw new PaymentGatewayNotConfiguredError("easebuzz", "resumeCheckout",
      "reopening an Easebuzz checkout is not implemented yet; nothing was sent.");
  },

  verifyWebhook(rawBody, signature) {
    return verifyEasebuzzWebhook(rawBody, signature);
  },

  async refund({ gatewayPaymentId, amountPaise, idempotencyKey }) {
    const c = config("refund");
    if (!UUID.test(idempotencyKey)) throw new Error("easebuzz_refund_id_must_be_our_uuid");
    const refund_amount = paiseToRupees(amountPaise);
    const body: Fields = {
      key: c.key, merchant_refund_id: idempotencyKey, easebuzz_id: gatewayPaymentId, refund_amount,
      hash: sha512([c.key, idempotencyKey, gatewayPaymentId, refund_amount, c.salt].join("|")),
    };
    const out = await postForm(`${c.dashboard}/transaction/v2/refund`, body);
    if (!isObject(out) || !(out.status === true || Number(out.status) === 1)) throw new Error("easebuzz_refund_refused");
    // Our uuid is the id recorded: it is what the refund webhook echoes back.
    return { gatewayRefundId: idempotencyKey.toLowerCase() };
  },

  async payout() {
    throw new PaymentGatewayNotConfiguredError("easebuzz", "payout",
      "Easebuzz split settlements are not implemented. Nothing was transferred. See docs/PAYMENTS_GATEWAY_SWITCH.md §2.2.");
  },

  /** THEIR view of OUR Easebuzz orders for `date`. ⚠️ THROWS on failure; never []. */
  async settlementReport(date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("easebuzz_reconciliation_invalid_date");
    const c = config("settlementReport");
    const { serviceStore } = await import("@/lib/db");
    const ours = (await serviceStore().payments.allOrdersUpTo(date))
      .filter((o) => o.gateway === "easebuzz" && o.gatewayOrderId && o.createdAt.slice(0, 10) === date);
    const rows: SettlementRow[] = [];
    for (const o of ours) rows.push(summariseEasebuzzTransaction(o.gatewayOrderId!, await retrieve(c, o.gatewayOrderId!)));
    return rows;
  },

  /** Zero money: an authenticated retrieve of a txnid that cannot exist, plus a sign/verify round trip. */
  async selfCheck(): Promise<SelfCheckResult> {
    const m = easebuzzMode();
    const mode = m === "live" ? "live" : m === "test" ? "test" : null;
    let c: Config;
    try {
      c = config("selfCheck");
    } catch {
      return { passed: false, mode, detail: "EASEBUZZ_ENV, EASEBUZZ_KEY and EASEBUZZ_SALT must all be set." };
    }
    let answer: unknown;
    try {
      answer = await retrieve(c, `selfcheck${randomUUID().replace(/-/g, "").slice(0, 24)}`);
    } catch {
      return { passed: false, mode, detail: `Could not reach Easebuzz's ${c.mode} API.` };
    }
    const text = JSON.stringify(answer ?? "").toLowerCase();
    if (!isObject(answer) || /invalid (merchant )?key|hash mismatch|invalid hash|unauthori/.test(text)) {
      return { passed: false, mode, detail: `Easebuzz's ${c.mode} API did not accept these keys.` };
    }
    const p: Fields = { key: c.key, txnid: "selfcheck", amount: "1.00", status: "success", easepayid: "E000SELFCHECK", email: "a@b.in", firstname: "x", productinfo: "x" };
    const body = new URLSearchParams({ ...p, hash: responseHash(p, c.salt) }).toString();
    const signed = verifyEasebuzzWebhook(body, null);
    const tampered = verifyEasebuzzWebhook(body.replace("amount=1.00", "amount=2.00"), null);
    if (!signed.valid || tampered.valid) {
      return { passed: false, mode, detail: "Webhook verification did not accept its own hash, or accepted a tampered body." };
    }
    return { passed: true, mode, detail: `Keys accepted by Easebuzz's ${c.mode} API; webhook hashes verify and a tampered body is refused.` };
  },
};
