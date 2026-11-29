/**
 * ═══════════════════════════════════════════════════════════════════════
 *  PAYU (INDIA) ADAPTER — hosted checkout (`_payment` form post)
 * ═══════════════════════════════════════════════════════════════════════
 *  Written from PayU's public docs, NOT from a live account: no PayU keys of
 *  any kind existed on 16 Oct 2026, so every shape here is exercised only by
 *  fixtures (`payu.test.ts`). NOT WIRED: `index.ts` still loads the
 *  placeholder and `registry.ts` still says `implemented: false`.
 *
 *  · Money (rule 1): integer paise in the app, rupee strings only here,
 *    through `paiseToRupees` / `rupeesToPaise` (no float arithmetic).
 *  · createOrder makes no network call: a PayU transaction exists only once
 *    the browser posts the form. `txnid` is OUR order uuid in base36 (25
 *    chars, PayU's limit), so a retried create is the same form.
 *  · verifyWebhook: PayU's reverse SHA-512 over the form-encoded body's own
 *    fields, compared in constant time. ⚠️ THE HASH DOES NOT COVER `mihpayid`
 *    — and the payer sees a signed body in their own browser. So event ids
 *    are keyed by the SIGNED `txnid` (a replay with a swapped mihpayid is a
 *    duplicate), and `refund` re-reads the authoritative mihpayid from
 *    verify_payment and refuses on any disagreement.
 *  · Refund notifications are JSON and carry NO hash (PayU's documented
 *    payload). They are refused: an unsigned "refund succeeded" could mark
 *    an order refunded that never was. Refund state must be read with
 *    `payuRefundStatus` (an authenticated API call) — not wired yet.
 *  · payout is not implemented (PayU split settlements need sub-merchants).
 * ═══════════════════════════════════════════════════════════════════════
 */
import { createHash, randomUUID, timingSafeEqual } from "crypto";
import {
  PaymentGatewayNotConfiguredError,
  type CheckoutCustomer,
  type CreatedOrder,
  type PaymentProvider,
  type SelfCheckResult,
  type SettlementRow,
  type WebhookVerdict,
} from "./provider";
import type { CheckoutHandoff } from "./handoff";
import { modeFromVariable, type ProviderMode } from "./registry";
import { paiseToRupees, rupeesToPaise } from "./cashfree";

export const PAYU_HOSTS = {
  test: { checkout: "https://test.payu.in/_payment", api: "https://test.payu.in/merchant/postservice.php?form=2" },
  live: { checkout: "https://secure.payu.in/_payment", api: "https://info.payu.in/merchant/postservice.php?form=2" },
} as const;

export const PAYU_RETURN_PATH = "/api/payments/return/payu";

type PayuConfig = { mode: ProviderMode; key: string; salt: string };

function config(operation: string, env: Record<string, string | undefined> = process.env): PayuConfig {
  const mode = modeFromVariable(env, "PAYU_ENV");
  const key = env.PAYU_MERCHANT_KEY?.trim();
  const salt = env.PAYU_MERCHANT_SALT?.trim();
  if (!mode) throw new PaymentGatewayNotConfiguredError("payu", operation, "PAYU_ENV must be `sandbox` or `production`; it is not guessed.");
  if (!key || !salt) throw new PaymentGatewayNotConfiguredError("payu", operation, "PAYU_MERCHANT_KEY and PAYU_MERCHANT_SALT are required.");
  return { mode, key, salt };
}

const sha512 = (s: string): string => createHash("sha512").update(s, "utf8").digest("hex");

// ── ids ─────────────────────────────────────────────────────────────────

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Our order uuid → PayU txnid: lossless base36, exactly 25 chars (PayU's limit). */
export function payuTxnId(orderId: string): string {
  if (!UUID.test(orderId)) throw new Error("payu_order_id_must_be_a_uuid");
  return BigInt("0x" + orderId.replace(/-/g, "")).toString(36).padStart(25, "0");
}

/** Our refund uuid → PayU refund token: 23 hex chars (PayU's limit is 23). Deterministic. */
export function payuRefundToken(refundId: string): string {
  if (!UUID.test(refundId)) throw new Error("payu_refund_id_must_be_a_uuid");
  return refundId.replace(/-/g, "").toLowerCase().slice(0, 23);
}

// ── hashes ──────────────────────────────────────────────────────────────

export type PayuRequestFields = {
  key: string; txnid: string; amount: string; productinfo: string; firstname: string; email: string;
  udf1?: string; udf2?: string; udf3?: string; udf4?: string; udf5?: string;
};

/** sha512(key|txnid|amount|productinfo|firstname|email|udf1|udf2|udf3|udf4|udf5||||||SALT) */
export function payuRequestHash(f: PayuRequestFields, salt: string): string {
  return sha512([f.key, f.txnid, f.amount, f.productinfo, f.firstname, f.email,
    f.udf1 ?? "", f.udf2 ?? "", f.udf3 ?? "", f.udf4 ?? "", f.udf5 ?? "", "", "", "", "", "", salt].join("|"));
}

/**
 * The reverse hash PayU puts on a response / payment webhook:
 * [additional_charges|]SALT|status|[splitInfo|]udf10..udf1|email|firstname|productinfo|amount|txnid|key
 * (udf6–10 are empty for us, giving the documented `status||||||udf5`).
 */
export function payuResponseHash(p: Record<string, string>, salt: string): string {
  const g = (k: string) => p[k] ?? "";
  const seq = [salt, g("status"), ...(g("splitInfo") ? [g("splitInfo")] : []),
    g("udf10"), g("udf9"), g("udf8"), g("udf7"), g("udf6"), g("udf5"), g("udf4"), g("udf3"), g("udf2"), g("udf1"),
    g("email"), g("firstname"), g("productinfo"), g("amount"), g("txnid"), g("key")];
  return sha512((g("additional_charges") ? [g("additional_charges"), ...seq] : seq).join("|"));
}

/** Command hash for postservice APIs: sha512(key|command|var1|salt). */
export const payuCommandHash = (key: string, command: string, var1: string, salt: string): string =>
  sha512(`${key}|${command}|${var1}|${salt}`);

function hexMatches(expected: string, given: string | undefined): boolean {
  const g = (given ?? "").trim().toLowerCase();
  if (!/^[0-9a-f]{128}$/.test(g)) return false;
  return timingSafeEqual(Buffer.from(expected, "utf8"), Buffer.from(g, "utf8"));
}

// ── the form ────────────────────────────────────────────────────────────

/** Raised when PayU needs something about the payer we do not have. VALIDATION_FAILED, so the learner reads it. */
export class PayuCustomerError extends Error {
  readonly code = "VALIDATION_FAILED" as const;
}

// `|` would shift hash positions; control characters have no business in a form.
const clean = (s: string | null | undefined, max: number): string =>
  (s ?? "").replace(/[|\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

function appUrl(mode: ProviderMode, operation: string): string {
  const url = (process.env.NEXT_PUBLIC_APP_URL ?? "").trim().replace(/\/+$/, "");
  const ok = mode === "live" ? url.startsWith("https://") : /^https?:\/\//.test(url);
  if (!ok) throw new PaymentGatewayNotConfiguredError("payu", operation, "NEXT_PUBLIC_APP_URL must be set (https in production) for PayU's return URLs.");
  return url;
}

export function buildPayuHandoff(input: {
  config: PayuConfig; orderId: string; amountPaise: number; customer: CheckoutCustomer | undefined | null;
  baseUrl: string; productinfo?: string;
}): CheckoutHandoff {
  const { config: c, customer } = input;
  const email = clean(customer?.email, 50);
  const digits = (customer?.phone ?? "").replace(/\D/g, "");
  const phone = digits.length >= 10 ? digits.slice(-10) : "";
  if (!email || !phone) {
    throw new PayuCustomerError("An email address and a mobile number are needed on your account to pay. Add them in your settings — nothing has been charged.");
  }
  const back = `${input.baseUrl}${PAYU_RETURN_PATH}`;
  const fields: Record<string, string> = {
    key: c.key,
    txnid: payuTxnId(input.orderId),
    amount: paiseToRupees(input.amountPaise),
    productinfo: clean(input.productinfo, 100) || "Class booking",
    firstname: clean(customer?.name, 20).replace(/[^A-Za-z0-9 .'-]/g, "").trim() || "Learner",
    email,
    phone,
    udf1: input.orderId,
    surl: back,
    furl: back,
    curl: back,
  };
  fields.hash = payuRequestHash({ ...fields } as PayuRequestFields, c.salt);
  return { kind: "form_post", action: PAYU_HOSTS[c.mode].checkout, fields };
}

// ── webhooks ────────────────────────────────────────────────────────────

const invalid = (reason: string, eventType = ""): WebhookVerdict => ({
  valid: false, externalEventId: "", eventType, gatewayOrderId: null, amountPaise: null, reason,
});

/** A signed payment body's status → our vocabulary. Only `status` is signed; downgrades only. */
export function payuEventType(p: Record<string, string>): string {
  const status = (p.status ?? "").trim().toLowerCase();
  const unmapped = (p.unmappedstatus ?? "").trim().toLowerCase();
  if (status === "success") return "payment.captured";
  if (status === "failure") {
    // A payer closing the page is not a failed payment (Cashfree's rule too).
    return unmapped === "usercancelled" || unmapped === "dropped" || unmapped === "bounced" ? "payment.user_dropped" : "payment.failed";
  }
  if (status === "pending") return "payu.payment_pending";
  return status ? `payu.${status.replace(/[^a-z0-9_]/g, "_").slice(0, 40)}` : "";
}

/** Refund notification JSON → our vocabulary (used only to label the refusal). */
function payuRefundEventType(body: Record<string, unknown>): string {
  if (String(body.action ?? "").toLowerCase() !== "refund") return "payu.unsigned_notification";
  const s = String(body.status ?? "").toLowerCase();
  return s === "success" ? "refund.processed" : s === "failure" ? "refund.failed" : "refund.created";
}

const MONEY_EVENTS = new Set(["payment.captured", "payment.failed"]);

export function verifyPayuWebhook(rawBody: string, env: Record<string, string | undefined> = process.env): WebhookVerdict {
  const salt = env.PAYU_MERCHANT_SALT?.trim();
  const key = env.PAYU_MERCHANT_KEY?.trim();
  if (!salt || !key) return invalid("PAYU_MERCHANT_KEY / PAYU_MERCHANT_SALT are not set");
  if (typeof rawBody !== "string" || rawBody.trim() === "") return invalid("empty body");

  const text = rawBody.trim();
  if (text.startsWith("{") || text.startsWith("[") || text === "null") {
    // PayU's refund / dispute notifications are JSON with NO signature.
    let parsed: unknown;
    try { parsed = JSON.parse(text); } catch { return invalid("unparseable body"); }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return invalid("body is not a JSON object");
    return invalid("PayU refund/dispute notifications carry no signature and are never trusted", payuRefundEventType(parsed as Record<string, unknown>));
  }

  const params = new URLSearchParams(text);
  const p: Record<string, string> = {};
  for (const [k, v] of params) {
    if (Object.prototype.hasOwnProperty.call(p, k)) return invalid("a field appears twice");
    p[k] = v;
  }
  if (!p.hash) return invalid("no hash in body");
  if (!p.txnid || !p.status) return invalid("txnid or status missing");

  const eventType = payuEventType(p);
  const valid = (p.key ?? "") === key && hexMatches(payuResponseHash(p, salt), p.hash);
  if (!valid) return { ...invalid("signature mismatch", eventType) };

  const amountPaise = p.amount === undefined ? null : rupeesToPaise(p.amount);
  if (MONEY_EVENTS.has(eventType) && amountPaise === null) {
    return invalid("amount is not a rupee amount we can read exactly", eventType);
  }
  const mihpayid = (p.mihpayid ?? "").trim();
  return {
    valid: true,
    // Keyed by the SIGNED txnid, never the unsigned mihpayid — see the header.
    externalEventId: `payu:${eventType}:${p.txnid}`,
    eventType,
    gatewayOrderId: p.txnid,
    amountPaise,
    gatewayPaymentId: /^[0-9]{1,32}$/.test(mihpayid) ? mihpayid : null,
    gatewayRefundId: null,
  };
}

// ── API reads ───────────────────────────────────────────────────────────

type Json = Record<string, unknown>;

async function command(c: PayuConfig, cmd: string, var1: string, extra: Record<string, string> = {}): Promise<Json> {
  const body = new URLSearchParams({ key: c.key, command: cmd, var1, ...extra, hash: payuCommandHash(c.key, cmd, var1, c.salt) });
  const res = await fetch(PAYU_HOSTS[c.mode].api, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: body.toString(),
  });
  if (!res.ok) throw new Error(`payu_${cmd}_${res.status}`);
  const json: unknown = await res.json();
  if (json === null || typeof json !== "object" || Array.isArray(json)) throw new Error(`payu_${cmd}_unreadable`);
  return json as Json;
}

/** verify_payment for one txnid: `null` when PayU has no such transaction. Throws on any failure. */
export async function payuVerifyPayment(c: PayuConfig, txnid: string): Promise<{ mihpayid: string; status: string; amountPaise: number } | null> {
  const json = await command(c, "verify_payment", txnid);
  const details = json.transaction_details as Record<string, Json> | undefined;
  const row = details && typeof details === "object" ? details[txnid] : undefined;
  if (!row || typeof row !== "object") throw new Error("payu_verify_payment_unreadable");
  if (String(row.status) === "Not Found") return null;
  const amountPaise = rupeesToPaise(row.amt);
  if (amountPaise === null) throw new Error("payu_verify_payment_unreadable_amount");
  return { mihpayid: String(row.mihpayid ?? "").trim(), status: String(row.status ?? "").toLowerCase(), amountPaise };
}

/** Every refund action PayU holds for a payment. Throws on any failure. */
export async function payuRefunds(c: PayuConfig, mihpayid: string): Promise<{ requestId: string; token: string; status: string; amountPaise: number | null }[]> {
  const json = await command(c, "check_action_status", mihpayid, { var2: "payuid" });
  const details = json.transaction_details as Record<string, unknown> | undefined;
  if (!details || typeof details !== "object") throw new Error("payu_check_action_status_unreadable");
  const actions = details[mihpayid];
  if (typeof actions === "string" || actions === undefined) return []; // "No action status found"
  if (actions === null || typeof actions !== "object") throw new Error("payu_check_action_status_unreadable");
  return Object.values(actions as Record<string, Json>)
    .filter((a) => a && typeof a === "object" && String(a.action ?? "").toLowerCase() === "refund")
    .map((a) => ({
      requestId: String(a.request_id ?? ""), token: String(a.token ?? ""),
      status: String(a.status ?? "").toUpperCase(), amountPaise: rupeesToPaise(a.amt),
    }));
}

// ── the adapter ─────────────────────────────────────────────────────────

export const payuProvider: PaymentProvider & { readonly gateway: "payu" } = {
  gateway: "payu",
  dryRun: false,

  async createOrder({ orderId, amountPaise, customer }): Promise<CreatedOrder> {
    const c = config("createOrder");
    const handoff = buildPayuHandoff({ config: c, orderId, amountPaise, customer, baseUrl: appUrl(c.mode, "createOrder") });
    return { gatewayOrderId: payuTxnId(orderId), amountPaise, publicKey: null, handoff };
  },

  /** The same form again, for whoever is paying now (their own profile, read under RLS). */
  async resumeCheckout({ orderId, gatewayOrderId, amountPaise }): Promise<CheckoutHandoff> {
    const c = config("resumeCheckout");
    if (payuTxnId(orderId) !== gatewayOrderId) throw new Error("payu_order_binding_mismatch");
    const { store } = await import("@/lib/db");
    const data = store();
    const me = await data.identity.currentUser();
    const profile = me ? await data.identity.getProfile(me.id) : null;
    const customer: CheckoutCustomer | null = me
      ? { id: me.id, name: profile?.fullName ?? null, email: profile?.email ?? me.email, phone: profile?.phone ?? null }
      : null;
    return buildPayuHandoff({ config: c, orderId, amountPaise, customer, baseUrl: appUrl(c.mode, "resumeCheckout") });
  },

  verifyWebhook(rawBody) {
    return verifyPayuWebhook(rawBody);
  },

  async refund({ gatewayPaymentId, gatewayOrderId, amountPaise, reason: _reason, idempotencyKey }) {
    const c = config("refund");
    if (!gatewayOrderId) throw new Error("payu_refund_needs_the_gateway_order_id");
    // The stored mihpayid came from an unsigned field: re-read PayU's own.
    const paid = await payuVerifyPayment(c, gatewayOrderId);
    if (!paid || paid.status !== "success") throw new Error("payu_refund_payment_not_captured");
    if (paid.mihpayid !== gatewayPaymentId) throw new Error("payu_refund_payment_id_mismatch");
    const token = payuRefundToken(idempotencyKey);
    const json = await command(c, "cancel_refund_transaction", paid.mihpayid, { var2: token, var3: paiseToRupees(amountPaise) });
    const ok = Number(json.status) === 1 && (json.error_code === undefined || Number(json.error_code) === 102);
    let requestId = ok ? String(json.request_id ?? "").trim() : "";
    if (!requestId) {
      // A retry: the token was already used. Find that refund; never create a second.
      const prior = (await payuRefunds(c, paid.mihpayid)).find((r) => r.token === token);
      if (!prior) throw new Error("payu_refund_refused");
      if (prior.amountPaise !== amountPaise) throw new Error("payu_refund_amount_mismatch");
      requestId = prior.requestId;
    }
    if (!/^[0-9]{1,32}$/.test(requestId)) throw new Error("payu_refund_id_unreadable");
    return { gatewayRefundId: requestId };
  },

  async payout() {
    throw new PaymentGatewayNotConfiguredError("payu", "payout",
      "PayU split settlements are not implemented; partners have no PayU sub-merchant account. Nothing was transferred.");
  },

  /** THEIR view of OUR PayU orders created on `date`. ⚠️ Throws on any failure; never []. */
  async settlementReport(date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("payu_reconciliation_invalid_date");
    const c = config("settlementReport");
    const { serviceStore } = await import("@/lib/db");
    const ours = (await serviceStore().payments.allOrdersUpTo(date))
      .filter((o) => o.gateway === "payu" && o.gatewayOrderId && o.createdAt.slice(0, 10) === date);
    const rows: SettlementRow[] = [];
    for (const o of ours) {
      const paid = await payuVerifyPayment(c, o.gatewayOrderId!);
      if (!paid) continue; // PayU never saw it: a paid order of ours then reads as phantom, which is right
      let refundedPaise = 0;
      if (paid.status === "success") {
        for (const r of await payuRefunds(c, paid.mihpayid)) {
          if (r.status !== "SUCCESS") continue;
          if (r.amountPaise === null) throw new Error("payu_reconciliation_unreadable_refund");
          refundedPaise += r.amountPaise;
        }
      }
      const status = paid.status === "success"
        ? refundedPaise >= paid.amountPaise ? "refunded" : refundedPaise > 0 ? "partially_refunded" : "captured"
        : paid.status === "failure" ? "failed" : "created";
      rows.push({ gatewayOrderId: o.gatewayOrderId!, status, amountPaise: paid.amountPaise, refundedPaise });
    }
    return rows;
  },

  /** Zero money: an authenticated verify_payment for a txnid that cannot exist, then a sign/verify round trip. */
  async selfCheck(): Promise<SelfCheckResult> {
    const mode = modeFromVariable(process.env, "PAYU_ENV");
    let c: PayuConfig;
    try {
      c = config("selfCheck");
    } catch (e) {
      return { passed: false, mode, detail: e instanceof PaymentGatewayNotConfiguredError ? e.message.replace(/^\[payments:payu\] selfCheck refused: /, "") : "PayU is not configured." };
    }
    const probe = payuTxnId(randomUUID());
    try {
      if ((await payuVerifyPayment(c, probe)) !== null) {
        return { passed: false, mode, detail: "PayU reported a transaction for an id that cannot exist." };
      }
    } catch {
      return { passed: false, mode, detail: `PayU's ${c.mode} API did not accept these keys, or could not be reached.` };
    }
    const fields: Record<string, string> = { key: c.key, txnid: probe, amount: "1.00", productinfo: "selfcheck", firstname: "Self", email: "selfcheck@example.invalid", status: "success", mihpayid: "1" };
    const body = new URLSearchParams({ ...fields, hash: payuResponseHash(fields, c.salt) }).toString();
    const env = { PAYU_MERCHANT_KEY: c.key, PAYU_MERCHANT_SALT: c.salt };
    const signed = verifyPayuWebhook(body, env);
    const tampered = verifyPayuWebhook(body.replace("amount=1.00", "amount=2.00"), env);
    if (!signed.valid || tampered.valid) {
      return { passed: false, mode, detail: "Webhook verification did not accept its own signature, or accepted a tampered body." };
    }
    return { passed: true, mode, detail: `Keys accepted by PayU's ${c.mode} API; response hashes verify and a tampered body is refused.` };
  },
};
