/**
 * ═══════════════════════════════════════════════════════════════════════
 *  INSTAMOJO ADAPTER — API v2, application-based (client credentials) auth
 * ═══════════════════════════════════════════════════════════════════════
 *  Plain fetch, no SDK, no vendor types outward — the same choice as
 *  `razorpay.ts` and `cashfree.ts`.
 *
 *  ⚠️  WRITTEN FROM INSTAMOJO'S PUBLIC DOCS (docs.instamojo.com, read
 *      16 Oct 2026), NOT FROM A LIVE OR SANDBOX ACCOUNT. No Instamojo keys
 *      existed for this project, so every shape below is exercised only
 *      against fixtures built from the documented formats
 *      (`instamojo.test.ts`). `selfCheck` is the first sandbox rung.
 *
 *  · Money (rule 1): integer paise in, rupee TEXT out, via `paiseToRupees`
 *    / `rupeesToPaise` (cashfree.ts). Never float arithmetic.
 *  · createOrder: a payment request with `allow_repeated_payments=False`,
 *    its own per-request webhook and redirect URLs. INSTAMOJO HAS NO
 *    IDEMPOTENCY KEY ON CREATE. A retried create inside one process returns
 *    the same request (in-flight/recent cache below); across processes the
 *    guard is `attach_gateway_order`, which binds exactly one request per
 *    order, and an unbound request's URL is never handed to anyone.
 *  · verifyWebhook: form-encoded body; MAC = hex HMAC-SHA1, keyed with the
 *    private salt, over every field EXCEPT `mac`, values ordered by key
 *    case-insensitively and joined with `|`. Parsed once from the RAW text;
 *    duplicate keys refused; compared in constant time.
 *  · Instamojo sends NO refund webhook. Refund outcomes are only visible by
 *    reading the refund case (`instamojoRefundOutcome`), and in
 *    `settlementReport`. One refund per payment (their FAQ).
 *  · payout: not implemented — no split-settlement product in their v2 API.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { createHmac, randomUUID, timingSafeEqual } from "crypto";
import { z } from "zod";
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
import { paiseToRupees, rupeesToPaise } from "./cashfree";
import { modeFromVariable } from "./registry";

const BASE = { test: "https://test.instamojo.com", live: "https://api.instamojo.com" } as const;
type Mode = keyof typeof BASE;

/** Their documented bounds on one payment request: ₹9 to ₹2,00,000. */
export const INSTAMOJO_MIN_PAISE = 900;
export const INSTAMOJO_MAX_PAISE = 20_000_000;

const PAYMENT_ID = /^MOJO[A-Za-z0-9]{8,32}$/;
const REQUEST_ID = /^[0-9a-f]{32}$/;
const CASE_ID = /^C[A-Za-z0-9]{6,32}$/;

// ── configuration ───────────────────────────────────────────────────────

type Config = { mode: Mode; base: string; clientId: string; clientSecret: string };

function config(operation: string): Config {
  const mode = modeFromVariable(process.env, "INSTAMOJO_ENV");
  const clientId = process.env.INSTAMOJO_CLIENT_ID?.trim();
  const clientSecret = process.env.INSTAMOJO_CLIENT_SECRET?.trim();
  if (!mode) {
    throw new PaymentGatewayNotConfiguredError("instamojo", operation,
      "INSTAMOJO_ENV must be `test`/`sandbox` or `live`/`production`; it is not guessed.");
  }
  if (!clientId || !clientSecret) {
    throw new PaymentGatewayNotConfiguredError("instamojo", operation,
      "INSTAMOJO_CLIENT_ID and INSTAMOJO_CLIENT_SECRET are required.");
  }
  return { mode, base: BASE[mode], clientId, clientSecret };
}

/** Our https origin, or a refusal: a request with no webhook URL takes money we could never confirm. */
function appUrl(operation: string): string {
  const url = (process.env.NEXT_PUBLIC_APP_URL ?? "").trim().replace(/\/+$/, "");
  if (!url.startsWith("https://")) {
    throw new PaymentGatewayNotConfiguredError("instamojo", operation,
      "NEXT_PUBLIC_APP_URL must be an https origin: Instamojo's per-request webhook is how a payment is confirmed.");
  }
  return url;
}

// ── auth ────────────────────────────────────────────────────────────────

const TokenSchema = z.object({ access_token: z.string().min(1), expires_in: z.number().positive().optional() });
let token: { key: string; value: string; expiresAt: number } | null = null;

/** Tests only. */
export function resetInstamojoStateForTests(): void {
  token = null;
  recent.clear();
}

async function accessToken(c: Config, fresh = false): Promise<string> {
  const key = `${c.mode}:${c.clientId}`;
  if (!fresh && token && token.key === key && token.expiresAt > Date.now()) return token.value;
  const res = await fetch(`${c.base}/oauth2/token/`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: c.clientId, client_secret: c.clientSecret }).toString(),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`instamojo_token_${res.status}`);
  const parsed = TokenSchema.safeParse(await res.json());
  if (!parsed.success) throw new Error("instamojo_token_unreadable");
  // Refresh five minutes early; their tokens last 36000s.
  const ttl = Math.max(60, (parsed.data.expires_in ?? 3600) - 300) * 1000;
  token = { key, value: parsed.data.access_token, expiresAt: Date.now() + ttl };
  return token.value;
}

/** An authenticated call. A 401 drops the cached token and retries ONCE (a 401 created nothing). */
async function call(c: Config, path: string, form?: Record<string, string>): Promise<Response> {
  const send = async (fresh: boolean) => fetch(`${c.base}${path}`, {
    method: form ? "POST" : "GET",
    headers: {
      Authorization: `Bearer ${await accessToken(c, fresh)}`,
      Accept: "application/json",
      ...(form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
    },
    ...(form ? { body: new URLSearchParams(form).toString() } : {}),
    signal: AbortSignal.timeout(20_000),
  });
  const res = await send(false);
  return res.status === 401 ? send(true) : res;
}

async function readJson<T>(res: Response, schema: z.ZodType<T>, what: string): Promise<T> {
  if (!res.ok) throw new Error(`instamojo_${what}_${res.status}`);
  const parsed = schema.safeParse(await res.json().catch(() => null));
  if (!parsed.success) throw new Error(`instamojo_${what}_unreadable`);
  return parsed.data;
}

// ── payment requests ────────────────────────────────────────────────────

const Amount = z.union([z.string(), z.number()]);
const PaymentRequestSchema = z.object({
  id: z.string(),
  amount: Amount,
  status: z.string().optional(),
  longurl: z.string().nullable().optional(),
  allow_repeated_payments: z.boolean().optional(),
  expires_at: z.string().nullable().optional(),
  payments: z.array(z.union([z.string(), z.object({ id: z.string() }).passthrough()])).optional(),
});
type PaymentRequest = z.infer<typeof PaymentRequestSchema>;

/** A VALIDATION_FAILED the learner can read, instead of a 500. */
export class InstamojoAmountError extends Error {
  readonly code = "VALIDATION_FAILED" as const;
}

/** The hosted page, only if it is https on an Instamojo host. */
function handoffFor(pr: PaymentRequest): CheckoutHandoff {
  let url: URL;
  try {
    url = new URL(pr.longurl ?? "");
  } catch {
    throw new Error("instamojo_payment_request_missing_url");
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== "https:" || !(host === "instamojo.com" || host.endsWith(".instamojo.com"))) {
    throw new Error("instamojo_payment_request_url_not_instamojo");
  }
  return { kind: "redirect", url: url.toString() };
}

/** The request we asked for, or a refusal. An amount that is not ours is never handed to a payer. */
function checkedRequest(pr: PaymentRequest, amountPaise: number, id?: string): PaymentRequest {
  if (!REQUEST_ID.test(pr.id) || (id !== undefined && pr.id !== id)) throw new Error("instamojo_payment_request_id_mismatch");
  if (rupeesToPaise(pr.amount) !== amountPaise) throw new Error("instamojo_payment_request_amount_mismatch");
  if (pr.allow_repeated_payments === true) throw new Error("instamojo_payment_request_is_repeatable");
  return pr;
}

/** A retried create in this process gets the same request back. */
const recent = new Map<string, { amountPaise: number; at: number; created: Promise<CreatedOrder> }>();
const RECENT_MS = 15 * 60_000;

function buyerFields(customer: CheckoutCustomer | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  const digits = (customer?.phone ?? "").replace(/\D/g, "");
  if (digits.length >= 10) out.phone = digits.slice(-10);
  if (customer?.email) out.email = customer.email;
  if (customer?.name) out.buyer_name = customer.name.slice(0, 100);
  return out;
}

// ── webhooks ────────────────────────────────────────────────────────────

/** Strict `application/x-www-form-urlencoded` → pairs. Throws on malformed escapes. */
function parseForm(raw: string): Array<[string, string]> {
  if (raw === "") return [];
  const decode = (s: string) => decodeURIComponent(s.replace(/\+/g, " "));
  return raw.split("&").map((piece) => {
    const at = piece.indexOf("=");
    return at < 0 ? [decode(piece), ""] : [decode(piece.slice(0, at)), decode(piece.slice(at + 1))];
  });
}

/** The MAC message: every value except `mac`, ordered by key case-insensitively, joined with `|`. */
function macMessage(fields: Record<string, string>): string {
  return Object.keys(fields)
    .filter((k) => k !== "mac")
    .sort((a, b) => { const x = a.toLowerCase(), y = b.toLowerCase(); return x < y ? -1 : x > y ? 1 : 0; })
    .map((k) => fields[k])
    .join("|");
}

/** How Instamojo signs a webhook. Exported for tests and the self-check. */
export function signInstamojoWebhook(fields: Record<string, string>, salt: string): string {
  return createHmac("sha1", salt).update(macMessage(fields), "utf8").digest("hex");
}

const invalid = (reason: string, eventType = ""): WebhookVerdict => ({
  valid: false, externalEventId: "", eventType, gatewayOrderId: null, amountPaise: null,
  gatewayPaymentId: null, gatewayRefundId: null, reason,
});

/** `Credit` / `Failed` → our vocabulary. Anything else is recorded and moves nothing. */
export function instamojoEventType(status: string | undefined): string {
  if (status === "Credit") return "payment.captured";
  if (status === "Failed") return "payment.failed";
  return status ? `instamojo.${status.toLowerCase().replace(/[^a-z0-9_]/g, "_").slice(0, 40)}` : "";
}

const MONEY_EVENTS = new Set(["payment.captured", "payment.failed"]);

export function verifyInstamojoWebhook(rawBody: unknown): WebhookVerdict {
  try {
    const salt = process.env.INSTAMOJO_PRIVATE_SALT?.trim();
    if (!salt) return invalid("INSTAMOJO_PRIVATE_SALT is not set");
    if (typeof rawBody !== "string") return invalid("body is not text");

    let pairs: Array<[string, string]>;
    try {
      pairs = parseForm(rawBody);
    } catch {
      return invalid("body is not form-encoded");
    }
    const fields: Record<string, string> = Object.create(null) as Record<string, string>;
    const seen = new Set<string>();
    for (const [k, v] of pairs) {
      // Keys are case-folded for ordering, so two keys that fold together
      // would make the signed order ambiguous. Refused, never guessed.
      if (!/^[\x21-\x7e]{1,64}$/.test(k)) return invalid("field name is not printable ASCII");
      if (seen.has(k.toLowerCase())) return invalid("duplicate field");
      seen.add(k.toLowerCase());
      fields[k] = v;
    }
    const given = (fields.mac ?? "").toLowerCase();
    if (!/^[0-9a-f]{40}$/.test(given)) return invalid("mac is missing or malformed");

    const expected = Buffer.from(signInstamojoWebhook(fields, salt), "utf8");
    const valid = expected.length === given.length && timingSafeEqual(expected, Buffer.from(given, "utf8"));
    if (!valid) return invalid("signature mismatch", instamojoEventType(fields.status));

    const eventType = instamojoEventType(fields.status);
    const paymentId = fields.payment_id ?? "";
    const requestId = fields.payment_request_id ?? "";
    const amountPaise = fields.amount === undefined ? null : rupeesToPaise(fields.amount);

    if (MONEY_EVENTS.has(eventType)) {
      // ⚠️ An amount we cannot read is a refusal, never a null: a null would
      //    skip record_payment_event's amount-mismatch check.
      if (amountPaise === null) return invalid("amount is not a rupee amount we can read exactly", eventType);
      if (!PAYMENT_ID.test(paymentId)) return invalid("payment_id is missing or malformed", eventType);
      if (!REQUEST_ID.test(requestId)) return invalid("payment_request_id is missing or malformed", eventType);
    }
    if (fields.currency !== undefined && fields.currency !== "" && fields.currency !== "INR") {
      return invalid("currency is not INR", eventType);
    }

    // No delivery id is sent. Event + payment id is stable across their
    // retries and distinct across outcomes; namespaced per gateway.
    const externalEventId = eventType && paymentId ? `instamojo:${eventType}:${paymentId}` : "";
    return {
      valid: true,
      externalEventId,
      eventType,
      gatewayOrderId: requestId || null,
      amountPaise,
      gatewayPaymentId: paymentId || null,
      gatewayRefundId: null,
    };
  } catch {
    return invalid("unreadable body");
  }
}

// ── refunds and reconciliation ──────────────────────────────────────────

const PaymentSchema = z.object({
  id: z.string(),
  status: z.boolean().nullable().optional(),
  amount: Amount,
  currency: z.string().optional(),
  cases: z.array(z.union([z.string(), z.object({ id: z.string() }).passthrough()])).optional(),
});
type Payment = z.infer<typeof PaymentSchema>;

const CaseSchema = z.object({
  id: z.string(),
  resolution_status: z.string().nullable().optional(),
  refund_amount: Amount.nullable().optional(),
  transaction_id: z.string().nullable().optional(),
});
type RefundCase = z.infer<typeof CaseSchema>;

const RefundResponseSchema = z.object({
  success: z.boolean().optional(),
  refund: z.object({ id: z.string(), payment_id: z.string().optional(), refund_amount: Amount.optional() }),
});

const idFromLink = (link: string | { id: string }, segment: string): string | null => {
  if (typeof link !== "string") return link.id;
  const m = new RegExp(`/${segment}/([A-Za-z0-9]+)/?$`).exec(link);
  return m?.[1] ?? null;
};

/** A refund case → our vocabulary. FINI_CONC is "Refunded"; FINI_WITH is cancelled. */
export function instamojoRefundOutcome(c: Pick<RefundCase, "resolution_status">): "processed" | "failed" | "pending" {
  if (c.resolution_status === "FINI_CONC") return "processed";
  if (c.resolution_status === "FINI_WITH" || c.resolution_status === "FINI_DENY") return "failed";
  return "pending";
}

async function casesFor(c: Config, payment: Payment): Promise<RefundCase[]> {
  const out: RefundCase[] = [];
  for (const link of payment.cases ?? []) {
    const id = idFromLink(link, "cases");
    if (!id || !CASE_ID.test(id)) throw new Error("instamojo_case_link_unreadable");
    out.push(await readJson(await call(c, `/v2/resolutioncenter/cases/${id}/`), CaseSchema, "case"));
  }
  return out;
}

async function paymentById(c: Config, id: string): Promise<Payment> {
  if (!PAYMENT_ID.test(id)) throw new Error("instamojo_payment_id_malformed");
  return readJson(await call(c, `/v2/payments/${id}/`), PaymentSchema, "payment");
}

/** Pure, for tests: one payment request's payments and refund cases → a settlement row. */
export function summariseInstamojoRequest(
  gatewayOrderId: string,
  request: Pick<PaymentRequest, "amount">,
  payments: Payment[],
  casesByPayment: Map<string, RefundCase[]>,
): SettlementRow {
  const paid = payments.find((p) => p.status === true);
  const failed = payments.some((p) => p.status === false);
  const amountPaise = rupeesToPaise(paid ? paid.amount : request.amount);
  if (amountPaise === null) throw new Error("instamojo_reconciliation_unreadable_amount");
  let refundedPaise = 0;
  for (const rc of paid ? casesByPayment.get(paid.id) ?? [] : []) {
    if (instamojoRefundOutcome(rc) !== "processed") continue;
    const p = rupeesToPaise(rc.refund_amount);
    if (p === null) throw new Error("instamojo_reconciliation_unreadable_refund");
    refundedPaise += p;
  }
  const status = paid
    ? refundedPaise >= amountPaise ? "refunded" : refundedPaise > 0 ? "partially_refunded" : "captured"
    : failed ? "failed" : "created";
  return { gatewayOrderId, status, amountPaise, refundedPaise };
}

function refundType(reason: string): string {
  if (/duplicate|second payment|twice/i.test(reason)) return "RFD";
  if (/cancel|resched/i.test(reason)) return "TAN";
  return "PTH";
}

// ── the adapter ─────────────────────────────────────────────────────────

export const instamojoProvider: PaymentProvider & { readonly gateway: "instamojo" } = {
  gateway: "instamojo",
  dryRun: false,

  async createOrder({ orderId, amountPaise, customer }): Promise<CreatedOrder> {
    const c = config("createOrder");
    const origin = appUrl("createOrder");
    if (!Number.isSafeInteger(amountPaise) || amountPaise < INSTAMOJO_MIN_PAISE || amountPaise > INSTAMOJO_MAX_PAISE) {
      throw new InstamojoAmountError("This amount can't be paid through our payment provider in one payment. Nothing has been charged.");
    }
    const prior = recent.get(orderId);
    if (prior && prior.amountPaise === amountPaise && Date.now() - prior.at < RECENT_MS) return prior.created;

    const created = (async (): Promise<CreatedOrder> => {
      const res = await call(c, "/v2/payment_requests/", {
        amount: paiseToRupees(amountPaise),
        purpose: `Order ${orderId.replace(/-/g, "").slice(0, 20)}`,
        ...buyerFields(customer),
        redirect_url: `${origin}/api/payments/return/instamojo`,
        webhook: `${origin}/api/payments/webhook/instamojo`,
        allow_repeated_payments: "False",
        send_email: "False",
        send_sms: "False",
      });
      const pr = checkedRequest(await readJson(res, PaymentRequestSchema, "payment_request"), amountPaise);
      return { gatewayOrderId: pr.id, amountPaise, publicKey: null, handoff: handoffFor(pr) };
    })();
    recent.set(orderId, { amountPaise, at: Date.now(), created });
    created.catch(() => recent.delete(orderId));
    return created;
  },

  async resumeCheckout({ gatewayOrderId, amountPaise }): Promise<CheckoutHandoff> {
    const c = config("resumeCheckout");
    if (!REQUEST_ID.test(gatewayOrderId)) throw new Error("instamojo_payment_request_id_malformed");
    const pr = checkedRequest(
      await readJson(await call(c, `/v2/payment_requests/${gatewayOrderId}/`), PaymentRequestSchema, "payment_request"),
      amountPaise, gatewayOrderId,
    );
    if ((pr.status ?? "") === "Completed") throw new Error("instamojo_payment_request_not_payable_completed");
    if (pr.expires_at && Date.parse(pr.expires_at) <= Date.now()) throw new Error("instamojo_payment_request_not_payable_expired");
    return handoffFor(pr);
  },

  verifyWebhook(rawBody) {
    // The MAC travels in the body (`mac`), not a header; `signature` is unused.
    return verifyInstamojoWebhook(rawBody);
  },

  /**
   * One refund per payment (their FAQ). `transaction_id` = OUR refund id,
   * which Instamojo uses to refuse a replayed case — but what a replay
   * ANSWERS is undocumented, so the existing cases are read FIRST: ours is
   * returned, anyone else's refuses, and only an untouched payment is posted.
   */
  async refund({ gatewayPaymentId, amountPaise, reason, idempotencyKey }) {
    const c = config("refund");
    const findOurs = async (): Promise<{ gatewayRefundId: string } | null> => {
      const payment = await paymentById(c, gatewayPaymentId);
      for (const rc of await casesFor(c, payment)) {
        if (rc.transaction_id === idempotencyKey) {
          if (rc.refund_amount !== undefined && rc.refund_amount !== null && rupeesToPaise(rc.refund_amount) !== amountPaise) {
            throw new Error("instamojo_refund_amount_mismatch");
          }
          return { gatewayRefundId: rc.id };
        }
        if (rc.resolution_status !== "FINI_WITH") throw new Error("instamojo_payment_already_has_a_refund");
      }
      return null;
    };

    const existing = await findOurs();
    if (existing) return existing;

    const res = await call(c, `/v2/payments/${gatewayPaymentId}/refund/`, {
      transaction_id: idempotencyKey,
      type: refundType(reason),
      body: (reason || "Refund").slice(0, 255),
      refund_amount: paiseToRupees(amountPaise),
    });
    if (!res.ok) {
      // A replay, or a timeout that did land: find it rather than guess.
      const after = await findOurs();
      if (after) return after;
      throw new Error(`instamojo_refund_${res.status}`);
    }
    const body = await readJson(res, RefundResponseSchema, "refund");
    if (body.success === false || !CASE_ID.test(body.refund.id)) throw new Error("instamojo_refund_unreadable");
    if (body.refund.payment_id !== undefined && body.refund.payment_id !== gatewayPaymentId) throw new Error("instamojo_refund_payment_mismatch");
    if (body.refund.refund_amount !== undefined && rupeesToPaise(body.refund.refund_amount) !== amountPaise) {
      throw new Error("instamojo_refund_amount_mismatch");
    }
    return { gatewayRefundId: body.refund.id };
  },

  async payout() {
    throw new PaymentGatewayNotConfiguredError("instamojo", "payout",
      "Instamojo payouts are not implemented: its v2 API has no split settlement to a partner's account. Nothing was transferred.");
  },

  /** THEIR view of OUR Instamojo orders created on `date`. ⚠️ THROWS on any failure; never []. */
  async settlementReport(date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("instamojo_reconciliation_invalid_date");
    const c = config("settlementReport");
    const { serviceStore } = await import("@/lib/db");
    const ours = (await serviceStore().payments.allOrdersUpTo(date))
      .filter((o) => o.gateway === "instamojo" && o.gatewayOrderId && o.createdAt.slice(0, 10) === date);
    const rows: SettlementRow[] = [];
    for (const o of ours) {
      const id = o.gatewayOrderId!;
      if (!REQUEST_ID.test(id)) throw new Error("instamojo_reconciliation_bad_request_id");
      const pr = await readJson(await call(c, `/v2/payment_requests/${id}/`), PaymentRequestSchema, "reconciliation");
      const payments: Payment[] = [];
      const cases = new Map<string, RefundCase[]>();
      for (const link of pr.payments ?? []) {
        const pid = idFromLink(link, "payments");
        if (!pid) throw new Error("instamojo_reconciliation_payment_link_unreadable");
        const p = await paymentById(c, pid);
        payments.push(p);
        if (p.status === true) cases.set(p.id, await casesFor(c, p));
      }
      rows.push(summariseInstamojoRequest(id, pr, payments, cases));
    }
    return rows;
  },

  /** Zero money: a token, an authenticated read that must 404, and a MAC round trip. */
  async selfCheck(): Promise<SelfCheckResult> {
    const m = modeFromVariable(process.env, "INSTAMOJO_ENV");
    const mode = m;
    let c: Config;
    try {
      c = config("selfCheck");
      appUrl("selfCheck");
    } catch (e) {
      return { passed: false, mode, detail: e instanceof PaymentGatewayNotConfiguredError ? e.message.replace(/^\[payments:instamojo\] selfCheck refused: /, "") : "Instamojo is not configured." };
    }
    const salt = process.env.INSTAMOJO_PRIVATE_SALT?.trim();
    if (!salt) return { passed: false, mode, detail: "INSTAMOJO_PRIVATE_SALT is not configured." };

    let status: number;
    try {
      await accessToken(c, true);
      status = (await call(c, `/v2/payment_requests/${randomUUID().replace(/-/g, "")}/`)).status;
    } catch (e) {
      const msg = e instanceof Error ? e.message : "";
      return { passed: false, mode, detail: /^instamojo_token_4/.test(msg) ? `Instamojo's ${c.mode} API rejected these client credentials.` : `Could not reach Instamojo's ${c.mode} API.` };
    }
    if (status === 401 || status === 403) return { passed: false, mode, detail: `Instamojo's ${c.mode} API refused an authenticated read (HTTP ${status}).` };
    if (status !== 404) return { passed: false, mode, detail: `Instamojo's ${c.mode} API answered HTTP ${status} where an unknown payment request should be 404.` };

    const fields: Record<string, string> = {
      amount: "9.00", currency: "INR", payment_id: "MOJO0000000000000000",
      payment_request_id: "0".repeat(32), status: "Credit",
    };
    const body = (f: Record<string, string>) => new URLSearchParams(f).toString();
    const mac = signInstamojoWebhook(fields, salt);
    const signed = verifyInstamojoWebhook(body({ ...fields, mac }));
    const tampered = verifyInstamojoWebhook(body({ ...fields, amount: "90.00", mac }));
    if (!signed.valid || tampered.valid) {
      return { passed: false, mode, detail: "Webhook verification did not accept its own MAC, or accepted a tampered body." };
    }
    return { passed: true, mode, detail: `Keys accepted by Instamojo's ${c.mode} API; webhook MACs verify and a tampered body is refused.` };
  },
};
