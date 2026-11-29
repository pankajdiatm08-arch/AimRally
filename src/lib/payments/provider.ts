/**
 * ═══════════════════════════════════════════════════════════════════════
 *  PAYMENTS PROVIDER — PORTABILITY SEAM #4
 * ═══════════════════════════════════════════════════════════════════════
 *  ⚠️  THE REGULATORY CONSTRAINT THAT SHAPES THIS ENTIRE FILE:
 *
 *      MONEY NEVER LANDS IN OUR ACCOUNT. A licensed aggregator holds the
 *      funds and splits them. This interface therefore has NO method that
 *      transfers money to us and none that pays a mentor from a balance we
 *      control — because we have no balance. We ask the aggregator to
 *      create an order, we verify what it tells us happened, and we ask it
 *      to settle a split.
 *
 *      Holding learner funds without a PPI or PA licence is the mistake
 *      that closes a company. It is not a preference.
 *
 *  Amounts are integer paise everywhere (rule 1).
 *
 *  Dry-run is the default. Razorpay onboarding, KYC and settlement account
 *  approval take weeks, and the entire payment flow — orders, webhooks,
 *  escrow states, invoices, refunds, payouts — must be buildable and
 *  testable before any of that clears.
 *
 *  Which live gateway opens NEW checkouts is the admin console's
 *  `payment_gateway_settings` row (285), falling back to `PAYMENTS_GATEWAY`
 *  (razorpay when unset) — see `./selection.ts`. Every order records the
 *  gateway that created it, and everything after creation (webhook,
 *  refund, reconciliation) goes through THAT gateway. The provider list is
 *  `./registry.ts`; what a switch involves beyond this interface is
 *  docs/PAYMENTS_GATEWAY_SWITCH.md.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { createHmac, timingSafeEqual } from "crypto";
import { dryRunDefault } from "@/lib/config/env";
import { PROVIDER_IDS, type ProviderId } from "./registry";
import type { CheckoutHandoff } from "./handoff";

export type { CheckoutHandoff } from "./handoff";

export type PaymentGateway = ProviderId | "mock";

/**
 * A gateway a deploy may NAME in `PAYMENTS_GATEWAY`.
 *
 * `mock` is deliberately not one. The mock is chosen by `PAYMENTS_DRY_RUN`
 * and nothing else, so there is exactly one switch between simulated and
 * real money — a second spelling of "simulated" would be a second place to
 * get it wrong.
 */
export type LiveGateway = Exclude<PaymentGateway, "mock">;

/** Every provider the registry lists. Listed is not selectable: see `./registry.ts`. */
export const LIVE_GATEWAYS = PROVIDER_IDS satisfies readonly LiveGateway[];

/**
 * Raised instead of moving money when the selected gateway cannot be used:
 * `PAYMENTS_GATEWAY` names nothing we know, or names an adapter that is
 * still a placeholder.
 *
 * ⚠️  THE CODE IS `PAYMENTS_NOT_CONFIGURED` ON PURPOSE. `failFromError`
 *     maps it to a 503 and the curated "Nothing has been charged" copy, and
 *     discards this message — which names environment variables and belongs
 *     in the server log, never in front of a learner.
 */
export class PaymentGatewayNotConfiguredError extends Error {
  readonly code = "PAYMENTS_NOT_CONFIGURED" as const;

  constructor(
    readonly gateway: string,
    /** The provider method that refused, or `select` for the env var itself. */
    readonly operation: string,
    detail: string,
  ) {
    super(`[payments:${gateway}] ${operation} refused: ${detail}`);
    this.name = "PaymentGatewayNotConfiguredError";
  }
}

/**
 * `PAYMENTS_GATEWAY` as a gateway, or null when the value is not one.
 *
 * Unset or blank is Razorpay — the gateway every existing deploy already
 * uses, so adding this variable changes nothing until somebody sets it.
 * A value that is SET and unrecognised is null, never Razorpay: a typo of
 * `cashfree` that quietly charged through the old gateway is the failure
 * this exists to prevent.
 */
export function parseGateway(raw: string | undefined): LiveGateway | null {
  const value = (raw ?? "").trim().toLowerCase();
  if (value === "") return "razorpay";
  return (LIVE_GATEWAYS as readonly string[]).includes(value) ? (value as LiveGateway) : null;
}

/** The configured gateway, or a refusal. Fails closed (rule 7). */
export function configuredGateway(): LiveGateway {
  const raw = process.env.PAYMENTS_GATEWAY;
  const gateway = parseGateway(raw);
  if (gateway) return gateway;
  throw new PaymentGatewayNotConfiguredError(
    String(raw).slice(0, 40),
    "select",
    `PAYMENTS_GATEWAY=${JSON.stringify(String(raw).slice(0, 40))} is not a recognised gateway. ` +
      `Use one of: ${LIVE_GATEWAYS.join(", ")} (unset means razorpay). ` +
      "An unknown value is refused rather than treated as Razorpay, so a typo cannot route money " +
      "through a gateway nobody chose. Dry run is NOT exempt: the typo should surface in QA, not in production.",
  );
}

export type CreatedOrder = {
  gatewayOrderId: string;
  amountPaise: number;
  /** Handed to the client SDK. Never a secret. Razorpay's key id; null for providers with none. */
  publicKey: string | null;
  /**
   * What the browser needs to reach this provider (285). Optional only so an
   * adapter or test fake written before it still reads as the Razorpay sheet
   * it always was (`handoffFromResponse`). Every 285 adapter sets it.
   */
  handoff?: CheckoutHandoff;
};

/**
 * Who is paying, for providers that require it on the order (Cashfree asks
 * for a phone number). Razorpay ignores it, so its request body is unchanged.
 */
export type CheckoutCustomer = {
  id: string;
  name?: string | null;
  email?: string | null;
  phone?: string | null;
};

export type WebhookVerdict = {
  valid: boolean;
  /** The aggregator's own id for this event — THE idempotency key. */
  externalEventId: string;
  eventType: string;
  gatewayOrderId: string | null;
  amountPaise: number | null;
  reason?: string;
  /**
   * The captured payment / refund the event names, for providers whose
   * payload is not Razorpay's shape (285). Absent for Razorpay and the mock,
   * whose ids `record_payment_event` still reads from the payload itself.
   */
  gatewayPaymentId?: string | null;
  gatewayRefundId?: string | null;
};

/** Read-only request headers. A provider may sign more than the body (Cashfree's timestamp). */
export type WebhookHeaders = { get(name: string): string | null };

/** The outcome of a zero-money self-check. Never carries key material or a response body. */
export type SelfCheckResult = {
  passed: boolean;
  mode: "test" | "live" | null;
  /** One sentence, for the operator. */
  detail: string;
};

/** One order as the AGGREGATOR sees it, from their settlement report. */
export type SettlementRow = {
  gatewayOrderId: string;
  /** Their vocabulary, not ours: "captured", "refunded", "failed". */
  status: string;
  amountPaise: number;
  refundedPaise: number;
};

export interface PaymentProvider {
  readonly gateway: PaymentGateway;
  readonly dryRun: boolean;

  createOrder(input: {
    orderId: string;
    amountPaise: number;
    learnerId: string;
    notes?: Record<string, string>;
    /** 285. Required by some providers; ignored by Razorpay. */
    customer?: CheckoutCustomer;
  }): Promise<CreatedOrder>;

  /**
   * 285. The handoff for an order ALREADY bound to this provider, so a
   * retried checkout reopens the same gateway order instead of creating a
   * second one. Razorpay needs only its key; Cashfree re-reads the order's
   * payment session. Optional so pre-285 fakes compile; the service falls
   * back to the Razorpay shape when it is absent.
   */
  resumeCheckout?(input: { orderId: string; gatewayOrderId: string; amountPaise: number }): Promise<CheckoutHandoff>;

  /** Verify a webhook. Returns valid:false rather than throwing — an
   *  unverified webhook is a normal hostile event, not an exception.
   *  `headers` (285) carries what a provider signs besides the body;
   *  Razorpay and the mock ignore it. */
  verifyWebhook(rawBody: string, signature: string | null, headers?: WebhookHeaders): WebhookVerdict;

  refund(input: {
    gatewayPaymentId: string;
    /** 285. Cashfree refunds are keyed by ORDER, not payment. Razorpay ignores it. */
    gatewayOrderId?: string | null;
    amountPaise: number;
    reason: string;
    /** Stable internal refund id. Sent as the gateway idempotency key. */
    idempotencyKey: string;
  }): Promise<{ gatewayRefundId: string }>;

  /** Asks the AGGREGATOR to settle the mentor's share to their account. */
  payout(input: {
    /** Captured payment that funds this Route transfer. */
    gatewayPaymentId: string;
    gatewayAccountRef: string;
    amountPaise: number;
    reference: string;
  }): Promise<{ gatewayPayoutId: string }>;

  /**
   * THEIR ledger for a date, for reconciliation.
   *
   * Must THROW rather than return an empty array when the gateway cannot
   * be reached. "No answer" and "no orders" are different facts, and
   * conflating them raises a phantom_order for every live order we hold.
   */
  settlementReport(date: string): Promise<SettlementRow[]>;

  /**
   * 285. A check that MOVES NO MONEY: the keys authenticate against the
   * provider's API, and this adapter's own `verifyWebhook` accepts a body
   * signed with the configured secret and refuses it tampered. The admin
   * console records the result; a provider cannot be selected without a
   * recent pass. Optional so pre-285 fakes compile — a provider without
   * one can never pass, so it can never be selected.
   */
  selfCheck?(): Promise<SelfCheckResult>;
}

/**
 * Dry run unless explicitly disabled, and off by default in production.
 *
 * Goes through `dryRunDefault` rather than comparing the env string here:
 * this file used to test `NEXT_PUBLIC_APP_ENV !== "production"` directly,
 * so a deploy spelling it `prod` stayed in dry run and took no money while
 * checkout appeared to work.
 */
export const PAYMENTS_DRY_RUN = dryRunDefault("PAYMENTS_DRY_RUN");

/**
 * Platform commission in basis points. 0 means we take nothing, which is
 * the correct setting while the product is free to operate — and it keeps
 * the split arithmetic exercised rather than bypassed.
 */
export const PLATFORM_FEE_BPS = Number(process.env.PLATFORM_FEE_BPS ?? "0");

/** Constant-time HMAC comparison. A `===` here leaks timing. */
export function verifyHmac(raw: string, signature: string | null, secret: string): boolean {
  if (!signature) return false;
  const expected = createHmac("sha256", secret).update(raw).digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(signature, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Mock aggregator. Behaves like the real one — including signing webhooks,
 * so signature verification is exercised offline rather than stubbed out.
 */
const MOCK_SECRET = process.env.PAYMENTS_MOCK_SECRET ?? "mock-aggregator-secret";

/**
 * Every order id the mock aggregator issues starts with this, and no real
 * gateway's does. Migration 233 relies on it: an unpaid order bound in dry
 * run may be re-bound once the live gateway takes over.
 */
export const MOCK_GATEWAY_ORDER_PREFIX = "mock_order_";

export const mockProvider: PaymentProvider = {
  gateway: "mock",
  dryRun: true,

  async createOrder({ orderId, amountPaise }) {
    console.info(`[payments:dry-run] order ${orderId} for ${amountPaise} paise`);
    return {
      gatewayOrderId: `${MOCK_GATEWAY_ORDER_PREFIX}${orderId.replace(/-/g, "").slice(0, 20)}`,
      amountPaise,
      publicKey: "mock_key",
      handoff: { kind: "sandbox" },
    };
  },

  async resumeCheckout() {
    return { kind: "sandbox" };
  },

  verifyWebhook(rawBody, signature) {
    const valid = verifyHmac(rawBody, signature, MOCK_SECRET);
    let parsed: {
      id?: string; event?: string; order_id?: string; amount?: number;
    } = {};
    try {
      const raw: unknown = JSON.parse(rawBody);
      /**
       * ⚠️  `JSON.parse("null")` RETURNS null, AND null IS VALID JSON.
       *
       *     The catch below only fires on a parse FAILURE, so a body of the
       *     four characters `null` assigned null here and the very next
       *     `parsed.id` threw
       *
       *         TypeError: Cannot read properties of null (reading 'id')
       *
       *     which escaped `handleWebhook`, missed the route's FORBIDDEN and
       *     CONFLICT mapping, and became a 500. On the MONEY webhook — whose
       *     own comment says a 500 makes the gateway retry forever and that
       *     the retry storm is worse than the missed event. Unauthenticated,
       *     one line of curl.
       *
       *     Arrays too: `JSON.parse("[1,2,3)")` is an object to `typeof` and
       *     has no `id`, which would read as an empty event rather than a
       *     rejected one.
       *
       *     Found by the malformed-input sweep. The real Razorpay provider
       *     had it identically — see the matching note there.
       */
      if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
        return { valid: false, externalEventId: "", eventType: "", gatewayOrderId: null, amountPaise: null, reason: "body is not a JSON object" };
      }
      parsed = raw as typeof parsed;
    } catch {
      return { valid: false, externalEventId: "", eventType: "", gatewayOrderId: null, amountPaise: null, reason: "unparseable body" };
    }
    return {
      valid,
      externalEventId: parsed.id ?? "",
      eventType: parsed.event ?? "",
      gatewayOrderId: parsed.order_id ?? null,
      amountPaise: typeof parsed.amount === "number" ? parsed.amount : null,
      reason: valid ? undefined : "signature mismatch",
    };
  },

  /**
   * ⚠️  `rfnd_mock…`, NOT `mock_rfnd…`. THE PREFIX IS LOAD-BEARING.
   *
   *     `record_refund_gateway_result` rejects any id that does not match
   *     `^rfnd_[A-Za-z0-9]+$` — migration 069, restated in 138, and mirrored
   *     in the mock RPC. This returned `mock_rfnd_…`, which fails that
   *     pattern, so every dry-run refund was recorded as a FAILED gateway
   *     submission: the service caught `VALIDATION_FAILED: invalid gateway
   *     refund id`, answered 200 with `retryScheduled: true`, and left the
   *     intent pending with a null `gateway_refund_id`. No refund could ever
   *     complete offline, and QA runs dry-run too.
   *
   *     Found by asking why a successful-looking refund had no gateway id.
   *     The rest of the codebase already had it right — the existing tests
   *     use `rfnd_mockL3` and `pay_mock_…` — so this one function was the
   *     odd one out. The validator is correct and stays strict: it is the
   *     shape the real aggregator returns.
   */
  async refund({ amountPaise, reason }) {
    console.info(`[payments:dry-run] refund ${amountPaise} paise — ${reason}`);
    return { gatewayRefundId: `rfnd_mock${Date.now()}` };
  },

  async payout({ amountPaise, reference }) {
    console.info(`[payments:dry-run] payout ${amountPaise} paise ref ${reference}`);
    return { gatewayPayoutId: `mock_pout_${Date.now()}` };
  },

  /**
   * The mock aggregator's ledger.
   *
   * By default it agrees with ours, so a reconciliation run comes back
   * CLEAN — which is one of the four go-live gates and therefore worth
   * being able to rehearse.
   *
   * Set `PAYMENTS_MOCK_RECON_DRIFT=true` to have it disagree on purpose,
   * one order per discrepancy class. That is how the admin queue and every
   * branch of the comparison get exercised offline, without waiting for a
   * real gateway to make a real mistake.
   *
   * Imported lazily: this module is otherwise pure and is imported by the
   * client-facing checkout path, which has no business pulling in the
   * database layer.
   */
  async settlementReport(date) {
    const { serviceStore } = await import("@/lib/db");
    const data = serviceStore();
    const orders = (await data.payments.allOrdersUpTo(date))
      .filter((order) => order.createdAt.slice(0, 10) === date);

    const drift = process.env.PAYMENTS_MOCK_RECON_DRIFT === "true";
    const rows: SettlementRow[] = [];
    let missed = false, phantom = false, mismatch = false, unrecorded = false;

    for (const o of orders) {
      if (!o.gatewayOrderId) continue;

      // Their vocabulary, not ours.
      const theirStatus =
        o.status === "paid_held" || o.status === "released" ? "captured"
        : o.status === "refunded" ? "refunded"
        : o.status === "partially_refunded" ? "partially_refunded"
        : o.status === "failed" ? "failed"
        : "created";

      if (drift && !missed && o.status === "attempted") {
        // They captured it; we never got the webhook. Must be `attempted`
        // rather than `created` — a `created` order has no gateway id yet,
        // so the aggregator could not report it at all.
        missed = true;
        rows.push({ gatewayOrderId: o.gatewayOrderId, status: "captured",
                    amountPaise: o.amountPaise, refundedPaise: 0 });
        continue;
      }
      if (drift && !phantom && o.status === "paid_held") {
        // Omit it entirely: we think it settled, they have no record.
        phantom = true;
        continue;
      }
      if (drift && !mismatch && o.status === "released") {
        mismatch = true;
        rows.push({ gatewayOrderId: o.gatewayOrderId, status: theirStatus,
                    amountPaise: o.amountPaise - 100, refundedPaise: 0 });
        continue;
      }
      if (drift && !unrecorded && o.status === "partially_refunded") {
        unrecorded = true;
        rows.push({ gatewayOrderId: o.gatewayOrderId, status: "refunded",
                    amountPaise: o.amountPaise, refundedPaise: o.amountPaise });
        continue;
      }

      rows.push({
        gatewayOrderId: o.gatewayOrderId,
        status: theirStatus,
        amountPaise: o.amountPaise,
        refundedPaise: o.refundedPaise,
      });
    }

    console.info(`[payments:dry-run] settlement report for ${date}: ${rows.length} orders` +
                 (drift ? " (drift injected)" : ""));
    return rows;
  },
};

/** Signs a body the way the mock aggregator would — for tests and seeds. */
export function signMockWebhook(rawBody: string): string {
  return createHmac("sha256", MOCK_SECRET).update(rawBody).digest("hex");
}
