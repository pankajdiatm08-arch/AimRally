/**
 * ═══════════════════════════════════════════════════════════════════════
 *  DAILY RECONCILIATION WITH THE AGGREGATOR
 * ═══════════════════════════════════════════════════════════════════════
 *  `payment_orders` MIRRORS the aggregator's state, and mirrors drift. A
 *  webhook is missed. A call times out after the gateway succeeded. Someone
 *  issues a refund by hand in their dashboard. Without a daily comparison
 *  you find out months later, from a mentor asking where their money is.
 *
 *  ⚠️  THE JOB READS AND REPORTS. IT NEVER MUTATES MONEY STATE.
 *
 *      Not "it mostly doesn't" — there is no code path in this file or in
 *      `run_reconciliation` that writes to payment_orders, payouts, refunds
 *      or invoices. An automated correction in the wrong direction turns a
 *      reporting problem into a financial one, silently and at scale, and
 *      the direction is exactly the thing you are least sure of at the
 *      moment you discover a mismatch.
 *
 *      Every correction is an explicit admin action with a reason, audited.
 */
import { DataError, serviceStore, type Discrepancy, type GatewayLedgerRow } from "@/lib/db";
import { isEnabled } from "@/lib/config/flags";
import { payments, type LiveGateway } from "./index";
import { providerForGateway } from "./selection";

export type ReconciliationOutcome = {
  runId: string;
  runDate: string;
  compared: number;
  matched: number;
  discrepancies: number;
  status: string;
  escalated: number;
  /** Non-empty only when there is something for an admin to look at. */
  open: Discrepancy[];
};

/** Yesterday, in the aggregator's date terms. Today is still settling. */
function defaultRunDate(): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/**
 * Run one day's comparison.
 *
 * The aggregator's side is fetched through the payments provider seam, so
 * the mock aggregator reconciles against the mock ledger offline and the
 * whole path is exercised before a real gateway exists.
 */
export async function runReconciliation(runDate?: string, gateway?: LiveGateway): Promise<ReconciliationOutcome> {
  if (!(await isEnabled("enableReconciliation"))) {
    throw new DataError("FEATURE_DISABLED", "Reconciliation is switched off.");
  }

  const date = runDate ?? defaultRunDate();
  /*
   * 285: PER PROVIDER. Each order records the provider that bound it and
   * `run_reconciliation` compares only orders whose `gateway` is the one
   * named — so a Cashfree run sees Cashfree's orders, a Razorpay run no
   * longer flags every Cashfree order as a phantom. Omitted: the
   * PAYMENTS_GATEWAY default, exactly as before (the mock in dry run).
   */
  const provider = gateway ? providerForGateway(gateway) : payments();
  const data = serviceStore();

  let theirs: GatewayLedgerRow[];
  try {
    theirs = await provider.settlementReport(date);
  } catch (e) {
    // A gateway we cannot reach is a failed run, recorded as such. It is
    // NOT an empty report — treating "no answer" as "no orders" would
    // raise a phantom_order for every live order we hold.
    console.error("[reconciliation] could not fetch the settlement report", e);
    throw new DataError(
      "INTERNAL_ERROR",
      "Could not fetch the aggregator's settlement report; nothing was compared."
    );
  }

  const result = await data.finance.runReconciliation(date, provider.gateway, theirs);

  // 48 hours unresolved is a problem, not a backlog.
  const { escalated } = await data.finance.escalateStale(48);
  const open = result.discrepancies > 0 ? await data.finance.openDiscrepancies() : [];

  return { ...result, runDate: date, escalated, open };
}

/**
 * Plain-language description of a discrepancy, for the admin queue.
 *
 * Written out rather than left as an enum because the person reading it at
 * 9am needs to know what to DO, and `unrecorded_refund` does not say that.
 */
export function explain(d: Discrepancy): { headline: string; action: string } {
  switch (d.kind) {
    case "missed_webhook":
      return {
        headline: "They took the money; we never heard about it.",
        action:
          "Check the order at the aggregator. If it really captured, replay the webhook — " +
          "do not mark it paid by hand, or the seat and invoice will not follow.",
      };
    case "phantom_order":
      return {
        headline: "We think this is settled; they have no record of it.",
        action:
          "Almost always a test order or a wrong gateway. Confirm at the aggregator before " +
          "touching anything — this is the one where a wrong correction costs real money.",
      };
    case "amount_mismatch":
      return {
        headline: "The amounts do not agree.",
        action:
          "Compare our order amount with theirs. A partial capture or a currency conversion " +
          "explains most of these; anything else needs the aggregator on the phone.",
      };
    case "unrecorded_refund":
      return {
        headline: "They refunded more than we have recorded.",
        action:
          "Usually a refund issued by hand in their dashboard. Record it through the refund " +
          "flow so the learner gets a credit note.",
      };
  }
}
