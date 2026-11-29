import Link from "next/link";
import { ArrowRight } from "lucide-react";
import SessionTime from "@/components/common/SessionTime";
import DomainArtwork, { domainStyle, inferDomainFamily } from "@/components/discovery/DomainArtwork";
import type { SeriesSummary, SessionSummary } from "@/lib/db";
import { classState } from "@/lib/sessions/classState";
import PartnerLine, { hasPartner, type CardPartner } from "./PartnerLine";
import SeatFill from "./SeatFill";
import { MODE_LABEL, rupees } from "./SessionCard";

/**
 * One series, collapsed to a single card — I4. Without this, an
 * eight-occurrence series reads as eight near-identical `SessionCard`s;
 * the cadence and the next date are the story, not each individual one.
 *
 * `sample` is the earliest upcoming occurrence, used only for display
 * (vertical, mode, duration, timezone, and the link target) — `SeriesSummary`
 * itself carries none of those, only the series-level facts.
 */
export default function SeriesCard({
  series, sample, verticalLabel, partner = null,
}: {
  series: SeriesSummary;
  sample: SessionSummary;
  verticalLabel: string;
  /** Who teaches it — see `SessionCard`. Neither summary carries a name, so only a caller that holds one passes it. */
  partner?: CardPartner | null;
}) {
  // Same hue the rule below resolves, so the card body and its rule cannot
  // render in two different colours. See `.card-interactive` in globals.css.
  const family = inferDomainFamily({ key: sample.verticalKey, label: verticalLabel });
  const partnerId = hasPartner(partner) ? `card-partner-series-${series.seriesId}` : undefined;

  /*
   * The fill shown is the NEXT class's — `sample` is the earliest upcoming
   * occurrence, the one this card links to and the one a learner would sit
   * in first. `series.enrolled` counts whole-series purchases, which is not
   * a seat count for any one class. Same rule as `SessionCard`: no bar on a
   * class that can no longer be joined.
   */
  const nextState = classState({
    scheduledAt: sample.scheduledAt,
    durationMinutes: sample.durationMinutes,
    status: sample.status,
    seatsLeft: sample.seatsLeft,
  });
  const nextRecruiting = (nextState === "open" || nextState === "full") && sample.capacity > 0;

  return (
    <Link
      href={`/sessions/${sample.id}`}
      data-domain={family}
      style={domainStyle(family, sample.verticalKey)}
      className="card-interactive group overflow-hidden"
      aria-label={`${series.title}. Open series`}
      aria-describedby={partnerId}
    >
      {/*
        ⚠️  THIS CARD HAD NO TRACK RULE, AND IT SITS IN THE SAME GRID AS TWO
            THAT DO.

            `SessionCard` carries the 6px hue bar and `CampaignCard` was
            given one for exactly this reason — "the column visibly broke at
            the point where the product's own mechanic starts". A collapsed
            series is the third card type in that column and was still the
            odd one out: no hue, no rule, `p-5` straight onto the link.

            It also matters more here than anywhere: a series is the card
            most likely to be mistaken for one of the eight single classes
            it replaced, and the hue is what makes a mixed feed scannable by
            subject. Same `rule` variant, same `card-body` padding hook, so
            all three cards now respond to `.list-compact` identically.
      */}
      <DomainArtwork verticalKey={sample.verticalKey} verticalLabel={verticalLabel} rule />
      <div className="card-body p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="eyebrow">{verticalLabel}, {series.cadence} series</p>
          <h3 className="mt-1 break-words font-bold leading-snug transition group-hover:text-primary">
            {series.title}
          </h3>
        </div>

        {/* Neither green nor a pill — a price is not a status and it should
            not be chip-shaped on the free card only. See SessionCard. */}
        <span className="shrink-0 text-content font-bold">
          {series.pricePaise === 0 ? "Free" : `${rupees(series.pricePaise)} / class`}
        </span>
      </div>

      {/* Same place as on `SessionCard`: directly under the title. */}
      {partnerId && partner && <PartnerLine partner={partner} id={partnerId} className="mt-1.5" />}

      {/* Content, not metadata: when the next class runs is half the
          decision. */}
      {series.nextAt ? (
        <div className="mt-2 text-content">
          <SessionTime utc={series.nextAt} canonicalTz={sample.timezone} />
        </div>
      ) : (
        <p className="mt-2 text-content text-muted-foreground">No upcoming class in this series right now.</p>
      )}

      {/* Says WHICH class it measures, because "3 of 8 classes remaining"
          sits right below it and "6 of 10 joined" alone reads as the series. */}
      {nextRecruiting && (
        <SeatFill
          className="mt-2.5"
          enrolled={sample.enrolledCount}
          capacity={sample.capacity}
          floor={sample.floorLearners}
          meetsFloor={sample.meetsFloor}
          label={`${sample.enrolledCount} of ${sample.capacity} joined the next class`}
        />
      )}

      {/*
        ⚠️  SPLIT, BECAUSE ONE OF THESE THREE IS THE REASON THE CARD EXISTS.

            "3 of 8 classes remaining" is what a collapsed series is FOR —
            this component's own doc says "the cadence and the next date are
            the story". It was the first clause of a 12px grey line whose
            other two clauses are the duration and the delivery mode, so the
            story and the footnotes were set identically.
      */}
      <p className="mt-2 text-content">
        {series.remaining} of {series.occurrences} classes remaining
      </p>
      {/* Spaced, not "60 min · video" (9 Oct), and the mode as a word, as on
          `SessionCard`. */}
      <p className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
        <span>{sample.durationMinutes} min</span>
        <span>{MODE_LABEL[sample.mode] ?? sample.mode}</span>
      </p>
      {/* The floor tick on the bar needs its words, as on `SessionCard`. */}
      {nextRecruiting && !sample.meetsFloor && (
        <p className="mt-2 text-xs text-urgent">
          The next class needs {sample.floorLearners - sample.enrolledCount} more to run.
        </p>
      )}
      {/* `card-affordance`: hidden below `sm` inside `.list-compact`. */}
      <p className="card-affordance mt-3 flex items-center gap-1 text-xs font-medium text-primary">
        Open series
        <ArrowRight aria-hidden className="h-3.5 w-3.5 shrink-0" />
      </p>
      </div>
    </Link>
  );
}
