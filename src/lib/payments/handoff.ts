/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE CHECKOUT HANDOFF — what the browser needs to reach a provider
 * ═══════════════════════════════════════════════════════════════════════
 *  Providers differ in how a payer gets to their payment page, and the
 *  difference is the whole of what the browser has to know:
 *
 *    modal      a JS SDK opens a sheet over our page. Razorpay needs its
 *               public key and order id; Cashfree a payment session id and
 *               which of its two environments to load.
 *    redirect   navigate to a hosted page (Instamojo, Easebuzz).
 *    form_post  POST a signed form to the provider (PayU).
 *
 *  An adapter produces one; the server returns it unchanged beside the
 *  fields the Razorpay checkout already read (`publicKey`,
 *  `gatewayOrderId`), so the Razorpay path is byte-identical; the browser
 *  dispatches on it in `src/components/payments/gatewayCheckout.ts`.
 *
 *  ⚠️  NOTHING IN A HANDOFF IS SECRET, AND NOTHING IN IT IS TRUSTED BACK.
 *      It goes to the payer's browser. A success the browser reports is
 *      only ever "awaiting confirmation" — the signed webhook, verified on
 *      the server, is what moves an order to paid (rule 7).
 *
 *  Pure types and pure functions; imported by client components.
 * ═══════════════════════════════════════════════════════════════════════
 */
import type { HandoffKind, ProviderId } from "./registry";

export type CheckoutHandoff =
  | {
      kind: "modal"; sdk: "razorpay";
      /** Razorpay's key id. A publishable value, never the secret. */
      publicKey: string | null;
      gatewayOrderId: string;
    }
  | {
      kind: "modal"; sdk: "cashfree";
      paymentSessionId: string;
      /** Which Cashfree environment the SDK must load against. */
      mode: "sandbox" | "production";
    }
  | { kind: "redirect"; url: string }
  | { kind: "form_post"; action: string; fields: Record<string, string> }
  /** Dry run: the local sandbox sheet stands in for every provider. */
  | { kind: "sandbox" };

/**
 * What the browser reports once the provider's own success callback fires.
 * Razorpay's carries a signature `/api/payments/confirm` can verify; the
 * others do not, so for them the browser goes straight to "awaiting
 * confirmation" and lets the webhook settle it.
 */
export type HandoffSuccess =
  | { gateway: "razorpay"; paymentId: string; gatewayOrderId: string; signature: string }
  | { gateway: Exclude<ProviderId, "razorpay">; gatewayOrderId: string | null };

/** The kind a handoff is, in the registry's vocabulary (`sandbox` is not a provider's). */
export function handoffKindOf(h: CheckoutHandoff): HandoffKind | "sandbox" {
  return h.kind;
}

/**
 * The handoff a Razorpay-shaped response implies, for a response that
 * predates `handoff` (or a test fake that never set one). Exactly the two
 * fields the Razorpay sheet has always been opened with.
 */
export function razorpayHandoff(input: { publicKey: string | null; gatewayOrderId: string }): CheckoutHandoff {
  return { kind: "modal", sdk: "razorpay", publicKey: input.publicKey, gatewayOrderId: input.gatewayOrderId };
}

/**
 * Whether the browser has enough to open a sheet. Razorpay without a key
 * cannot open (the "Payments are unavailable" branch every caller already
 * has); the others carry their own material.
 */
export function canOpenHandoff(h: CheckoutHandoff | null | undefined): boolean {
  if (!h) return false;
  switch (h.kind) {
    case "modal":
      return h.sdk === "razorpay" ? Boolean(h.publicKey) && Boolean(h.gatewayOrderId) : Boolean(h.paymentSessionId);
    case "redirect":
      return isHttpsUrl(h.url);
    case "form_post":
      return isHttpsUrl(h.action);
    case "sandbox":
      return true;
  }
}

/**
 * A provider page is always https. Checked in the browser too, so a
 * malformed adapter response cannot turn checkout into `javascript:`.
 */
export function isHttpsUrl(raw: string): boolean {
  try {
    return new URL(raw).protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * The handoff from a checkout response. A response without one (every
 * Razorpay response before 285, and every test fake) is read as the
 * Razorpay sheet it always was.
 */
export function handoffFromResponse(data: {
  handoff?: CheckoutHandoff | null;
  publicKey?: string | null;
  gatewayOrderId?: string;
}): CheckoutHandoff {
  return data.handoff ?? razorpayHandoff({ publicKey: data.publicKey ?? null, gatewayOrderId: data.gatewayOrderId ?? "" });
}
