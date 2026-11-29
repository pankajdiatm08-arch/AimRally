/**
 * Everything a person is told about an in-app call, in one place.
 *
 * ⚠️  NAMES NO MACHINERY. "They don't have the app open" rather than "the
 *     callee's watcher never polled"; "couldn't connect" rather than "ICE
 *     failed". The product name and the partner label are passed in, never
 *     written here — the name is not settled (CLAUDE.md) and the label is
 *     runtime terminology.
 *
 * ⚠️  HONEST ABOUT THE TWO REAL LIMITS. There is no push: a call reaches
 *     somebody only while they have the app open. And with free STUN and no
 *     TURN relay, some pairs of networks cannot connect directly. Both are
 *     said plainly where they bite, with the class Q&A as the way forward.
 */
import type { CallEndReason, CallRefusal, CallRole, CallSide, CallStatus } from "./types";
import { formatDuration } from "./stateMachine";

export type CopyContext = {
  /** `brand.name` (or the runtime-branded name). */
  brandName: string;
  /** `terms.partner` — "Learning Partner" unless an admin renamed it. */
  partner: string;
  /** Days after a class ends that calls about it stay open. */
  eligibleDays?: number;
};

/** The owner's own words for a call that cannot connect. */
export const COULD_NOT_CONNECT = "Couldn't connect — try the class Q&A instead";

/** Why a call could not be placed, said to the person who tried. */
export function refusalMessage(reason: CallRefusal | string | null, ctx: CopyContext, side: CallSide | null = null): string {
  switch (reason) {
    case "not_signed_in":
      return "Sign in to call.";
    case "feature_off":
      return "This is not available right now.";
    case "class_closed":
      return "This class didn't go ahead, so calls about it are closed.";
    case "class_window_closed":
      return `Calls about a class close ${ctx.eligibleDays ?? 7} days after it ends. The class Q&A is still open.`;
    case "seat_not_confirmed":
      return "Calls open once your seat in this class is confirmed.";
    case "seat_refunded":
      return "Your seat in this class was refunded, so calls about it are closed.";
    case "learner_suspended":
    case "caller_suspended":
      return "Your account can't place calls right now.";
    case "partner_calls_off":
      return side === "partner"
        ? "Turn on in-app calls to call learners in your classes."
        : `Your ${ctx.partner} hasn't turned on in-app calls. The class Q&A is the best way to reach them.`;
    case "unavailable":
      return "They can't take in-app calls right now. Try the class Q&A instead.";
    case "busy":
      return "One of you is already on a call. Try again in a few minutes.";
    case "daily_limit":
      return "You've reached today's limit for calls. Try again tomorrow.";
    case "pair_limit":
      return "You've called them several times this hour. Try the class Q&A, or call again later.";
    case "callee_limit":
      // Says nothing about how many calls they have had, or from whom (240).
      return "They can't take more calls this hour. Try the class Q&A, or call again later.";
    case "not_eligible":
    default:
      return "You can only call people you share a class with.";
  }
}

export type EndCopy = { title: string; detail: string | null };

/** What a finished call says, from one side. */
export function endMessage(
  call: {
    status: CallStatus; endReason: CallEndReason | null; myRole: CallRole;
    durationSeconds: number | null; otherName: string | null; maxCallSeconds?: number;
  },
  ctx: CopyContext,
): EndCopy {
  const capMinutes = Math.round((call.maxCallSeconds ?? 900) / 60);
  const who = call.otherName ?? (call.myRole === "caller" ? "They" : "Someone");
  const lasted = call.durationSeconds !== null && call.durationSeconds > 0
    // In brackets, not after a "·" (9 Oct capture review): "Call ended (2:05)".
    ? ` (${formatDuration(call.durationSeconds)})`
    : "";

  switch (call.status) {
    case "missed":
      return call.myRole === "caller"
        ? { title: "No answer", detail: `${who} didn't pick up. Try the class Q&A instead.` }
        : { title: "Missed call", detail: null };
    case "expired":
      return call.myRole === "caller"
        ? {
            title: `${who} doesn't have ${ctx.brandName} open right now`,
            detail: "A call only reaches someone while they have the app open — nothing is sent to their phone. Try the class Q&A instead.",
          }
        : { title: "Missed call", detail: null };
    case "declined":
      return call.myRole === "caller"
        ? { title: `${who} can't talk right now`, detail: "Try the class Q&A instead." }
        : { title: "Call declined", detail: null };
    case "failed":
      if (call.endReason === "switched_off") return { title: "This is not available right now.", detail: null };
      if (call.endReason === "ineligible") return { title: "This call can't go ahead.", detail: null };
      return {
        title: COULD_NOT_CONNECT,
        detail: "Some networks block direct calls between two devices. Your number was never shared.",
      };
    case "ended":
      switch (call.endReason) {
        case "cancelled":
          return call.myRole === "caller"
            ? { title: "Call cancelled", detail: null }
            : { title: "Missed call", detail: `${who} hung up before you answered.` };
        case "max_duration":
          return {
            title: `Call ended at the time limit${lasted}`,
            detail: `In-app calls last up to ${capMinutes} minutes. Call again if you need more time.`,
          };
        case "lost":
        case "connection_lost":
          return { title: `The call dropped${lasted}`, detail: "Try again, or use the class Q&A." };
        case "switched_off":
          return { title: `Call ended${lasted}`, detail: "Calls were switched off just now." };
        default:
          return { title: `Call ended${lasted}`, detail: null };
      }
    default:
      return { title: "Call ended", detail: null };
  }
}
