/**
 * Shared shapes for the notification service. No Supabase import here —
 * see service.ts for why.
 */

/** Persisted on notification_log.channel. Every notification also shows in
 *  the in-product bell, which reads the log itself rather than a separate
 *  "in_app" row — so `in_app` is only used when there is no other channel. */
export type NotificationChannel = "whatsapp" | "email" | "in_app";

export type NotificationEventType =
  // ── The invite mechanic (S9.2, wired first: the moat depends on it) ──
  | "invite_received"
  | "invite_accepted"
  | "pool_reached_floor"
  /**
   * A privacy-safe, in-product opportunity for a qualified mentor. This is
   * optional feed content, not an invitation or a commitment.
   */
  | "qualified_pool_available"
  | "mentor_accepted_campaign"
  | "campaign_expiring"
  // ── 265: the pool's creator chooses its partner ─────────────────────
  | "pool_partner_invited"
  | "pool_offer_received"
  | "pool_offer_chosen"
  | "pool_offer_closed"
  | "campaign_control_offer"
  // ── Mentor verification ─────────────────────────────────────────────
  | "verification_approved"
  | "verification_rejected"
  // ── Session delivery and scheduling ─────────────────────────────────
  | "session_reviewed"
  | "session_cancelled"
  | "session_at_risk"
  | "mentor_no_show"
  | "waitlist_offer"
  // ── Session lifecycle (Feature 26 examples table) ───────────────────
  | "mentor_accepted"
  | "payment_due"
  | "session_confirmed"
  | "reminder_24h"
  | "reminder_1h"
  | "reminder_soon"
  // ── K3: the mentor gets reminded too ────────────────────────────────
  // Reminders went to learners and not to the person whose absence causes
  // an abandonment flag and refunds for the whole room.
  | "mentor_reminder_24h"
  | "mentor_reminder_1h"
  | "mentor_reminder_soon"
  | "mentor_not_joined"
  // ── 128: reconfirmation, which is NOT `session_at_risk` ─────────────
  // `session_at_risk` already means "short of learners" — a pool problem,
  // not a delivery one. Reusing it would have sent "your class is short of
  // learners" to a mentor whose class is full and who simply has not
  // answered yet.
  | "session_reconfirmation_due"
  | "session_rescheduled"
  | "milestone_confirmation"
  | "refund_processed"
  // ── Disputes, chargebacks, payouts (Sprint 5) ───────────────────────
  | "dispute_raised"
  | "dispute_resolved"
  | "recovery_case_opened"
  | "payout_failed"
  // ── Seats, follows (Sprint 6) ───────────────────────────────────────
  | "seat_paid_for_you"
  | "mentor_published"
  /**
   * ⚠️  FOLLOWING SOMEBODY MEANS HEARING WHAT THEY MAKE — NOT ONLY THEIR
   *     CLASSES.
   *
   *     `mentor_published` announced a new SESSION and nothing else, so a
   *     learner who followed a partner heard nothing when that partner
   *     opened a pool or wrote an article. Those are the two other things
   *     a partner publishes, and from the follower's side they are the
   *     same event: "the person I chose to follow has made something".
   *
   *     Separate event types rather than one with a `kind` payload,
   *     because `EVENT_TONE` and the category map are exhaustive
   *     `Record`s — a new kind inside a payload would slip past both,
   *     whereas a new type cannot be added without deciding its tone and
   *     whether it is optional.
   */
  | "mentor_published_campaign"
  | "mentor_published_note"
  // ── Late join windows (043) ─────────────────────────────────────────
  | "join_request_received"
  | "join_request_approved"
  | "join_request_declined"
  // ── I3: a followed topic stops being empty ──────────────────────────
  | "topic_first_session"
  // ── 110: a standing search request found a genuine match ────────────
  | "pool_match_found";

export type NotificationCategory = "transactional" | "marketing" | "feed";

/**
 * Every lifecycle event that exists today is transactional. "marketing" and
 * "feed" exist as categories in notification_preferences for content that
 * doesn't exist yet (promotional messages, interest-based feed alerts).
 * Only those two categories ever consult an opt-in flag — transactional
 * events always send, per Feature 26 scenario 3 ("I cannot disable
 * payment, refund, reschedule or cancellation notices").
 */
export const EVENT_CATEGORY: Record<NotificationEventType, NotificationCategory> = {
  invite_received: "transactional",
  invite_accepted: "transactional",
  pool_reached_floor: "transactional",
  // 291. The mentor did not opt into a specific pool: this is a suggestion
  // based on their verified qualification, so it remains feed-class and
  // silenceable through the existing optional-notification settings.
  qualified_pool_available: "feed",
  mentor_accepted_campaign: "transactional",
  campaign_expiring: "transactional",
  // 265. Who teaches a pool the members committed money to. Not optional:
  // an offer the creator never hears about is a pool that never runs.
  pool_partner_invited: "transactional",
  pool_offer_received: "transactional",
  pool_offer_chosen: "transactional",
  pool_offer_closed: "transactional",
  campaign_control_offer: "transactional",
  verification_approved: "transactional",
  verification_rejected: "transactional",
  session_reviewed: "transactional",
  session_cancelled: "transactional",
  session_at_risk: "transactional",
  // Transactional: it concerns a class people have paid for, and a mentor
  // must not be able to opt out of being asked whether they are running it.
  session_reconfirmation_due: "transactional",
  mentor_no_show: "transactional",
  waitlist_offer: "transactional",
  mentor_accepted: "transactional",
  payment_due: "transactional",
  session_confirmed: "transactional",
  reminder_24h: "transactional",
  reminder_1h: "transactional",
  reminder_soon: "transactional",
  // ⚠️  TRANSACTIONAL, NOT FEED-CLASS, and deliberately not opt-out-able. A
  //     mentor who muted "reminders" and then missed a session would be
  //     right to say we should have insisted — the cost of their absence is
  //     borne by five other people.
  mentor_reminder_24h: "transactional",
  mentor_reminder_1h: "transactional",
  mentor_reminder_soon: "transactional",
  mentor_not_joined: "transactional",
  session_rescheduled: "transactional",
  milestone_confirmation: "transactional",
  refund_processed: "transactional",
  // Money is being held, clawed back or has failed to arrive. There is no
  // version of these a recipient should be able to switch off.
  dispute_raised: "transactional",
  dispute_resolved: "transactional",
  recovery_case_opened: "transactional",
  payout_failed: "transactional",
  // Somebody paid money for your seat. Not optional.
  seat_paid_for_you: "transactional",
  // The only genuinely OPTIONAL event in the product: you asked to hear
  // when this mentor publishes, and you can stop asking. It is the first
  // real use of the `feed` category the preferences page already offers.
  mentor_published: "feed",
  // Same reasoning, same category: you asked to hear from this person and
  // you can stop asking. `unfollow` works even with the flag off, and the
  // follower list is read at SEND time — so unfollowing ends the
  // subscription immediately, by construction rather than by cleanup.
  mentor_published_campaign: "feed",
  mentor_published_note: "feed",
  // A late-join decision changes who is paying for what and who has a
  // seat. Same reasoning as seat_paid_for_you: not optional.
  join_request_received: "transactional",
  join_request_approved: "transactional",
  join_request_declined: "transactional",
  // The spec's own words: "feed-class, opt-out-able" — you asked to hear
  // about this topic, and can stop. Same reasoning as mentor_published.
  topic_first_session: "feed",
  // Same reasoning again: you asked to hold your spot, and can cancel it.
  // Nothing is charged and no commitment exists yet — the pool itself
  // doesn't form until the anchor deliberately opens a real campaign.
  pool_match_found: "feed",
};

/**
 * What the preferences page renders. Locked entries are shown WITH their
 * reason rather than hidden — a setting you cannot find is indistinguishable
 * from one that was silently ignored.
 */
export type PreferenceCategory = {
  key: NotificationCategory;
  label: string;
  description: string;
  /** Why this one cannot be switched off. Null when it can. */
  lockedReason: string | null;
};

export const OPTIONAL_CATEGORIES: PreferenceCategory[] = [
  {
    key: "marketing",
    label: "Offers and product news",
    description: "Occasional messages about new tracks, discounts and referral rewards.",
    lockedReason: null,
  },
  {
    key: "feed",
    label: "Suggestions from your interests",
    description: "New sessions and demand campaigns matching the tracks you follow.",
    lockedReason: null,
  },
];

export const LOCKED_CATEGORIES: PreferenceCategory[] = [
  {
    key: "transactional",
    label: "Session and payment notices",
    description:
      "Invites, pool updates, mentor acceptance, payment requests, reschedules, refunds and verification decisions.",
    lockedReason:
      "These carry money and commitments you have already made. Switching them off would mean losing a seat or a refund without being told, so they stay on for every account.",
  },
];

export type NotificationTarget = {
  phone: string | null;
  email: string | null;
  /** Active product role used for audience-aware channel feature flags. */
  activeRole: "learner" | "mentor" | "admin" | null;
};

/**
 * Declared here rather than in `tone.ts` so a rendered message can carry a
 * tone without `types.ts` importing from `tone.ts`, which already imports
 * from here. `tone.ts` re-exports it.
 */
export type NotificationTone = "positive" | "urgent" | "critical" | "neutral";

export type NotificationMessage = {
  subject: string;
  body: string;
  /** Provider idempotency key. Safe retries must reuse the same value. */
  idempotencyKey?: string;
  /**
   * ⚠️  SET ONLY WHEN THE EVENT TYPE ALONE GETS IT WRONG.
   *
   *     `EVENT_TONE` maps one tone per event type, which is right for
   *     almost all of them and is exhaustive so a new event cannot be added
   *     without a decision. But `session_confirmed` is two different
   *     messages: "nothing to pay, you are in" and "pay ₹1,299 to confirm
   *     your seat". Both rendered as **Done**, which is how a learner came
   *     to see
   *
   *         DONE · Your class is confirmed
   *         Complete payment of ₹1,299 to confirm your seat.
   *
   *     Only the template can see the payload, so only the template can
   *     tell those two apart. Omit this and the event's default stands.
   */
  tone?: NotificationTone;
};

export type SendResult =
  | { ok: true; providerMessageId?: string }
  | { ok: false; reason: string; providerMessageId?: string };

/** A channel this codebase can actually dispatch through. */
export interface ChannelProvider {
  readonly channel: "whatsapp" | "email";
  send(target: NotificationTarget, message: NotificationMessage): Promise<SendResult>;
}

export type NotifyParams = {
  userId: string;
  eventType: NotificationEventType;
  /** What this notification is about - a campaign, invite, session or
   *  submission id. Part of the idempotency key, so it must be stable
   *  across retries. */
  entityId: string;
  payload?: Record<string, unknown>;
};

/**
 * `skipped_platform_off` (279): an OPTIONAL notice withheld because the
 * admin-wide `enableOptionalNotifications` is off, or could not be read.
 * Kept apart from `skipped_opted_out` so a log never blames the recipient
 * for a switch they did not touch. Transactional notices never produce it.
 */
export type NotifyOutcome = "sent" | "failed" | "deduped" | "skipped_opted_out" | "skipped_platform_off" | "dry_run";

export type NotifyResult = {
  outcome: NotifyOutcome;
  channel?: NotificationChannel;
};
