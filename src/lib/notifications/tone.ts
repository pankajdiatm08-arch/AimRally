/**
 * ═══════════════════════════════════════════════════════════════════════
 *  NOTIFICATION TONE — the left-border accent, and the word beside it
 * ═══════════════════════════════════════════════════════════════════════
 *  Every notice used to render identically: same weight, same colour, same
 *  border. In a list of twenty, "your refund is processed" and "this pool
 *  expires in two hours" were indistinguishable until you read both.
 *
 *  ⚠️  THE COLOUR IS NEVER THE ONLY SIGNAL. Each tone also carries a word
 *      (`TONE_LABEL`), rendered as text. A left border is invisible to a
 *      screen-reader user and ambiguous to a colour-blind one; "Action
 *      needed" is available to everyone. This is the same rule the seat
 *      meter follows in CampaignCard.
 *
 *  ⚠️  `Record<NotificationEventType, …>` IS DELIBERATE, not a lookup of
 *      convenience. It is exhaustive, so adding a 36th event type fails
 *      `npm run typecheck` until somebody decides whether it is good news,
 *      a deadline, or a problem. A `Partial` here would silently paint
 *      every future event neutral.
 *
 *  ⚠️  URGENT AND CRITICAL ARE DIFFERENT TOKENS ON PURPOSE. `--urgent`
 *      (amber) means "this expires"; `--destructive` (crimson) means "this
 *      went wrong". Collapsing them is what produces notification fatigue —
 *      if a 24h reminder looks like a failed payout, neither reads as
 *      important.
 */
import type { NotificationEventType, NotificationTone } from "./types";

// Defined in `types.ts` so a rendered message can carry one without a
// circular import. Re-exported here because this is where callers look.
export type { NotificationTone };

export const EVENT_TONE: Record<NotificationEventType, NotificationTone> = {
  // ── Good news: something completed, or money came back ──────────────
  invite_accepted: "positive",
  pool_reached_floor: "positive",
  mentor_accepted_campaign: "positive",
  verification_approved: "positive",
  session_confirmed: "positive",
  mentor_accepted: "positive",
  refund_processed: "positive",
  seat_paid_for_you: "positive",
  join_request_approved: "positive",
  dispute_resolved: "positive",
  topic_first_session: "positive",
  pool_match_found: "positive",
  // 265. You were chosen to teach it.
  pool_offer_chosen: "positive",

  // ── A clock is running. Amber, because doing nothing has a cost ─────
  campaign_expiring: "urgent",
  session_at_risk: "urgent",
  payment_due: "urgent",
  reminder_24h: "urgent",
  reminder_1h: "urgent",
  reminder_soon: "urgent",
  mentor_reminder_24h: "urgent",
  mentor_reminder_1h: "urgent",
  mentor_reminder_soon: "urgent",
  waitlist_offer: "urgent",
  session_reconfirmation_due: "urgent",
  milestone_confirmation: "urgent",
  // 265. The creator has a decision to make before the pool's deadline.
  pool_offer_received: "urgent",

  // ── Something went wrong, or money is at risk ───────────────────────
  verification_rejected: "critical",
  session_cancelled: "critical",
  mentor_no_show: "critical",
  mentor_not_joined: "critical",
  dispute_raised: "critical",
  recovery_case_opened: "critical",
  payout_failed: "critical",
  join_request_declined: "critical",

  // ── Informational. Nothing is owed and nothing has broken ───────────
  /**
   * ⚠️  `mentor_published` MOVED HERE FROM `positive`, WHICH RENDERS THE
   *     WORD **Done**.
   *
   *     "DONE · Anita has published a new class" is the same defect as the
   *     confirmed-seat notice that said Done while asking for ₹1,299:
   *     nothing of the READER's is finished. They asked to hear from
   *     somebody and they are hearing from them. `neutral` renders
   *     "Update", which is what it is.
   *
   *     The three follow announcements share a tone deliberately — from
   *     the follower's side, a new class, a new pool and a new article are
   *     the same kind of event.
   */
  mentor_published: "neutral",
  mentor_published_campaign: "neutral",
  mentor_published_note: "neutral",
  invite_received: "neutral",
  // 291. This is a suggestion, not a promise that the mentor can still take
  // the pool when they open it; the protected pool page rechecks eligibility.
  qualified_pool_available: "neutral",
  // 265. An invitation to offer decides nothing; another partner being
  // chosen is not something that went wrong for the reader.
  pool_partner_invited: "neutral",
  pool_offer_closed: "neutral",
  campaign_control_offer: "neutral",
  session_reviewed: "neutral",
  session_rescheduled: "neutral",
  join_request_received: "neutral",
};

/**
 * An accent is cosmetic, so this fails OPEN to neutral (rule 7 permits
 * exactly that, and only that). `eventType` arrives as a plain `string`
 * from the API boundary — an event written by a newer deploy than the
 * browser has loaded must still render, just without a colour.
 */
export function toneOf(eventType: string): NotificationTone {
  return EVENT_TONE[eventType as NotificationEventType] ?? "neutral";
}

/** Left border only. The row keeps the card surface; this is an accent, not a fill. */
export const TONE_ACCENT: Record<NotificationTone, string> = {
  positive: "border-l-success",
  urgent: "border-l-urgent",
  critical: "border-l-destructive",
  neutral: "border-l-border",
};

/** The same information as the colour, in words. */
export const TONE_LABEL: Record<NotificationTone, string> = {
  // "Done" read as an action on a card that IS a button (UI review); this names the notice.
  positive: "Good news",
  urgent: "Action needed",
  critical: "Attention",
  neutral: "Update",
};

export const TONE_TEXT: Record<NotificationTone, string> = {
  positive: "text-success",
  urgent: "text-urgent",
  critical: "text-destructive",
  neutral: "text-muted-foreground",
};
