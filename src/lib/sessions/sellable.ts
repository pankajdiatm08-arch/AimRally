/**
 * ═══════════════════════════════════════════════════════════════════════
 *  IS THERE ANYTHING LEFT TO BUY?
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  THIS IS THE DISPLAY RULE. THE AUTHORITY IS THE DATABASE.
 *
 *      Migration 186 refuses to create an order against a finished class,
 *      with a trigger on `payment_orders` that every one of the five insert
 *      paths goes through. This function exists so the page AGREES with that
 *      refusal instead of offering a purchase the server will reject.
 *
 *      Keeping both is not duplication for its own sake: a page that hides
 *      the button is cosmetic and a learner can still POST to checkout; a
 *      database that refuses without the page knowing produces a button that
 *      errors. `sellable.test.ts` asserts the two definitions agree, and
 *      `probe:finished-classes` drives the real page and the real API.
 *
 *  ⚠️  THIS IS NOT A QUESTION ABOUT `status`.
 *
 *      The defect that produced this file was a class sitting at
 *      `scheduled` long after it ran — so a rule keyed on status would have
 *      agreed with the bug. The question is only ever "has the thing being
 *      sold already happened?"
 */
import { classState } from "./classState";

export type Milestone = {
  /** Derived from the class start plus the durations before it (119). */
  endsAt: string;
};

export type SellableInput = {
  scheduledAt: string;
  durationMinutes: number;
  status: string;
  /** Empty when the class has no parts. */
  milestones?: readonly Milestone[];
  /**
   * ⚠️  OPTIONAL ONLY FOR CALLERS THAT GENUINELY HAVE NO SEAT COUNT.
   *
   *     Omitting it means "seats are not the question here" — the 186
   *     trigger, which refuses on time alone. Every UI caller passes it,
   *     because a page that offers a purchase on a full class produces a
   *     button that errors: the card says Full, the API says SESSION_FULL,
   *     and the learner is the one who finds out.
   */
  seatsLeft?: number;
};

export type SellableVerdict = {
  sellable: boolean;
  /** Why not, for copy. `null` when it is sellable. */
  reason: "cancelled" | "completed" | "finished" | "full" | "did_not_run" | null;
  /** When the last of it is over. */
  endsAt: Date;
};

/**
 * When the last of this class is over.
 *
 * `Math.max` of the class's own duration and the sum of its parts, matching
 * `session_ends_at` in 186. The two can disagree, and between refusing a sale
 * a moment early and selling something a moment after it ends, only one of
 * those is recoverable by the learner.
 */
export function sessionEndsAt(input: SellableInput): Date {
  const start = Date.parse(input.scheduledAt);
  if (!Number.isFinite(start)) return new Date(0);

  const byDuration = start + Math.max(0, input.durationMinutes) * 60_000;

  // Parts carry a real `endsAt` on the client because 119 derives it when
  // the plan is read. Use it when present rather than re-deriving.
  const partEnds = (input.milestones ?? [])
    .map((m) => Date.parse(m.endsAt))
    .filter((t) => Number.isFinite(t));
  const byParts = partEnds.length > 0 ? Math.max(...partEnds) : byDuration;

  return new Date(Math.max(byDuration, byParts));
}

/**
 * ⚠️  DERIVED FROM `classState`, NOT COMPUTED ALONGSIDE IT.
 *
 *     These were two functions deciding overlapping truth from the same
 *     inputs, which is the shape of every divergence in this codebase:
 *     `MilestoneProgress` vs the class page, search vs the catalogue, the
 *     card vs the API. Two correct functions still produce a wrong product
 *     when they disagree.
 *
 *     So the lifecycle has ONE author. `classState` decides what state a
 *     class is in; this decides what that means for money. A new state
 *     cannot be added to one without the other seeing it — the `switch`
 *     below is exhaustive and TypeScript fails the build if it is not.
 */
export function sellableState(input: SellableInput, now: Date = new Date()): SellableVerdict {
  const endsAt = sessionEndsAt(input);

  const state = classState({
    scheduledAt: input.scheduledAt,
    durationMinutes: input.durationMinutes,
    status: input.status,
    // Absent means "seats are not the question" — the DB-level rule. A UI
    // caller always passes one.
    seatsLeft: input.seatsLeft ?? 1,
    milestones: input.milestones,
  }, now);

  switch (state) {
    case "cancelled": return { sellable: false, reason: "cancelled", endsAt };
    case "completed":
      // `status = 'completed'` and "every part has run" are different facts
      // with different copy: one was declared, the other simply happened.
      return {
        sellable: false,
        reason: input.status === "completed" ? "completed" : "finished",
        endsAt,
      };
    /*
     * ⚠️  THIS CASE WAS MISSING AND THE CLASS STAYED ON SALE.
     *
     *     `did_not_run` was added to `classState` after a screenshot review
     *     found a no-show badged FINISHED. It fell past this switch and
     *     reached `sellable: true` — so a class the partner never turned up
     *     for was still offering seats. Found by `classState.test.ts`,
     *     which asserts the two functions agree.
     */
    case "did_not_run": return { sellable: false, reason: "did_not_run", endsAt };
    case "full": return { sellable: false, reason: "full", endsAt };
    case "open":
    case "in_progress":
      return { sellable: true, reason: null, endsAt };
  }

  /*
   * ⚠️  THE EXHAUSTIVENESS CLAIM ABOVE WAS NOT TRUE UNTIL THIS LINE.
   *
   *     The header says "the `switch` below is exhaustive and TypeScript
   *     fails the build if it is not". It did not: an unhandled state
   *     simply fell past the switch to `sellable: true`, which is how
   *     `did_not_run` became purchasable the moment it was introduced —
   *     the most permissive possible failure, in the money path, silently.
   *
   *     `never` makes the promise real. A seventh state now fails
   *     `npm run typecheck` here, before any test runs.
   */
  const unhandled: never = state;
  throw new Error(`sellableState: unhandled class state ${String(unhandled)}`);
}

/**
 * What to tell somebody looking at a class they cannot buy.
 *
 * ⚠️  NEVER "SOLD OUT" AND NEVER A PRICE. The class did not run out of
 *     seats; it is over. Saying anything that implies scarcity invites a
 *     learner to wait for a seat that will never appear, and showing a price
 *     next to it invites them to try to pay.
 */
export function unsellableNotice(reason: Exclude<SellableVerdict["reason"], null>): {
  heading: string;
  detail: string;
} {
  switch (reason) {
    case "cancelled":
      return {
        heading: "This class was cancelled",
        detail: "Nothing can be bought for it. Anyone who had paid has been refunded.",
      };
    case "completed":
      return {
        heading: "This class has finished",
        detail: "It is not for sale. If you were enrolled, your materials and any recording are still here.",
      };
    case "full":
      /*
       * ⚠️  THE ONE CASE WHERE SCARCITY LANGUAGE IS CORRECT — and the one
       *     where a waitlist is a real answer rather than a consolation.
       *     Every other reason here means the class is over; this one means
       *     it is popular and still ahead.
       */
      return {
        heading: "Every seat is taken",
        detail:
          "This class has not started, so a seat may still free up if somebody withdraws. " +
          "Join the waitlist and you will be offered the next one.",
      };
    case "finished":
      return {
        heading: "This class has finished",
        detail:
          "Every part of it has already run, so there is nothing left to buy. " +
          "Look for the next one from this Learning Partner.",
      };
    case "did_not_run":
      /*
       * ⚠️  DOES NOT SAY "FINISHED", AND DOES NOT BLAME ANYONE.
       *
       *     It did not happen, which is a different fact from finishing,
       *     and the person reading this may be owed money. Migration 015
       *     is also explicit that `mentor_no_show` is contestable and not
       *     terminal until an admin resolves it, so the copy states the
       *     outcome and stops short of a verdict.
       */
      return {
        heading: "This class did not run",
        detail:
          "It is not for sale. If you had paid, you are due a refund and nothing further is owed by you.",
      };
  }
}
