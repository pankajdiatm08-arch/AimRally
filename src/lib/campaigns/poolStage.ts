/**
 * ═══════════════════════════════════════════════════════════════════════
 *  WHERE IS THIS POOL, AND WHAT HAPPENS NEXT?
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  THIS IS THE 0→1 SURFACE, NOT A CARD DECORATION.
 *
 *      Every marketplace shows supply and asks you to browse it. This
 *      product's distinctive move is the inversion: a learner states a need,
 *      others with the same need aggregate, viability becomes visible, and
 *      a partner is recruited to meet demand that already exists.
 *
 *      That story is invisible if a pool renders as a class card with a
 *      progress bar. What makes it legible is STATE MOVEMENT — the same
 *      thing that made Uber's map work. Not "here is a request", but "you
 *      are two people away from this happening, and here is who would
 *      teach it."
 *
 *  ⚠️  UNTIL MIGRATION 191 THIS COULD NOT BE SHOWN TRUTHFULLY.
 *
 *      Seat counts were read through RLS, so a browsing learner saw zero
 *      joined and `meetsFloor` was permanently false. "5 of 8 · needs 3
 *      more" would have been a lie on every card. The signal only became
 *      real once counts came from a projection.
 *
 *  ⚠️  ONE FUNCTION, NOT PER-SURFACE COPY. The card, the pool page and the
 *      partner's demand feed must not describe the same pool differently —
 *      that is the divergence that produced "11 seats left · will run" on a
 *      finished class.
 */
export type PoolStage =
  /** Demand forming — below the floor, no partner yet. */
  | "gathering"
  /** Enough people. Now it needs somebody to teach it. */
  | "viable"
  /** A partner has accepted; the class exists. */
  | "matched"
  /** Scheduled with a date a learner can plan around. */
  | "scheduled"
  | "expired"
  | "cancelled";

export type PoolStageInput = {
  status: string;
  learnerCount: number;
  floorLearners: number;
  viable: boolean;
  mentorName?: string | null;
  scheduledAt?: string | null;
};

export type PoolStageView = {
  stage: PoolStage;
  /** The one line that says where this is. */
  headline: string;
  /** What has to happen next, in the learner's terms. */
  nextStep: string | null;
  /** How many more people are needed. 0 once the floor is met. */
  shortfall: number;
  /** Ordered checklist, so progress is visible rather than implied. */
  steps: { label: string; done: boolean; current: boolean }[];
};

export function poolStage(input: PoolStageInput): PoolStageView {
  const shortfall = Math.max(0, input.floorLearners - input.learnerCount);
  const hasPartner = Boolean(input.mentorName);
  const hasDate = Boolean(input.scheduledAt);

  const stage: PoolStage =
    input.status === "cancelled" ? "cancelled"
    : input.status === "expired" ? "expired"
    : hasDate && hasPartner ? "scheduled"
    : hasPartner ? "matched"
    : input.viable ? "viable"
    : "gathering";

  /**
   * ⚠️  THE STEPS ARE THE PRODUCT EXPLAINING ITSELF.
   *
   *     A learner joining a pool is being asked to commit money to
   *     something that does not exist yet. The single thing that makes that
   *     reasonable is being able to see exactly what still has to happen —
   *     and that nothing is hidden behind "we'll be in touch".
   */
  /**
   * ⚠️  EACH STEP NEEDS TWO WORDINGS, BECAUSE ONE LABEL CANNOT BE BOTH A
   *     COMPLETED FACT AND A PENDING ONE.
   *
   *     "A time is confirmed" is right with a tick beside it and absurd
   *     with "waiting on this now" beside it — which is exactly what the
   *     matched pool rendered: the headline said "A time is being set"
   *     three lines above a checklist item reading "A time is confirmed —
   *     waiting on this now". Reported from the screenshot set as a direct
   *     contradiction, and it was one.
   *
   *     `pending` is used whenever the step is not done. Past tense for
   *     done, present progressive for pending.
   */
  const steps = [
    { label: "The need was posted", pending: "The need was posted", done: true },
    {
      label: shortfall > 0
        ? `${input.learnerCount} of ${input.floorLearners} learners joined`
        : `${input.learnerCount} learners joined`,
      pending: `${input.learnerCount} of ${input.floorLearners} learners joined so far`,
      done: shortfall === 0,
    },
    {
      label: "Enough people to go ahead",
      pending: "Waiting for enough people to go ahead",
      done: input.viable,
    },
    {
      label: "A Learning Partner is taking it on",
      pending: "Waiting for a Learning Partner to accept",
      done: hasPartner,
    },
    {
      label: "A time is confirmed",
      pending: "Waiting for a time to be confirmed",
      done: hasDate && hasPartner,
    },
  ];

  /**
   * ⚠️  A TERMINAL POOL IS NOT WAITING FOR ANYTHING.
   *
   *     `currentIndex` was computed unconditionally, so an EXPIRED pool
   *     showed "1 of 3 learners joined — waiting on this now" about
   *     something that closed. Reported from the screenshot set. Nothing
   *     is current once the pool is over; the checklist becomes a history.
   */
  const terminal = stage === "expired" || stage === "cancelled";
  const currentIndex = terminal ? -1 : steps.findIndex((s) => !s.done);

  const withCurrent = steps.map((s, i) => ({
    // The pending wording only applies while the pool can still move.
    label: s.done || terminal ? s.label : s.pending,
    done: s.done,
    current: i === currentIndex,
  }));

  switch (stage) {
    case "cancelled":
      return { stage, shortfall, steps: withCurrent,
        headline: "This pool was called off", nextStep: null };

    case "expired":
      return { stage, shortfall, steps: withCurrent,
        headline: "This pool expired before enough people joined",
        nextStep: "Nobody was charged. A new pool can be started for the same need." };

    case "scheduled":
      return { stage, shortfall, steps: withCurrent,
        headline: `${input.mentorName} is teaching this`,
        nextStep: "Confirmed. You will be reminded before it starts." };

    case "matched":
      return { stage, shortfall, steps: withCurrent,
        headline: `${input.mentorName} will teach this`,
        nextStep: "A time is being set." };

    case "viable":
      return { stage, shortfall, steps: withCurrent,
        headline: `${input.learnerCount} learners ready`,
        // Deliberately not "we are looking for a mentor" — that sounds like
        // nothing is happening. It states the actual pending event.
        nextStep: "Enough people have joined. A Learning Partner can now review and accept it." };

    case "gathering":
    default:
      return { stage, shortfall, steps: withCurrent,
        headline: `${input.learnerCount} of ${input.floorLearners} learners joined`,
        nextStep: shortfall === 1
          ? "One more person and this opens to partners."
          : `${shortfall} more people and this opens to partners.` };
  }
}

/**
 * ⚠️  NEVER "SOLD OUT", NEVER A COUNTDOWN, NEVER A POOLED TOTAL AS THE
 *     HEADLINE FIGURE.
 *
 *     A pooled value is what the PARTNER is being offered; the learner pays
 *     per person. Leading with "₹4,000 pooled" answers a question the
 *     learner did not ask and makes their own cost harder to find.
 */
export function poolPriceLine(perLearnerPaise: number): string {
  return perLearnerPaise === 0 ? "Free" : "per learner";
}
