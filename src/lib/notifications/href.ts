import type { NotificationEventType } from "./types";

/**
 * Where clicking a notification should land. `entity_id` is opaque and its
 * shape varies by event type (a plain session id, a composite
 * `sessionId:something` pair, or a prefixed string like `topic:${slug}`) —
 * see each event type's own `notify()` call site for what it actually
 * carries. Returns null for anything without a sensible destination, so a
 * click still deletes/dismisses the notification without navigating away
 * from wherever the recipient already is.
 */
export function notificationHref(eventType: NotificationEventType, entityId: string): string | null {
  switch (eventType) {
    case "session_reviewed":
    case "session_rescheduled":
    // 271: `<sessionId>:<offeredAtEpoch>`, one key per offer, so a second
    // offer after a lapse is not deduped away.
    case "waitlist_offer":
      return `/sessions/${entityId.split(":")[0]}`;

    // Straight to the page with the confirm button on it. The entityId is
    // `<sessionId>:<stage>` so the same class can nudge twice without the
    // notification_log unique constraint deduping the second one away.
    case "session_reconfirmation_due":
      return `/sessions/${entityId.split(":")[0]}/manage`;

    case "session_cancelled":
    case "session_at_risk":
    case "mentor_no_show":
    case "mentor_accepted":
    case "session_confirmed":
    case "reminder_24h":
    case "reminder_1h":
    case "reminder_soon":
    case "mentor_reminder_24h":
    case "mentor_reminder_1h":
    case "mentor_reminder_soon":
    case "mentor_not_joined":
    case "milestone_confirmation":
    case "seat_paid_for_you":
    case "mentor_published":
    case "join_request_received":
    case "join_request_approved":
    case "join_request_declined":
      return `/sessions/${entityId}`;

    case "pool_reached_floor":
    case "qualified_pool_available":
    case "mentor_accepted_campaign":
    case "campaign_expiring":
    // A follower's announcement lands on the pool itself, where the
    // thing they can do — join, so it reaches its floor — is.
    case "mentor_published_campaign":
      return `/campaigns/${entityId}`;

    // 265. `entityId` is `<campaignId>:<offerId>` or `<campaignId>:<partnerId>`,
    // so one pool can notify the same person about different offers.
    case "pool_partner_invited":
    case "pool_offer_received":
    case "pool_offer_chosen":
    case "pool_offer_closed":
      return `/campaigns/${entityId.split(":")[0]}`;

    // An article. No money, no seat; just the page.
    case "mentor_published_note":
      return `/notes/${entityId}`;

    // `entityId` is the invite's own id, not a campaign id — there is no
    // per-invite page, and pending invites already surface on the learner
    // home feed.
    case "invite_received":
    case "invite_accepted":
      return "/";

    case "verification_approved":
    case "verification_rejected":
      return "/mentor/verify";

    case "payment_due":
    case "dispute_raised":
    case "dispute_resolved":
    case "recovery_case_opened":
      return "/orders";

    case "refund_processed":
      return `/orders/${entityId.split(":")[0]}`;

    case "payout_failed":
      return "/mentor/payouts";

    // `entityId` is `topic:${slug}` — no per-topic page exists yet, only
    // the aggregate list.
    case "topic_first_session":
      return "/topics";

    // `entityId` is a composite `pool-match:${anchorSignalId}:${participantUserId}`
    // — identity stays aggregate-only by design (110), and there is no
    // per-match page to send either side to.
    case "pool_match_found":
      return "/search";

    default:
      return null;
  }
}
