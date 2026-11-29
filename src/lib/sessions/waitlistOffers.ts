/**
 * Telling the first in line that a seat is theirs (F31, 271).
 *
 * The offer itself is made in Postgres, by whichever path released the
 * seat: a withdrawal, a paid withdrawal, a lapsed hold, a chargeback, or the
 * sweep passing a lapsed offer down. This file only tells people, and it
 * does not trust any caller to remember: it reads every live offer nobody
 * has been told about (`waitlist_offer_notices`) and sends each through
 * `notify()`. The notification_log unique constraint makes a repeat a
 * dedupe, so the sweep runs it every tick as the backstop, and the
 * user-facing paths run it straight away so nobody waits for the sweep.
 */
import { serviceStore } from "@/lib/db";
import { notify } from "@/lib/notifications/service";

export async function announceWaitlistOffers(sessionId?: string): Promise<number> {
  const offers = await serviceStore().waitlist.pendingNotices(sessionId);
  let sent = 0;
  for (const offer of offers) {
    try {
      const r = await notify({
        userId: offer.userId,
        eventType: "waitlist_offer",
        entityId: offer.entityId,
        payload: { sessionTitle: offer.sessionTitle, expiresAt: offer.expiresAt, sessionId: offer.sessionId },
      });
      if (r.outcome !== "deduped" && r.outcome !== "failed") sent += 1;
    } catch (e) {
      // One unreachable person must not stop the rest being told.
      console.error(`[waitlist] could not announce an offer to ${offer.userId}`, e);
    }
  }
  return sent;
}

/**
 * For callers on another path (a refund, a cancellation) where telling the
 * waitlist must never change the outcome. Never throws.
 */
export async function announceWaitlistOffersQuietly(sessionId: string | null | undefined): Promise<void> {
  if (!sessionId) return;
  try {
    await announceWaitlistOffers(sessionId);
  } catch (e) {
    console.error(`[waitlist] announcing offers for ${sessionId} failed; the sweep will retry`, e);
  }
}
