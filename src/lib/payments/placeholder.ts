/**
 * ═══════════════════════════════════════════════════════════════════════
 *  PLACEHOLDER ADAPTER — LISTED, NEVER USABLE
 * ═══════════════════════════════════════════════════════════════════════
 *  What `index.ts` loads for a provider the registry lists but nobody has
 *  implemented yet (PayU, Instamojo and Easebuzz on 16 Oct 2026). It moves
 *  no money and trusts no webhook:
 *
 *    · every money method REJECTS with `PaymentGatewayNotConfiguredError`
 *      (code PAYMENTS_NOT_CONFIGURED → 503, "Nothing has been charged");
 *    · `verifyWebhook` is valid:false for every input, so a delivery to
 *      `/api/payments/webhook/<id>` is answered 400 and moves nothing;
 *    · `selfCheck` never passes, so the admin switch can never select it.
 *
 *  Three independent locks, any one of which keeps money off it: this file,
 *  `implemented: false` in `registry.ts`, and the empty id patterns in
 *  `payment_gateways` (285). Replacing the loader in `index.ts` with a real
 *  adapter is step one of "Adding a provider" (docs/PAYMENTS_GATEWAY_SWITCH.md).
 * ═══════════════════════════════════════════════════════════════════════
 */
import {
  PaymentGatewayNotConfiguredError,
  type CreatedOrder,
  type LiveGateway,
  type PaymentProvider,
  type SettlementRow,
  type WebhookVerdict,
} from "./provider";
import type { CheckoutHandoff } from "./handoff";

export function placeholderAdapter<G extends LiveGateway>(gateway: G): PaymentProvider & { readonly gateway: G } {
  const refuse = (operation: string) =>
    new PaymentGatewayNotConfiguredError(
      gateway,
      operation,
      `the ${gateway} adapter is a placeholder (src/lib/payments/placeholder.ts). ` +
        "No request was sent and no money moved. See docs/PAYMENTS_GATEWAY_SWITCH.md, \"Adding a provider\".",
    );

  return {
    gateway,
    dryRun: false,
    async createOrder(): Promise<CreatedOrder> { throw refuse("createOrder"); },
    async resumeCheckout(): Promise<CheckoutHandoff> { throw refuse("resumeCheckout"); },
    /**
     * Never valid. Not "valid when the signature matches something": there is
     * no implemented scheme to match against, and a placeholder that accepted
     * anything would be an unauthenticated endpoint that marks orders paid.
     */
    verifyWebhook(): WebhookVerdict {
      return {
        valid: false, externalEventId: "", eventType: "", gatewayOrderId: null, amountPaise: null,
        reason: `${gateway} adapter is a placeholder; no webhook is trusted until it is implemented`,
      };
    },
    async refund(): Promise<{ gatewayRefundId: string }> { throw refuse("refund"); },
    async payout(): Promise<{ gatewayPayoutId: string }> { throw refuse("payout"); },
    async settlementReport(): Promise<SettlementRow[]> { throw refuse("settlementReport"); },
    async selfCheck() {
      return { passed: false, mode: null, detail: `The ${gateway} adapter is not implemented yet, so it cannot be checked or selected.` };
    },
  };
}
