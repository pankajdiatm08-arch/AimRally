import { ArrowRight, Check, CircleDashed } from "lucide-react";
import { poolStage, type PoolStageInput } from "@/lib/campaigns/poolStage";
import SeatFill from "./SeatFill";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE POOL PAGE LEADS WITH WHERE THE POOL IS, NOT WITH OUR METRICS.
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  THE CAMPAIGN PAGE OPENED WITH A THREE-STAT DASHBOARD — "Per learner ·
 *      Committed · Pooled value" — and never said, in words, what stage the
 *      pool was at or what had to happen next. `poolStage.ts` already
 *      forbids exactly that, in its own closing comment:
 *
 *          NEVER a pooled total as the headline figure. A pooled value is
 *          what the PARTNER is being offered; the learner pays per person.
 *
 *      And it forbids the reason this happened, one comment higher: "ONE
 *      FUNCTION, NOT PER-SURFACE COPY. The card, the pool page and the
 *      partner's demand feed must not describe the same pool differently."
 *      `CampaignCard` used `poolStage`; the page it links to hand-rolled
 *      its own stats, so the two surfaces described the same pool in
 *      different vocabulary.
 *
 *      This component exists so there is one rendering as well as one
 *      function — the divergence cannot come back by someone editing a
 *      page in isolation.
 *
 *  A server component: it renders no interaction, and the stage is derived
 *  entirely from data the page already has.
 */
export default function PoolStagePanel({
  input,
  className = "",
}: {
  input: PoolStageInput;
  className?: string;
}) {
  const stage = poolStage(input);
  const forming = stage.stage === "gathering" || stage.stage === "viable";

  // 8 Oct, design-system brief: forming is marigold, confirmed is green.
  const tone =
    stage.stage === "cancelled" || stage.stage === "expired"
      ? "border-border bg-muted/40"
      : stage.stage === "scheduled" || stage.stage === "matched"
        ? "border-success/30 bg-success/10"
        : "border-forming-deep/30 bg-forming-tint/70";

  /*
   * ⚠️  THE SEATS ARE THE HERO WHILE THE POOL FORMS. One empty seat says
   *     "one more person" faster than any sentence. Up to the minimum, so
   *     the end of the row IS the threshold. Skipped when a paid pool's
   *     MONEY gate is the binding one (enough people, not yet viable): a
   *     full row under "still gathering" would contradict the headline.
   *     The graphic is `aria-hidden`; the headline above says it in words.
   */
  const showSeats =
    forming && input.floorLearners > 0 && (input.viable || input.learnerCount < input.floorLearners);

  return (
    <section className={`card border p-5 ${tone} ${className}`} aria-label="Pool status">
      <p className="eyebrow">Where this is</p>
      <h2 className="mt-1 text-xl font-bold leading-tight">{stage.headline}</h2>
      {showSeats && (
        <SeatFill
          size="lg"
          className="mt-4"
          enrolled={input.learnerCount}
          capacity={Math.max(input.floorLearners, input.learnerCount)}
          floor={input.floorLearners}
          label={<></>}
        />
      )}
      {stage.nextStep && (
        <p className="mt-2 text-content text-muted-foreground">{stage.nextStep}</p>
      )}

      {/*
        The checklist, not a progress bar. A bar communicates "how far
        along" and hides WHAT is being waited on — and a learner being
        asked to commit money to a class that does not exist yet is
        entitled to see the actual remaining steps.
      */}
      <ol className="mt-4 space-y-1.5">
        {stage.steps.map((step) => (
          <li
            key={step.label}
            /* No opacity on any step (8 Oct): "not yet" is said by the dashed
               icon and the muted ink, not by fading the words — that was
               the owner's "faded" complaint, here at 70% text and a 50% icon. */
            className={`flex items-start gap-2 text-sm ${
              step.current ? "font-bold" : step.done ? "text-foreground" : "text-muted-foreground"
            }`}
          >
            {/* A plain circle read as an unselected radio button (UI review):
                dashed reads as "not yet", the arrow as "this is the step now". */}
            {step.done ? (
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden />
            ) : step.current ? (
              <ArrowRight className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
            ) : (
              <CircleDashed className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
            )}
            <span>
              {step.label}
              {/* Stated, not conveyed by weight alone — bold is not
                  available to a screen reader as meaning. */}
              {step.current && <span className="sr-only"> — waiting on this now</span>}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
