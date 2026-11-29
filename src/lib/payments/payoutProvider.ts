/**
 * ═══════════════════════════════════════════════════════════════════════
 *  283 — THE PAYOUT-PROVIDER SEAM (automatic payouts)
 * ═══════════════════════════════════════════════════════════════════════
 *  Beside the gateway seam (`provider.ts`), not inside it: a gateway takes
 *  money in and, under Route, splits it at the gateway. A payout provider
 *  (RazorpayX Payouts, Cashfree Payouts) sends money OUT of the business's
 *  own current account to a partner's UPI ID. They are different contracts,
 *  different accounts and different KYC, so they are different interfaces.
 *
 *  ⚠️  NO REAL ADAPTER EXISTS YET, AND NONE CAN. A payout API needs a
 *      registered business and a current account. Until then the only
 *      provider is `unconfiguredPayoutProvider`, which refuses every send
 *      with a sentence an operator can act on. `ready` is false, so:
 *        · `releasePayout` refuses a release while the method is
 *          `automatic` (nothing is released that nothing could send);
 *        · `runAutomaticPayouts` claims nothing.
 *      Selecting `automatic` therefore cannot move money until a real
 *      adapter is written here and `payoutProvider()` returns it.
 *
 *  WHAT A REAL ADAPTER MUST DO (the contract, so the next person writes to it):
 *    · send `amountPaise` (integer paise, rule 1) to `vpa`, converting to
 *      rupees only at the edge, through strings — as `cashfree.ts` does;
 *    · use `reference` (our payout id) as the provider's idempotency key, so
 *      a retried send can never pay twice (rule 2);
 *    · return the provider's payout id, which `record_payout_gateway_success`
 *      attaches to the payout row; throw on refusal, which
 *      `record_payout_failure` records and retries.
 */

export type PayoutSendInput = {
  /** Our payout id. The provider's idempotency key. */
  reference: string;
  /** Integer paise: what the ledger owes (net of any TDS). */
  amountPaise: number;
  /** The partner's UPI ID, as on file. */
  vpa: string;
};

export type PayoutProvider = {
  readonly name: string;
  /** False: this provider cannot send money, and the app must not ask it to. */
  readonly ready: boolean;
  /** Why it is not ready, in words an operator can act on. Null when ready. */
  readonly notReadyReason: string | null;
  send(input: PayoutSendInput): Promise<{ providerPayoutId: string }>;
};

export const AUTOMATIC_PAYOUTS_UNAVAILABLE =
  "Automatic payouts need a payout account (RazorpayX or Cashfree Payouts), which needs a registered business and a current account. None is connected, so nothing was sent. Choose Manual or Route under Payout method.";

/** The only provider today. Refuses, clearly, every time. */
export const unconfiguredPayoutProvider: PayoutProvider = {
  name: "none",
  ready: false,
  notReadyReason: AUTOMATIC_PAYOUTS_UNAVAILABLE,
  async send() {
    throw new Error(AUTOMATIC_PAYOUTS_UNAVAILABLE);
  },
};

/** The payout provider for automatic payouts. A real adapter is selected here once one exists. */
export function payoutProvider(): PayoutProvider {
  return unconfiguredPayoutProvider;
}
