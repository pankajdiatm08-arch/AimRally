import { ok, fail, failFromError } from "@/lib/api/response";
import { sweepCampaigns } from "@/lib/campaigns/service";
import { sweepDisputes } from "@/lib/disputes/service";
import { serviceStore } from "@/lib/db";
import { retryFailedPayouts, retryPendingRefunds, runAutomaticPayouts } from "@/lib/payments/service";
import { cleanupRecordings } from "@/lib/recordings/cleanup";
import { sweepReconfirmations } from "@/lib/sessions/reconfirmation";
import { sweepSessions } from "@/lib/sessions/scheduling";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * The single scheduled entry point.
 *
 * Covers every sweep — campaign expiry, everything session-shaped (24h/1h
 * reminders, mentor at-risk alerts, no-show detection, waitlist offer
 * expiry), the bounded end of the dispute window, and the payout retry
 * batch. One cron job rather than five, because five schedules is four
 * more chances for one to be quietly switched off.
 *
 * Safe to run as often as you like: every notification is deduped by the
 * unique constraint on notification_log, and every state change is guarded
 * by the transition trigger.
 *
 * Authorisation is a shared secret and it FAILS CLOSED — an unset
 * CRON_SECRET means nobody can run it, which is the safe direction for an
 * endpoint that messages every learner on the platform.
 */
async function runSweep(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return fail("FORBIDDEN", "CRON_SECRET is not configured.", 403);
  }
  if (req.headers.get("authorization") !== `Bearer ${secret}`) {
    return fail("FORBIDDEN", "Invalid cron credentials.", 403);
  }

  try {
    // Campaigns first: one may expire and take its session with it, and
    // reminding people about a session that is about to be closed is worse
    // than a moment's delay.
    const campaigns = await sweepCampaigns();
    const sessions = await sweepSessions();
    // Before the no-show sweep inside sweepSessions has anything to find:
    // this is the rung that gives a day's warning, and it is the only part
    // of the pipeline that can prevent an abandonment rather than record
    // one. Never fatal — a nudge failing must not stop the money sweeps.
    const reconfirmations = await sweepReconfirmations().catch((error) => {
      console.error("[cron] reconfirmation sweep failed", error);
      return { rungsOpened: 0, markedAtRisk: 0, mentorsNudged: 0, skipped: false };
    });
    const assessments = await serviceStore().assessments.sweep().catch((error) => {
      console.error("[cron] assessment schedule sweep failed", error);
      return { runsCreated: 0 };
    });
    const partnerInvitesExpired = await serviceStore().v16.expirePartnerInvites().catch((error) => {
      console.error("[cron] partner learning invite expiry failed", error);
      return 0;
    });
    const recommendationDigests = await (async () => {
      const enabled = (await serviceStore().config.listFlags()).some((flag) => flag.key === "enableRecommendationDigests" && flag.enabled);
      if (!enabled) return { usersProcessed: 0, skipped: true };
      const usersProcessed = await serviceStore().v13.sweepRecommendationDigests();
      return { usersProcessed, skipped: false };
    })().catch((error) => { console.error("[cron] recommendation digest sweep failed", error); return { usersProcessed: 0, skipped: false, failed: true }; });

    /**
     * 188. Hand back the seats nobody paid for.
     *
     * ⚠️  BEFORE THE SESSION AND MONEY SWEEPS, because a class whose seats
     *     are held by abandoned checkouts looks full — and "full" is an
     *     input to the no-show, waitlist-offer and viability logic below.
     *     Running it afterwards would have those decide against a capacity
     *     that is about to change.
     *
     *     Never fatal. A seat that stays held for one more cycle is a
     *     nuisance; a sweep that stops before the refund and payout batches
     *     is money somebody is waiting on.
     */
    const seatsReleased = await serviceStore().sessions.releaseExpiredReservations().catch((error) => {
      console.error("[cron] expired seat-hold release failed", error);
      return 0;
    });

    // Then money. Disputes before payouts: the dispute sweep is what
    // releases a tranche whose window closed, and the payout batch should
    // see that release in the same run rather than the next one.
    const disputes = await sweepDisputes();
    /**
     * 159. Expire lapsed store credit.
     *
     * ⚠️  WITHOUT THIS THE EXPIRY DATE IS DECORATION. `credit_balance`
     *     already ignores a lapsed entry, so a learner's spendable total is
     *     correct either way — but the LEDGER would still show the original
     *     credit with nothing explaining where it went. The sweep posts the
     *     negative `expiry` entry that makes the history add up, which is the
     *     whole reason expiry is an entry rather than a deletion.
     *
     *     Catches rather than throws: a credit-expiry hiccup must not stop
     *     the refund and payout retries below, which are money somebody is
     *     waiting on.
     */
    const creditExpired = await serviceStore().payments.expireLapsedCredit().catch((error) => {
      console.error("[cron] credit expiry sweep failed", error);
      return 0;
    });

    /**
     * 189. Queue the refunds for orders that captured money and seated
     * nobody.
     *
     * ⚠️  BEFORE `retryPendingRefunds`, so an order unseated by a late
     *     capture is queued AND submitted in the same run rather than
     *     waiting a full cycle for money we already know we owe.
     *
     *     Idempotent by `intent_key`, so running the sweep as often as you
     *     like cannot queue a second refund for the same money.
     */
    const unseatedRefunds = await serviceStore().payments.queueUnseatedRefunds().catch((error) => {
      console.error("[cron] unseated-order refund queueing failed", error);
      return 0;
    });

    // Refund submissions before payouts: an owed refund must reserve and
    // return learner money before any remaining mentor balance is released.
    const refunds = await retryPendingRefunds();
    const payouts = await retryFailedPayouts();
    // 283. Automatic payouts that are due. Claims nothing while the payout
    // provider is a placeholder, and is never fatal to the rest of the run.
    const automaticPayouts = await runAutomaticPayouts().catch((error) => {
      console.error("[cron] automatic payouts failed", error);
      return { due: 0, held: 0, sent: 0, failed: 0, notSentReason: "the automatic payout run failed" };
    });

    // Housekeeping. A day's retention is far longer than the longest
    // window (an hour), so this cannot delete a row a live check counts.
    // Never fatal: the sweep's real work must not fail on a tidy-up.
    const [rateLimitsPruned, analyticsEventsPruned, notificationsPurged, campaignCreatorViewsPurged, recordingCleanup, integrations] = await Promise.all([
      serviceStore().config.pruneRateLimits().catch(() => 0),
      serviceStore().analytics.prune().catch((error) => {
        console.error("[cron] analytics retention cleanup failed", error);
        return 0;
      }),
      serviceStore().notifications.purgeExpired().catch((error) => {
        console.error("[cron] notification retention cleanup failed", error);
        return 0;
      }),
      // 292's short-lived reach ledger is deleted even when its display flag
      // has since been turned off. A privacy retention promise must not wait
      // for the next campaign view to happen.
      serviceStore().campaigns.purgeCreatorViewEvents().catch((error) => {
        console.error("[cron] campaign reach retention cleanup failed", error);
        return 0;
      }),
      cleanupRecordings(),
      (async () => {
        // Keep Node-specific DNS/HTTPS transport out of the common budget
        // deployment path unless institution connectors are actually used.
        const enabled = (await serviceStore().config.listFlags())
          .some((flag) => flag.key === "enableLmsConnectors" && flag.enabled);
        if (!enabled) return { claimed: 0, delivered: 0, failed: 0, skipped: true };
        const { dispatchInstitutionIntegrations } = await import("@/lib/integrations/dispatch");
        return dispatchInstitutionIntegrations();
      })().catch((error) => {
        console.error("[cron] institution connector dispatch failed", error);
        return { claimed: 0, delivered: 0, failed: 1 };
      }),
    ]);

    // `seatsReleased` is reported, not just done: a sweep that answers 200
    // having released nothing is indistinguishable from one that worked,
    // and the count is the only thing that tells an operator — or a probe —
    // which of the two happened.
    return ok({ campaigns, sessions, reconfirmations, assessments, partnerInvitesExpired, recommendationDigests, seatsReleased, unseatedRefunds, creditExpired, disputes, refunds, payouts, automaticPayouts, rateLimitsPruned, analyticsEventsPruned, notificationsPurged, campaignCreatorViewsPurged, recordingUploads: recordingCleanup.uploads, expiredRecordings: recordingCleanup.expired, integrations });
  } catch (e) {
    return failFromError(e);
  }
}


/** Vercel Cron invokes GET and automatically forwards CRON_SECRET as a Bearer token. */
export async function GET(req: Request) { return runSweep(req); }

/** Kept for manual/operator invocation and non-Vercel schedulers. */
export async function POST(req: Request) { return runSweep(req); }
