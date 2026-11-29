/**
 * ═══════════════════════════════════════════════════════════════════════
 *  CHARGEBACKS AND RECOVERY
 * ═══════════════════════════════════════════════════════════════════════
 *  The scenario nobody plans for: a learner disputes with their BANK, not
 *  with us, and the money is clawed back AFTER it was released to the
 *  mentor. Somebody eats that loss.
 *
 *  This file is the answer, decided in code now rather than at 11pm during
 *  the first incident:
 *
 *    · BEFORE release — the order becomes `charged_back`, the seat is
 *      freed, no payout is made. Cheap.
 *    · AFTER release — a recovery case is opened against the mentor, their
 *      payouts are held, the platform's exposure is recorded as a number
 *      on a screen, and the mentor is told with the reason and a request
 *      for evidence.
 *
 *  ⚠️  EVIDENCE IS ASSEMBLED AT INTAKE, inside the RPC, not when an admin
 *      gets round to it. Attendance, session state, materials delivered
 *      and declared-versus-completed milestones are captured while they
 *      still exist. Representment deadlines are short and the evidence
 *      window is shorter.
 */
import { DataError, serviceStore, store } from "@/lib/db";
import { isEnabled } from "@/lib/config/flags";
import { notify } from "@/lib/notifications/service";

/**
 * Intake from a gateway notification.
 *
 * Runs on the service store: a chargeback arrives from the aggregator with
 * no user session behind it. Idempotent on the aggregator's own id, so a
 * retried notification does not open a second case.
 */
export async function recordChargeback(input: {
  gatewayChargebackId: string;
  gatewayOrderId: string;
  amountPaise: number;
  reason: string;
}): Promise<{
  chargebackId: string; created: boolean; afterRelease: boolean;
  recoveryCaseId: string | null; learnerFlagged: boolean;
}> {
  if (!(await isEnabled("enableChargebacks"))) {
    throw new DataError("FEATURE_DISABLED", "Chargeback handling is switched off.");
  }

  const data = serviceStore();
  const result = await data.finance.recordChargeback(input);

  // A retried notification. Nothing new happened; say nothing to anyone.
  if (!result.created) return result;

  if (result.afterRelease) {
    const chargeback = await data.finance.chargeback(result.chargebackId);
    const order = chargeback ? await data.payments.order(chargeback.orderId) : null;
    if (order) {
      const session = order.sessionId ? await data.sessions.summary(order.sessionId) : null;
      await notify({
        userId: order.mentorId,
        eventType: "recovery_case_opened",
        entityId: result.recoveryCaseId ?? result.chargebackId,
        payload: {
          amountPaise: input.amountPaise,
          sessionTitle: session?.title ?? "a session",
          reason: input.reason,
        },
      });
    }
  }

  return result;
}

/** Admin submits the assembled evidence as representment. */
export async function submitEvidence(chargebackId: string) {
  return store().finance.submitEvidence(chargebackId);
}

/**
 * Close a recovery case.
 *
 * Releases the payout hold when the mentor has nothing else outstanding.
 * Holding a mentor's money for a case that closed is the same failure as
 * never holding it at all.
 */
export async function resolveRecovery(input: {
  caseId: string;
  outcome: "recovered" | "written_off" | "waived";
  note: string;
}) {
  return store().finance.resolveRecovery(input.caseId, input.outcome, input.note);
}

/** What the platform is currently exposed to, in paise. */
export async function openExposurePaise(): Promise<number> {
  return store().finance.openExposurePaise();
}
