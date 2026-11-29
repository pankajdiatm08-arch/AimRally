import { ok, fail, failFromError } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { notificationHref } from "@/lib/notifications/href";
import { renderTemplate } from "@/lib/notifications/templates";
import { paidSessionIdsFor, payloadWithSeatState } from "@/lib/notifications/seatState";
import type { NotificationEventType } from "@/lib/notifications/types";

/**
 * The in-product notification centre.
 *
 * It reads notification_log rather than a second in-app table: one row per
 * lifecycle event stays one row, so the bell can never disagree with what
 * was actually sent. Copy is re-rendered from the stored payload, which
 * means a template fix improves history too instead of only new messages.
 */
export async function GET(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const url = new URL(req.url);
  /**
   * ⚠️  `Math.max` DOES NOT CLAMP `NaN`. IT RETURNS IT.
   *
   *     This was `Math.min(50, Math.max(1, Number(param)))`, which reads like
   *     a clamp and is not one:
   *
   *       Number("abc")            -> NaN
   *       Math.max(1, NaN)         -> NaN     (not 1)
   *       Math.min(50, NaN)        -> NaN     (not 50)
   *
   *     So `?limit=abc` sent `NaN` into the range operation and answered
   *     **500** — an unauthenticated-shaped input producing a server error on
   *     a signed-in route, from a line that looks defensive.
   *
   *     Every non-finite and non-integer input now falls back to the default
   *     rather than propagating. Rule 8 says validate at the boundary; this
   *     is the boundary.
   */
  const intParam = (name: string, fallback: number, min: number, max: number): number => {
    const raw = url.searchParams.get(name);
    if (raw === null || raw.trim() === "") return fallback;
    const n = Number(raw);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.trunc(n)));
  };

  const limit = intParam("limit", 20, 1, 50);
  const offset = intParam("offset", 0, 0, Number.MAX_SAFE_INTEGER);
  const records = await store().notifications.list(identity.userId, limit, offset);

  // Same resolution as the server-rendered first page, or page 2 would
  // contradict page 1 about whether money is still owed.
  const paidSessionIds = await paidSessionIdsFor(identity.userId, records);

  const items = records.map((n) => {
    const eventType = n.eventType as NotificationEventType;
    const message = renderTemplate(eventType, payloadWithSeatState(n, paidSessionIds));
    return {
      id: n.id,
      eventType: n.eventType,
      entityId: n.entityId,
      subject: message.subject,
      body: message.body,
      // Carried so page 2 of the list cannot tone a notice differently
      // from page 1, which renders it server-side.
      tone: message.tone ?? null,
      channel: n.channel,
      status: n.status,
      read: n.readAt !== null,
      createdAt: n.createdAt,
      href: notificationHref(eventType, n.entityId),
    };
  });

  return ok({ items, unread: items.filter((i) => !i.read).length });
}

/** Mark everything currently unread as read. Idempotent. */
export async function POST() {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  try {
    await store().notifications.markAllRead(identity.userId, new Date().toISOString());
    return ok({ unread: 0 });
  } catch (e) {
    return failFromError(e);
  }
}
