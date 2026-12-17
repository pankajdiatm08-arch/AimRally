/**
 * Lifecycle event copy. Money fields arrive as integer paise (rule #1) and
 * are converted to a rupee string ONLY for display here - never fed back
 * into a calculation.
 *
 * The product name comes from src/config/brand.ts, never a literal: the
 * name is not settled, and messages are the surface most expensive to
 * rename after the fact.
 */
import { brand } from "@/config/brand";
import { terms } from "@/config/terminology";
import { absoluteUrl } from "@/lib/seo/site";
import type { NotificationEventType, NotificationMessage } from "./types";

function rupees(paise: unknown): string {
  const value = typeof paise === "number" ? paise : 0;
  return `Rs ${(value / 100).toFixed(2)}`;
}

function str(value: unknown, fallback: string): string {
  return typeof value === "string" && value.length > 0 ? value : fallback;
}

/** A real title in quotes; a fallback WITHOUT them, or it reads as a class literally named "your class". */
function quotedOr(value: unknown, fallback: string): string {
  return typeof value === "string" && value.length > 0 ? `"${value}"` : fallback;
}

/**
 * The sweep stores the class gateway as a path. WhatsApp, SMS and email
 * cannot open a bare path, so it becomes a full link to this app here.
 */
function joinLink(value: unknown): string {
  if (typeof value !== "string" || value.length === 0) return "see the class page";
  return value.startsWith("/") && !value.startsWith("//") ? absoluteUrl(value) : value;
}

function minutesWord(value: unknown): string {
  const n = Math.max(1, Math.round(num(value, 15)));
  return `${n} minute${n === 1 ? "" : "s"}`;
}

function num(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/** A stage number that may arrive as a number or a string; "?" only when it is neither. */
function stageNumber(value: unknown): string {
  return typeof value === "number" && Number.isFinite(value) ? String(value) : str(value, "?");
}

function learners(count: unknown): string {
  const n = num(count, 0);
  return `${n} learner${n === 1 ? "" : "s"}`;
}

/**
 * A message is not a UI surface, so it cannot use <SessionTime> — but the
 * timezone rule still applies: name the zone rather than emit a bare
 * timestamp the reader has to guess at. Campaign deadlines are stated in
 * the platform's canonical zone.
 */
const CANONICAL_ZONE = "Asia/Kolkata";

function whenIn(value: unknown, canonical = CANONICAL_ZONE): string {
  if (typeof value !== "string" || value.length === 0) return "its deadline";
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return "its deadline";
  const formatted = new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium", timeStyle: "short", timeZone: canonical,
  }).format(at);
  return `${formatted} IST`;
}

/**
 * The same instant as `whenIn`, or null where `whenIn` would say "its
 * deadline". That fallback is right for a campaign's closing time and wrong
 * for a class: "confirmed for its deadline" is not a sentence. A caller that
 * gets null leaves the clause out. `whenIn` itself stays untouched for the
 * templates that want the fallback.
 */
function instantIn(value: unknown): string | null {
  if (typeof value !== "string" || value.length === 0) return null;
  if (Number.isNaN(new Date(value).getTime())) return null;
  return whenIn(value);
}

type TemplateFn = (payload: Record<string, unknown>) => NotificationMessage;

const TEMPLATES: Record<NotificationEventType, TemplateFn> = {
  // ── The invite mechanic ─────────────────────────────────────────────
  invite_received: (p) => ({
    subject: `${str(p.inviterName, "A peer")} invited you to a group class`,
    body:
      `${str(p.inviterName, "Someone")} is gathering a group for "${str(p.campaignTitle, "a topic")}" ` +
      `on ${brand.name}. ${rupees(p.perLearnerPaise)} per learner, the same for everyone. ` +
      `Nothing is charged until a ${terms.partnerLower} takes it on. Open: ${str(p.inviteUrl, "your invites")}`,
  }),
  invite_accepted: (p) => ({
    subject: "Someone joined your learning pool",
    body:
      `A peer accepted your invite to "${str(p.campaignTitle, "your learning pool")}". ` +
      `Joined so far: ${learners(p.learnerCount)}.`,
  }),
  pool_reached_floor: (p) => ({
    subject: "Your learning pool is ready",
    body:
      `"${str(p.campaignTitle, "Your class")}" has enough people to run (${learners(p.learnerCount)}). ` +
      `It is now open to verified ${terms.partnersLower}.`,
  }),
  qualified_pool_available: (p) => ({
    subject: "A learning pool matching your expertise is ready",
    body:
      `"${str(p.campaignTitle, "A learning pool")}" now has ${learners(p.learnerCount)} and is looking for a ` +
      `verified ${terms.partnerLower}. Open it to see whether you can offer or take it on. ` +
      `No learner contact details are shared here.`,
  }),
  /**
   * ⚠️  265: NOTHING IS OWED AT THIS STEP, AND THE COPY USED TO SAY PAY.
   *
   *     "Complete payment to confirm your seat" went out when a partner
   *     ACCEPTED — before any class exists, so there was nothing anyone could
   *     pay for, and a learner who tried found no checkout. Payment opens
   *     when the partner schedules the class; `session_confirmed` says so,
   *     with the date the seat is kept until.
   */
  mentor_accepted_campaign: (p) => ({
    subject: `A ${terms.partnerLower} will teach your learning pool`,
    body:
      `${str(p.mentorName, `A verified ${terms.partnerLower}`)} will teach "${str(p.campaignTitle, "your learning pool")}". ` +
      `Your price is locked at ${rupees(p.perLearnerPaise)}, the same for everyone, including later joiners. ` +
      `Nothing to pay yet. When the class is scheduled, you will get the date and time to pay.`,
  }),
  /**
   * 265: a pool waiting for a partner can expire too, and "invite more peers"
   * is the wrong advice for it — it already has enough people.
   */
  campaign_expiring: (p) => p.status === "open_to_mentors"
    ? {
        subject: "Your learning pool is about to close",
        body:
          `"${str(p.campaignTitle, "Your learning pool")}" closes on ${whenIn(p.expiresAt)} and no ` +
          `${terms.partnerLower} has taken it on yet (${learners(p.learnerCount)}). If none does, ` +
          `it closes and nothing is charged.`,
      }
    : {
        subject: "Your learning pool is about to expire",
        body:
          `"${str(p.campaignTitle, "Your learning pool")}" closes on ${whenIn(p.expiresAt)} and still ` +
          `needs more people (${learners(p.learnerCount)} so far). Invite a few more peers, or it closes with nothing charged.`,
      },

  // ── 265: the pool's creator chooses its partner ─────────────────────
  pool_partner_invited: (p) => ({
    subject: `You are invited to teach a learning pool`,
    body:
      `${str(p.inviterName, "The person who started it")} asked you to offer to teach ` +
      `${quotedOr(p.campaignTitle, "their learning pool")} on ${brand.name}. Write the plan you would ` +
      `teach on the pool's page. They choose who teaches it, and the price is already set.`,
  }),
  pool_offer_received: (p) => ({
    subject: `A ${terms.partnerLower} offered to teach your learning pool`,
    body:
      `${str(p.partnerName, `A verified ${terms.partnerLower}`)} offered to teach ` +
      `${quotedOr(p.campaignTitle, "your learning pool")}. Read their plan on the pool's page and ` +
      `choose who teaches it before its deadline.`,
  }),
  pool_offer_chosen: (p) => ({
    subject: "You were chosen to teach a learning pool",
    body:
      `The group chose you to teach ${quotedOr(p.campaignTitle, "their learning pool")}. ` +
      `Schedule the class from the pool's page — that is when the members are asked to pay.`,
  }),
  // 267: the same offer can close because the pool reached its deadline;
  // telling that partner "they chose someone else" would be untrue.
  pool_offer_closed: (p) => p.reason === "expired"
    ? {
        subject: "A learning pool you offered to teach has closed",
        body:
          `${quotedOr(p.campaignTitle, "A learning pool")} reached its deadline without choosing a ` +
          `${terms.partnerLower}, so your offer has closed with it. Nobody was charged, and nothing else is needed from you.`,
      }
    : {
        subject: `A learning pool chose another ${terms.partnerLower}`,
        body:
          `The group behind ${quotedOr(p.campaignTitle, "a learning pool")} chose another ` +
          `${terms.partnerLower} to teach it. Thank you for offering — nothing else is needed from you.`,
      },
  campaign_control_offer: (p) => ({
    subject: `Action needed: accept control of ${quotedOr(p.campaignTitle, "a learning pool")}`,
    body:
      `${str(p.fromName, "The previous owner or mentor")} nominated you to take over ` +
      `${quotedOr(p.campaignTitle, "a learning pool")}. Accept to receive the campaign ` +
      `editing and delivery controls, or decline to pass the offer on.`,
  }),

  // ── Mentor verification ─────────────────────────────────────────────
  verification_approved: (p) => ({
    subject: `You are a verified ${terms.partnerLower}`,
    body:
      `Your verification was approved. Your public title is "${str(p.verifiedTitle, "your approved title")}" ` +
      `and cannot be edited. You can publish classes and take on learning pools. ` +
      `Your learner account is unchanged.`,
  }),
  verification_rejected: (p) => ({
    subject: "Your verification needs another look",
    body:
      `Your mentor verification was not approved. Reviewer note: ` +
      `${str(p.reviewerNote, "no note was given")}. You can submit again with corrected documents. ` +
      `Your learner account is unaffected.`,
  }),

  // ── Session lifecycle ───────────────────────────────────────────────
  mentor_accepted: (p) => ({
    subject: "A mentor accepted your learning pool",
    body: `${str(p.mentorName, "A verified mentor")} accepted "${str(p.sessionTitle, "your class")}". Complete payment to confirm your seat.`,
  }),
  payment_due: (p) => ({
    subject: "Payment required to confirm your seat",
    body: `Pay ${rupees(p.amountPaise)} to confirm your seat in "${str(p.sessionTitle, "your class")}".`,
  }),
  /**
   * ⚠️  TWO MESSAGES, NOT ONE — AND THEY MUST NOT SHARE A TONE.
   *
   *     This event is toned `positive` by event type, which renders the
   *     word **Done**. But for a paid class the body asks for money, so a
   *     learner was shown:
   *
   *         DONE · Your class is confirmed
   *         Complete payment of ₹1,299 to confirm your seat.
   *
   *     Three different states in one notice: the class is viable, the
   *     seat is not yet held, and nothing is finished. Reported from the
   *     screenshot set, and it is the worst kind of wrong — the reader who
   *     believes the badge stops reading and loses the seat.
   *
   *     What is confirmed is that the class WILL RUN. The seat is a
   *     separate fact, and it is confirmed by paying.
   *
   * ⚠️  A MISSING FIELD IS LEFT OUT, NEVER FILLED WITH A STAND-IN.
   *
   *     The capture webhook sent only a placeholder title, and this rendered
   *     `"your session" is confirmed for its deadline with your mentor.` A
   *     quoted placeholder reads as a real class name, and "its deadline" is
   *     not a time. With no title the sentence is "Your class is confirmed";
   *     with no date or partner, that clause is dropped.
   *
   * ⚠️  `captured` IS THE THIRD STATE: THE MONEY ARRIVED, BUT THE SEAT WAS NOT
   *     READ BACK AS HELD.
   *
   *     A capture can seat nobody (188: the hold lapsed and the class could
   *     not take one more), and a failed read looks the same as no seat. So
   *     this says neither "pay" (they have paid) nor "your seat is held" (not
   *     known). It says the payment arrived, not to pay again, and where the
   *     seat is shown. `paid` still wins when the bell later reads a confirmed
   *     seat (seatState.ts), so the notice corrects itself.
   */
  session_confirmed: (p) => {
    const title = str(p.sessionTitle, "");
    const when = instantIn(p.scheduledAt);
    const partner = str(p.mentorName, "");
    const lead =
      `${title ? `"${title}"` : "Your class"} is confirmed` +
      `${when ? ` for ${when}` : ""}${partner ? ` with ${partner}` : ""}.`;

    // A free session must not carry a payment prompt (F29 scenario 3).
    if (p.free === true) {
      return {
        tone: "positive",
        subject: "Your seat is confirmed",
        body: `${lead} Nothing to pay — your seat is already held.`,
      };
    }
    if (p.paid === true) {
      return {
        tone: "positive",
        subject: "Your seat is confirmed",
        body: `${lead} Your seat is paid for and held.`,
      };
    }
    if (p.captured === true) {
      return {
        tone: "neutral",
        subject: "Payment received",
        body:
          `We have received the payment for your seat${title ? ` in "${title}"` : ""}.` +
          `${when ? ` The class is on ${when}.` : ""}` +
          " Please do not pay again — the class page shows whether your seat is held.",
      };
    }
    /*
     * 265: a pool member's seat is KEPT FOR THEM until a stated time
     * (`reservation_settings.pool_member_window_hours`), not the 15-minute
     * checkout hold — so the notice says until when. Left out when the
     * caller has no deadline to give, never filled with a stand-in.
     */
    const heldUntil = instantIn(p.seatHeldUntil);
    return {
      tone: "urgent",
      subject: "Your class will run",
      body: `${lead} Complete payment of ${rupees(p.pricePaise)} to confirm your seat.` +
        (heldUntil ? ` Your seat is kept for you until ${heldUntil}; after that it may go to someone else.` : ""),
    };
  },
  session_cancelled: (p) => ({
    subject: "Your class was cancelled",
    body:
      `"${str(p.sessionTitle, "Your class")}" has been cancelled. ` +
      `Reason: ${str(p.reason, "not given")}. ` +
      (p.free === true
        ? "Nothing was charged, so there is nothing to refund."
        : "Any payment you made will be returned to its original method.") +
      (p.byAdmin === true ? " Our team cancelled it." : ""),
  }),
  session_at_risk: (p) => ({
    subject: "Your class is short of learners",
    body:
      `"${str(p.sessionTitle, "Your class")}" starts ${whenIn(p.scheduledAt)} and is ` +
      `${num(p.shortBy, 0)} short of its minimum (${learners(p.learnerCount)} joined). ` +
      `It will not run as it stands: share it, lower the minimum or move the date.`,
  }),
  /**
   * Goes to the MENTOR, never the learners.
   *
   * States what is waiting on them and offers the responsible alternative
   * in the same breath. A message that only threatens ("confirm or we will
   * flag you") makes a mentor who genuinely cannot make it go quiet, which
   * is the exact outcome the ladder exists to prevent — cancelling with
   * notice must always look like the better option.
   */
  session_reconfirmation_due: (p) => ({
    subject: "Confirm you are running your class",
    body:
      `"${str(p.sessionTitle, "Your class")}" starts ${whenIn(p.scheduledAt)} with ` +
      `${learners(p.seats)} who have paid. Confirm you are running it. ` +
      `If you cannot make it, cancel now: they are refunded in full and can still replan.`,
  }),
  mentor_no_show: (p) => ({
    subject: "Your mentor did not attend",
    body:
      `The mentor for "${str(p.sessionTitle, "your class")}" did not join. ` +
      `We have recorded this against them and our team is following up. ` +
      `Nothing was charged for this class.`,
  }),
  waitlist_offer: (p) => ({
    subject: "A seat has opened up",
    body:
      `A seat in "${str(p.sessionTitle, "a class")}" is yours if you want it. ` +
      `It is held for you until ${whenIn(p.expiresAt)} — after that it passes to ` +
      `the next person on the list.`,
  }),
  session_reviewed: (p) => ({
    subject: "You have a new review",
    body:
      `A learner left ${num(p.stars, 0)}/5 for "${str(p.sessionTitle, "your class")}". ` +
      `It counts toward your public rating.`,
  }),
  reminder_24h: (p) => ({
    subject: "Your class is tomorrow",
    body: `"${str(p.sessionTitle, "Your class")}" starts in 24 hours.`,
  }),
  reminder_1h: (p) => ({
    subject: "Your class starts in 1 hour",
    body: `"${str(p.sessionTitle, "Your class")}" starts in 1 hour. Join: ${joinLink(p.meetingLink)}`,
  }),
  reminder_soon: (p) => ({
    subject: `Your class starts in ${minutesWord(p.minutesLeft)}`,
    body: `"${str(p.sessionTitle, "Your class")}" starts in ${minutesWord(p.minutesLeft)}. Join: ${joinLink(p.meetingLink)}`,
  }),

  // ── K3: the mentor's own reminders ──────────────────────────────────
  mentor_reminder_24h: (p) => ({
    subject: "You are teaching tomorrow",
    body:
      `You run "${str(p.sessionTitle, "a class")}" ${whenIn(p.scheduledAt)}, with ` +
      `${learners(p.learnerCount)} expecting you. If you cannot make it, move or ` +
      `withdraw from it now — withdrawing before you deliver anything carries no penalty, ` +
      `and not turning up does.`,
  }),
  mentor_reminder_1h: (p) => ({
    subject: "You are teaching in 1 hour",
    body:
      `"${str(p.sessionTitle, "Your class")}" starts in 1 hour with ` +
      // The headcount, not just the time. How many people are about to be
      // waiting is the fact that gets somebody to their desk.
      `${learners(p.learnerCount)} joined. Open the room: ` +
      joinLink(p.meetingLink),
  }),
  mentor_reminder_soon: (p) => ({
    subject: `You are teaching in ${minutesWord(p.minutesLeft)}`,
    body:
      `"${str(p.sessionTitle, "Your class")}" starts in ${minutesWord(p.minutesLeft)} with ` +
      `${learners(p.learnerCount)} joined. Open the room: ${joinLink(p.meetingLink)}`,
  }),
  mentor_not_joined: (p) => ({
    subject: "Your class has started and you are not in it",
    body:
      `${learners(p.learnerCount)} ${num(p.learnerCount, 0) === 1 ? "is" : "are"} waiting in ` +
      `"${str(p.sessionTitle, "your class")}", which began ${num(p.minutesLate, 0)} minutes ago. ` +
      `You have about ${num(p.graceMinutesLeft, 0)} minutes before it is recorded as a no-show — ` +
      `which means full refunds and a flag on your profile. Join now: ` +
      joinLink(p.meetingLink),
  }),
  session_rescheduled: (p) => ({
    subject: "Your class was rescheduled",
    body: `"${str(p.sessionTitle, "Your class")}" moved from ${str(p.oldTime, "its original time")} to ${str(p.newTime, "a new time")}.`,
  }),
  // "Payment stage", not "milestone" (9 Oct capture review: one name per
  // concept, and "milestone" had been two). The class-complete sender names
  // no stage, so it asks about the class rather than quoting a placeholder
  // as if it were a title.
  milestone_confirmation: (p) =>
    typeof p.milestoneLabel === "string" && p.milestoneLabel.length > 0
      ? {
          subject: "Confirm a payment stage was delivered",
          body: `Please confirm the payment stage "${p.milestoneLabel}" was delivered in ${quotedOr(p.sessionTitle, "your class")}.`,
        }
      : {
          subject: "Confirm your class was delivered",
          body: `Please confirm ${quotedOr(p.sessionTitle, "your class")} was delivered as promised.`,
        },
  // No title → no quotes: a quoted fallback reads as a class literally named
  // "your class" (the webhook sends no title for refunds).
  refund_processed: (p) => ({
    subject: "Your refund has been processed",
    body: `${rupees(p.amountPaise)} has been refunded for ${quotedOr(p.sessionTitle, "your class")}.`,
  }),

  // ── Disputes, chargebacks, payouts ──────────────────────────────────
  // These say exactly what is held and what is not. A mentor reading
  // "a dispute has been raised" with no amount assumes the worst, which is
  // usually more than the truth.
  // `tranche` is the payload's name for the stage number; the reader is told
  // "payment stage", as on the instalments page. It arrives as a NUMBER
  // (disputes/service.ts), which `str` alone turned into "?".
  dispute_raised: (p) => ({
    subject: "A payment stage on your class is disputed",
    body:
      `Learners have disputed payment stage ${stageNumber(p.tranche)} of ` +
      `"${str(p.sessionTitle, "your class")}". That stage's share is held while it is reviewed. ` +
      `Earlier stages are not affected.`,
  }),
  dispute_resolved: (p) => ({
    subject: "The dispute on your class has been resolved",
    body:
      `The dispute on payment stage ${stageNumber(p.tranche)} of "${str(p.sessionTitle, "your class")}" was resolved ` +
      `in favour of ${str(p.direction, "the reviewer's decision")}. Reason: ${str(p.reason, "see the class page")}.`,
  }),
  recovery_case_opened: (p) => ({
    subject: "A payment for a past class has been reversed",
    body:
      `A learner's bank has reversed ${rupees(p.amountPaise)} for "${str(p.sessionTitle, "a class")}" ` +
      `that was already paid out to you. Your payouts are held while this is resolved. ` +
      `Send anything that shows the class was delivered — we have already attached ` +
      `attendance and the materials you shared.`,
  }),
  seat_paid_for_you: (p) => ({
    subject: "Your seat has been paid for",
    body:
      `${str(p.payerName, "Someone")} has paid ${rupees(p.pricePaise)} for your seat on ` +
      `${quotedOr(p.sessionTitle, "a class")}. Nothing more to do — you are in.`,
  }),
  mentor_published: (p) => ({
    subject: `${str(p.mentorName, "A mentor you follow")} has a new class`,
    body:
      `${str(p.mentorName, "A mentor you follow")} has published ` +
      `"${str(p.sessionTitle, "a new class")}". ` +
      `You are getting this because you follow them — you can stop any time in settings.`,
  }),
  /**
   * ⚠️  A CAMPAIGN IS NOT A CLASS, AND THE COPY MUST NOT SUGGEST IT IS.
   *
   *     A pool is a request for something that does not exist yet: it has a
   *     floor, an expiry, and it needs enough people before a partner will
   *     take it. Telling a follower "a new class" about one would send them
   *     to a page expecting a seat to buy, and the thing they can actually
   *     do there is JOIN so it reaches its floor. So the copy says what it
   *     is and what joining does.
   */
  mentor_published_campaign: (p) => ({
    subject: `${str(p.mentorName, "Someone you follow")} started a learning pool`,
    body:
      `${str(p.mentorName, "Someone you follow")} opened "${str(p.campaignTitle, "a learning pool")}"` +
      `${p.verticalLabel ? ` in ${str(p.verticalLabel, "")}` : ""}. ` +
      `A pool runs once enough people join, so joining brings it closer. ` +
      `You are getting this because you follow them — you can stop any time in settings.`,
  }),
  /**
   * An article carries no money, no seat and no deadline, so the copy
   * carries no urgency either. It is the quietest notification in the
   * product and should read like one.
   */
  mentor_published_note: (p) => ({
    subject: `${str(p.mentorName, "Someone you follow")} wrote something`,
    body:
      `${str(p.mentorName, "Someone you follow")} published "${str(p.noteTitle, "a new article")}". ` +
      `Nothing to pay and nothing to join — it is there to read. ` +
      `You are getting this because you follow them — you can stop any time in settings.`,
  }),
  payout_failed: (p) => ({
    subject: "Your payout did not go through",
    body:
      `${rupees(p.amountPaise)} could not be sent to your linked account (${str(p.reason, "no reason given")}). ` +
      `It is still yours and will be retried automatically. Check your payout details.`,
  }),
  join_request_received: (p) => ({
    subject: "Someone wants to join a class already underway",
    body:
      `${str(p.learnerName, "A learner")} has asked to join "${str(p.sessionTitle, "your class")}", ` +
      `which is already in progress. Approve or decline from the class page.`,
  }),
  join_request_approved: (p) => ({
    subject: "You're in",
    body:
      `The mentor approved your request to join "${str(p.sessionTitle, "the class")}". ` +
      `${p.paymentRequired ? "Complete payment to confirm your seat." : "Your seat is confirmed."}`,
  }),
  join_request_declined: (p) => ({
    subject: "Your join request was declined",
    body:
      `The mentor was not able to add you to "${str(p.sessionTitle, "the class")}" right now` +
      (typeof p.reason === "string" && p.reason.length > 0 ? `: ${p.reason}.` : "."),
  }),
  topic_first_session: (p) => ({
    subject: `A class is scheduled for "${str(p.topicLabel, "a topic you follow")}"`,
    body:
      `You are hearing about this because you followed "${str(p.topicLabel, "this topic")}" ` +
      `while nothing was scheduled for it. That has changed — take a look before it fills up. ` +
      `You can stop following any time.`,
  }),
  // p.role distinguishes the two sides of the same match: the anchor who
  // held their spot first, and the person whose later search matched them.
  // Neither message names the other person — matching stays aggregate-only
  // until a real pool exists.
  pool_match_found: (p) =>
    p.role === "anchor"
      ? {
          subject: `${learners(p.matchCount)} now ${num(p.matchCount, 0) === 1 ? "wants" : "want"} "${str(p.queryText, "what you searched")}" too`,
          body:
            `You held your spot for "${str(p.queryText, "this search")}". ${learners(p.matchCount)} ` +
            `${num(p.matchCount, 0) === 1 ? "has" : "have"} since searched the same thing. ` +
            `Open a real learning pool now, prefilled with what you searched for.`,
        }
      : {
          subject: `Your search matched a group already forming`,
          body:
            `Somebody else is already holding a spot for "${str(p.queryText, "what you searched")}". ` +
            `You will not be added to anything automatically — they decide if and when to open a real learning pool.`,
        },
};

export function renderTemplate(
  eventType: NotificationEventType,
  payload: Record<string, unknown>
): NotificationMessage {
  const template = TEMPLATES[eventType];
  if (!template) {
    // Fail soft on copy only: an unknown event type must still reach the
    // bell rather than throwing inside a mutation that already committed.
    return { subject: "Update", body: `An update is available (${eventType}).` };
  }
  return template(payload);
}
