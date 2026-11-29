/**
 * ═══════════════════════════════════════════════════════════════════════
 *  DISPUTES (F23)
 * ═══════════════════════════════════════════════════════════════════════
 *  A contested milestone must not leave money in limbo. Three rules, all
 *  enforced in Postgres by migration 020 — this layer carries their results
 *  and tells people what happened:
 *
 *    · A dispute holds ONLY its own tranche. Tranche 1, released for work
 *      that was delivered, is not clawed back because milestone 2 is
 *      contested.
 *    · The window is bounded. Undisputed work auto-releases; an unbounded
 *      hold is a de-facto refusal to pay, and it is the fastest way to
 *      lose good mentors.
 *    · Separation of duties. An admin who is a party to the session cannot
 *      resolve its dispute.
 *
 *  Behind `enableDisputes`, which FAILS CLOSED (rule 7).
 */
import { DataError, serviceStore, store, type PaymentStageSnapshot } from "@/lib/db";
import { isEnabled } from "@/lib/config/flags";
import { notify } from "@/lib/notifications/service";
import { contactRefusalMessage, scanFaqForOffPlatformContact } from "@/lib/sessions/contentScan";

async function assertDisputesOn(): Promise<void> {
  if (!(await isEnabled("enableDisputes"))) {
    throw new DataError(
      "FEATURE_DISABLED",
      "Disputes are not switched on yet. Contact support and we will handle it by hand."
    );
  }
}

/**
 * One learner's vote.
 *
 * A single complaint is a complaint. Only once a configured majority of
 * the PAID learners has voted does the tranche actually get held — and the
 * mentor is told at that moment, not before, because telling a mentor
 * their money is held when it is not is its own kind of damage.
 */
export async function raiseDispute(input: {
  sessionId: string;
  tranche: number;
  reason: string;
}): Promise<{
  disputeId: string; votes: number; needed: number;
  status: string; trancheHeld: boolean;
}> {
  await assertDisputesOn();

  const data = store();
  const result = await data.disputes.raise(input.sessionId, input.tranche, input.reason);

  if (result.trancheHeld) {
    const session = await data.sessions.summary(input.sessionId);
    if (session) {
      await notify({
        userId: session.mentorId,
        eventType: "dispute_raised",
        // Stable across retries: one notification per dispute, ever.
        entityId: result.disputeId,
        payload: {
          sessionTitle: session.title,
          tranche: input.tranche,
        },
      });
    }
  }

  return result;
}

/**
 * Admin resolution.
 *
 * `SEPARATION_OF_DUTIES` comes from the database, not from a check here —
 * the whole point is that it holds when whoever is closest to the incident
 * is in a hurry.
 *
 * Everyone who was party to the money is told the outcome, including the
 * learners who did not vote: they paid, so it is their money too.
 */
export async function resolveDispute(input: {
  disputeId: string;
  direction: "mentor" | "learners";
  reason: string;
}): Promise<{ status: string; refundedPaise: number }> {
  await assertDisputesOn();

  const data = store();
  const dispute = await data.disputes.byId(input.disputeId);
  if (!dispute) throw new DataError("NOT_FOUND", "No such dispute.");

  const result = await data.disputes.resolve(input.disputeId, input.direction, input.reason);

  // Notifications go out on the service store: the admin resolving this is
  // deliberately not a party to the session, so they cannot read its roster.
  const svc = serviceStore();
  const session = await svc.sessions.summary(dispute.sessionId);
  if (!session) return result;

  const recipients = new Set<string>([session.mentorId]);
  for (const p of await svc.sessions.participants(dispute.sessionId)) {
    recipients.add(p.userId);
  }

  const direction = input.direction === "mentor" ? "the mentor" : "the learners";
  for (const userId of recipients) {
    await notify({
      userId,
      eventType: "dispute_resolved",
      entityId: input.disputeId,
      payload: {
        sessionTitle: session.title,
        tranche: dispute.tranche,
        direction,
        reason: input.reason,
      },
    });
  }

  return result;
}

/** Mentor marks a milestone delivered. This starts the dispute clock. */
export async function markMilestoneComplete(deliverableId: string) {
  return store().disputes.markComplete(deliverableId);
}

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  PAYMENT STAGES, AUTHORED BY THE CLASS'S PARTNER (migration 266)
 * ═══════════════════════════════════════════════════════════════════════
 *  Until 266 nothing in the product could declare a stage: they existed in
 *  seed data only. Each stage releases its share of the partner's payment
 *  after its review window, so its shape is money:
 *
 *    · frozen once the class begins, or once a stage is delivered or
 *      disputed (258's frozen-link rule, extended);
 *    · once a learner has paid, a stage can be ADDED (and linked to a part)
 *      but not renamed, moved or removed — those change what was bought;
 *    · tranches stay 1..n in the order shown, at most 12.
 *
 *  Every rule is the database's (`payment_stage_locks`). This layer adds
 *  the flag (fail closed) and the contact-detail scan that produces a
 *  sentence worth reading; 266 keeps a conservative copy of it in SQL.
 */
export const PAYMENT_STAGE_AUTHORING_FLAG = "enablePaymentStageAuthoring";

async function assertPaymentStageAuthoringOn(): Promise<void> {
  if (!(await isEnabled(PAYMENT_STAGE_AUTHORING_FLAG))) {
    throw new DataError("FEATURE_DISABLED", "Payment stages cannot be changed here yet.");
  }
}

/** A stage name is read before anyone has joined — the FAQ surface's rule. */
function refuseContactDetailsInStage(label: string): void {
  const findings = scanFaqForOffPlatformContact(label);
  if (findings.length === 0) return;
  throw new DataError("CONTACT_DETAILS_NOT_ALLOWED", contactRefusalMessage(findings));
}

/**
 * The URL names the class; the RPC derives it from the stage. A stage of
 * another class is NOT_FOUND here, so a mismatched pair can never act.
 */
async function assertStageInClass(sessionId: string, stageId: string): Promise<void> {
  const stages = await store().disputes.milestones(sessionId);
  if (!stages.some((s) => s.id === stageId)) {
    throw new DataError("NOT_FOUND", "No such payment stage on this class.");
  }
}

/** Null while the flag is off: the screen renders nothing new. */
export async function paymentStageAuthoring(sessionId: string): Promise<PaymentStageSnapshot | null> {
  if (!(await isEnabled(PAYMENT_STAGE_AUTHORING_FLAG))) return null;
  return store().disputes.paymentStageAuthoring(sessionId);
}

export async function addPaymentStage(input: {
  sessionId: string;
  label: string;
  chapterId?: string | null;
}): Promise<PaymentStageSnapshot & { stageId: string | null }> {
  await assertPaymentStageAuthoringOn();
  refuseContactDetailsInStage(input.label);
  return store().disputes.addPaymentStage({
    sessionId: input.sessionId,
    label: input.label,
    chapterId: input.chapterId ?? null,
  });
}

export async function renamePaymentStage(input: {
  sessionId: string; stageId: string; label: string;
}): Promise<PaymentStageSnapshot> {
  await assertPaymentStageAuthoringOn();
  refuseContactDetailsInStage(input.label);
  await assertStageInClass(input.sessionId, input.stageId);
  return store().disputes.renamePaymentStage(input.stageId, input.label);
}

export async function movePaymentStage(input: {
  sessionId: string; stageId: string; position: number;
}): Promise<PaymentStageSnapshot> {
  await assertPaymentStageAuthoringOn();
  await assertStageInClass(input.sessionId, input.stageId);
  return store().disputes.movePaymentStage(input.stageId, input.position);
}

export async function removePaymentStage(input: {
  sessionId: string; stageId: string;
}): Promise<PaymentStageSnapshot> {
  await assertPaymentStageAuthoringOn();
  await assertStageInClass(input.sessionId, input.stageId);
  return store().disputes.removePaymentStage(input.stageId);
}

export async function linkPaymentStagePart(input: {
  sessionId: string; stageId: string; chapterId: string | null;
}): Promise<PaymentStageSnapshot> {
  await assertPaymentStageAuthoringOn();
  await assertStageInClass(input.sessionId, input.stageId);
  return store().disputes.linkPaymentStagePart(input.stageId, input.chapterId);
}

/**
 * Run from the cron sweep (`/api/cron/campaign-sweep`).
 *
 * ⚠️  RELEASES NOTHING, BY DECISION (migration 257). The RPC it calls,
 *     `auto_release_undisputed_tranches` (020), is superseded by
 *     `sweep_due_payouts` (127): automatic release needs the finance scope,
 *     `enableAutomaticPayoutRelease` and `payout_eligibility`. Before 257 the
 *     two drivers disagreed — Postgres released nothing (FORBIDDEN, swallowed)
 *     while the mock released as an admin. Both now return `released: 0` and
 *     `superseded: true`, and neither raises, because the refund and payout
 *     retries run after this in the same cron call.
 */
export async function sweepDisputes(): Promise<{
  released: number; skipped: number; disputesOpen: number;
}> {
  if (!(await isEnabled("enableDisputes"))) {
    return { released: 0, skipped: 0, disputesOpen: 0 };
  }

  const data = serviceStore();
  const swept = await data.disputes.autoReleaseUndisputed();
  const open = await data.disputes.open();

  return { ...swept, disputesOpen: open.length };
}
