"use client";
import Link from "next/link";
import type { CampaignSummary } from "@/lib/db";
import { rupees } from "./SessionCard";
import { poolGate } from "@/lib/campaigns/viability";
import { poolStage } from "@/lib/campaigns/poolStage";
import SeatFill from "./SeatFill";
import { inferDomainFamily } from "@/components/discovery/DomainArtwork";
import { useTerms } from "@/components/terminology/TerminologyProvider";


/**
 * A learner-originated demand campaign in the feed.
 *
 * Labelled with its ORIGIN and its STATE, because Feature 17 requires a
 * learner to tell at a glance which results they can start immediately and
 * which are still gathering. Shows the pooled value and the count, never
 * who is in the pool.
 */
export default function CampaignCard({ campaign, verticalLabel }: { campaign: CampaignSummary; verticalLabel: string }) {
  const terms=useTerms();
  const free = campaign.perLearnerPaise === 0;
  const gate = poolGate(campaign);
  const stage = poolStage({
    status: campaign.status,
    learnerCount: campaign.learnerCount,
    floorLearners: campaign.floorLearners,
    viable: campaign.viable,
    mentorName: campaign.mentorName,
    scheduledAt: campaign.scheduledAt,
  });

  // `data-domain` drives the card's background wash — see
  // `.card-interactive` in globals.css. `inferDomainFamily` is the same
  // function DomainArtwork uses, so a card and its artwork header can never
  // resolve to different hues.
  /*
   * ⚠️  THE EDGE FOLLOWS THE STAGE (7 Oct visual review: "show that something
   *     is progressing"). The dashed edge always meant NOT YET — so it stays
   *     dashed only while the pool is still forming. Enough people: a solid
   *     edge in the success hue, which is the colour the bar already turns.
   *     A partner has accepted: a solid edge in the brand hue. Closed: quiet.
   *     The words (headline, count, "ready", partner) still carry every fact;
   *     the edge only lets a feed of pools be read at a glance.
   *
   *     8 Oct, the design-system brief: in the colours that MEAN those
   *     stages. Gathering and viable are both still FORMING (marigold —
   *     dashed while short, solid once there are enough people); a partner
   *     accepting is the confirmation (green). Closed stays quiet.
   */
  const matched = stage.stage === "matched" || stage.stage === "scheduled";
  const edge =
    stage.stage === "gathering" ? "border-dashed !border-forming-deep/45"
    : stage.stage === "viable" ? "border-solid !border-forming-deep/60"
    : matched ? "border-solid !border-success/50"
    : "border-dashed !border-border";
  return (
    <Link
      href={`/campaigns/${campaign.id}`}
      data-domain={inferDomainFamily({ key: campaign.verticalKey, label: verticalLabel })}
      data-stage={stage.stage}
      className={`card-interactive group overflow-hidden p-0 ${edge}`}
      aria-label={`${campaign.title}. Open learning pool`}
    >
      {/*
        The same 6px track rule `SessionCard` carries. Without it the
        "Gathering" pools at the foot of Discover were the only cards in the
        grid with no hue at the top, so the column visibly broke at exactly
        the point where the product's own mechanic starts — the learner-
        requested pools are the 0→1 surface, and they looked like an
        afterthought next to the published classes above them.

        `border-dashed` stays: it is what distinguishes a pool that has not
        formed yet from a class that exists. The rule says WHICH track; the
        dashed edge says NOT YET.
      */}
      <div
        aria-hidden
        // A 74% tone, matching `DomainArtwork`'s rule: a track tag, never a
        // solid red or marigold that would read as "now" or "forming".
        className="h-1.5 w-full bg-[hsl(var(--domain-h)_var(--domain-s)_74%)]"
      />
      {/* `card-body`: the padding hook `.list-compact` tightens below `sm`. */}
      <div className="card-body p-5">
      <div>
        <div className="min-w-0">
          {/*
            ⚠️  ONE ELEMENT, TWO FACTS, AND THE SECOND IS THE IMPORTANT ONE.

                This card has no state badge and no enrolment badge, so the
                badge budget in `SessionCard` never binds here — but the
                eyebrow is carrying both the track and the ORIGIN, and the
                origin is the differentiator. It stays one line because a
                second chip for "learner requested" would spend a badge slot
                on something the dashed border and the section heading above
                already say twice.
          */}
          {/* A phrase, not "BPSC · learner requested" (9 Oct capture review). */}
          <p className="eyebrow">{verticalLabel}, requested by {terms.learnersLower}</p>
          <h3 className="card-title mt-1 line-clamp-2 transition group-hover:text-primary">
            {campaign.title}
          </h3>
        </div>
      </div>

      {/*
        ⚠️  WHERE THIS POOL IS, IN ONE LINE — the 0→1 surface.

            A status word ("gathering", "open_to_mentors") describes a
            database row. "4 of 5 learners joined · one more and this opens
            to partners" describes a thing that is happening to a person,
            and it is the only version that makes joining something you can
            reason about. One shared function so the card, the pool page and
            the partner's feed cannot tell different stories.
      */}
      {/*
        15px, not 14px. These two lines ARE the pooling mechanic in words —
        where the group is and what happens next — and §9 of the review
        brief asks first whether that mechanic reads. It was set at the size
        of the duration and the delivery mode.
      */}
      <p className="mt-2 text-content font-bold">{stage.headline}</p>
      {stage.nextStep && (
        <p className="mt-0.5 text-content text-muted-foreground">{stage.nextStep}</p>
      )}

      {/*
        ⚠️  "PARTNER ASSIGNED" NAMED NOBODY.

            The whole premise is that a verified recent qualifier runs the
            session, so WHICH qualifier — and what they cleared — is the
            decision a learner is actually making. The id was on the row all
            along and nothing resolved it to a person, which left the most
            important card in the product saying the least at the moment it
            had the most to say.

            The date matters for the same reason: "assigned" with no date is
            not something anyone can plan around.
      */}
      {campaign.mentorName && (
        /* The named verified qualifier is the trust asset and the whole
           premise — content, not a caption. */
        <p className="mt-1 flex flex-wrap gap-x-3 text-content">
          <span>with <strong>{campaign.mentorName}</strong></span>
          {campaign.mentorVerifiedTitle && (
            <span className="text-muted-foreground">{campaign.mentorVerifiedTitle}</span>
          )}
          {campaign.scheduledAt && (
            <span className="text-muted-foreground">
              {new Date(campaign.scheduledAt).toLocaleDateString("en-IN", {
                day: "numeric", month: "short",
              })}
            </span>
          )}
        </p>
      )}

      {/*
        ⚠️  MILESTONE COVERAGE, AND IT MATTERS MOST ON A LATE JOIN.

            A card showing a partner, a date and a price on a five-part
            course that is three parts in tells somebody they are buying five
            parts. The price they will actually be quoted is for the
            remainder — so the card has to say which remainder, or it is
            selling one thing and charging for another.

            Shown only when some parts have already gone: on an untouched
            course "5 of 5 parts" is noise.
      */}
      {campaign.partsTotal !== null && campaign.partsRemaining !== null
        && campaign.partsRemaining < campaign.partsTotal && (
        <p className="mt-1 text-xs font-medium text-urgent">
          {campaign.partsRemaining === 0
            ? `All ${campaign.partsTotal} parts have run`
            : `${campaign.partsRemaining} of ${campaign.partsTotal} parts still to come — you join from part ${campaign.partsTotal - campaign.partsRemaining + 1}`}
        </p>
      )}

      {/*
        ⚠️  STILL TRUE, AND NOW IT IS THIS BLOCK'S JOB: THE POOLED TOTAL IS
            NOT THE LEARNER'S NUMBER.

            "pooled ₹4,000" is what the partner is being offered. The learner
            pays per person, and leading with the pot answers a question they
            did not ask while burying the one they did. The per-learner price
            is in the header; the PEOPLE are counted here. (This note used to
            sit on a separate "N committed" line, deleted below.)
      */}
      {/* ── How close this pool is to opening ──────────────────────────
          ⚠️  THE COUNT IS WRITTEN OUT BESIDE THE BAR, not carried by the
              bar alone. Width and colour are both unavailable to a
              screen-reader user and colour alone is unavailable to a
              colour-blind one; "5 of 8" is available to everyone.

          ⚠️  `viable` COMES FROM THE SERVER, the width does not. The bar
              can only ever describe the distance — it never decides
              whether the pool is open, so a rounding difference here
              cannot contradict the repository. ──

          ⚠️  THE COUNT WAS ON THIS CARD THREE TIMES, NOT TWICE.

              `stage.headline` already renders "2 of 5 learners joined" for
              the gathering stage (see `poolStage`). Below it a line read
              "2 learners committed", and below THAT the bar's own label
              read "2 of 5 learners". One number, three statements, inside
              about forty vertical pixels.

              So the division of labour is now explicit and each row says
              something the others do not:

                · `stage.headline`  — WHERE the pool is, stage-aware
                · this row          — HOW MANY people, beside the bar
                · the shortfall     — HOW MANY MORE are needed

              Which is why this says "N committed" and NOT "N of M": the
              ratio is the headline's job and the shortfall's job, and
              repeating it here is what made the card read as three
              paragraphs about one fact. It is also the shortest of the
              three phrasings, which matters at 360px.

              "committed" and not "joined": nobody has been charged yet,
              and that distinction is the whole pool mechanic.

              At 15px rather than 12px: this is the pool filling, which is
              the product, and it was set smaller than the price. Same
              arrangement as `SessionCard`, so the two card types in one
              feed state their fill the same way.

          ⚠️  `aria-hidden` ON THE BAR, matching `SessionCard`. It used to
              carry an `aria-label` that restated the count a visible line
              underneath also carried, so a screen reader heard the same
              number twice in a row. The bar is a picture of a ratio whose
              words are all present as text; `SessionCard` settled this the
              same way. ──

          `flex-wrap` + a 6rem floor: at 320px with a long terminology word
          the count drops to its own line rather than squeezing the bar to
          nothing. */}
      {/* Seats up to the number the pool needs to open (8 Oct): one empty
          seat says "one more person" better than a bar at 67%. Green once a
          partner has accepted; marigold while it is still forming. */}
      <SeatFill
        className="mt-3"
        enrolled={gate.joined}
        capacity={Math.max(gate.required, gate.joined)}
        // The whole row up to `required` is the minimum: the empty seats in
        // it are dashed ("still needed"), never plain spares.
        floor={gate.required}
        meetsFloor={matched}
        label={
          <>
            {gate.joined} {gate.joined === 1 ? terms.learnerLower : terms.learnersLower} committed
            {/* "Ready" after "committed" is read by probe-owner-search-suites S8 B8. */}
            {campaign.viable && <span className="ml-2 font-semibold text-forming-deep">Ready</span>}
          </>
        }
      />


      {!campaign.viable && (
        /* ⚠️  STATED IN LEARNERS, NOT RUPEES, EVEN WHEN THE POOL IS PAID.
               A paid pool has a money gate AND a learner floor, and the
               money gap alone rendered "Needs ₹0 more pooled" whenever the
               floor was the binding one — telling somebody nothing was
               missing on a pool that could not open. `poolGate` resolves
               both to the one number that is always true. */
        <p className="mt-2 text-xs text-urgent">
          Needs {gate.shortfall} more{" "}
          {gate.shortfall === 1 ? terms.learnerLower : terms.learnersLower} to open to{" "}
          {terms.partnersLower}.
        </p>
      )}
      {/* Price beside the action, as on `SessionCard` (8 Oct). Neither green
          nor a pill — a price is not a status. No arrow: the label says what
          a tap does. `card-affordance` hides only the label below `sm`
          inside `.list-compact`; the price stays. */}
      <div className="mt-3 flex items-center justify-between gap-3 border-t border-border/70 pt-3">
        <span className="amount text-base font-bold">
          {free ? "Free" : rupees(campaign.perLearnerPaise)}
          {!free && <span className="text-xs font-normal text-muted-foreground"> per learner</span>}
        </span>
        <span className="card-affordance text-xs font-semibold text-primary group-hover:underline">
          Open learning pool
        </span>
      </div>
      </div>
    </Link>
  );
}
