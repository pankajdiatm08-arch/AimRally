import type { ReactNode } from "react";
import Link from "next/link";
import SessionTime from "@/components/common/SessionTime";
import DomainArtwork, { domainStyle, inferDomainFamily } from "@/components/discovery/DomainArtwork";
import { classState, CLASS_STATE_LABEL } from "@/lib/sessions/classState";
import type { SessionSummary } from "@/lib/db";
import type { CardParts } from "@/lib/sessions/cardParts";
import PartnerLine, { type CardPartner } from "./PartnerLine";
import PartsStrip from "./PartsStrip";
import SeatFill from "./SeatFill";

/** Display only. Money arrives as integer paise and is never calculated with. */
export function rupees(paise: number): string {
  return `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

/**
 * One session in a feed. The complete card is one link, with cover art,
 * hover/focus elevation and an explicit CTA so clickability is visible rather
 * than merely technically present.
 */
/**
 * ⚠️  STATE IS CARRIED BY A WORD FIRST, COLOUR SECOND.
 *
 *     A tint alone excludes roughly one man in twelve, and "live now" versus
 *     "finished" is not a decorative distinction. So each state contributes a
 *     labelled badge AND a border/wash — the badge is the information, the
 *     colour makes it findable at a glance in a long feed.
 */
/**
 * ⚠️  THIS USED TO RE-DERIVE THE STATE ITSELF, AND HAD NO `cancelled` BRANCH
 *     AT ALL.
 *
 *     The ladder was: live → completed → seatsLeft<=0 → !meetsFloor →
 *     upcoming. A CANCELLED class matched none of the first three and fell
 *     through to `!meetsFloor`, so it rendered:
 *
 *         CANCELLED: BHU entrance clinic
 *         NEEDS LEARNERS · 0 joined · 10 seats left
 *         Needs 2 more to run.                        Open →
 *
 *     Reported from the screenshot set. A mentor no-show did the same, and a
 *     FINISHED class still printed "7 seats left" because the capacity line
 *     below was outside the state check entirely.
 *
 *     This is the exact failure `classState` was written to end — "a card, a
 *     page and a search facet that each decide separately will disagree the
 *     same way" — and the card was the surface still deciding separately.
 *     It now CONSUMES `classState` and adds only presentation.
 *
 *     `live` stays a card-level concern on purpose: it is a room being open,
 *     which is a different fact from the class having started, and
 *     `classState` deliberately refuses to conflate the two.
 */
type CardState = {
  key: "live" | "cancelled" | "did_not_run" | "completed" | "in_progress" | "full" | "needs" | "upcoming";
  label: string;
  badge: string;
  frame: string;
  /** Terminal or under way: seats and recruitment must not be shown. */
  recruiting: boolean;
};

function stateOf(session: SessionSummary): CardState {
  const state = classState({
    scheduledAt: session.scheduledAt,
    durationMinutes: session.durationMinutes,
    status: session.status,
    seatsLeft: session.seatsLeft,
  });

  if (state === "cancelled") {
    return {
      key: "cancelled",
      label: CLASS_STATE_LABEL.cancelled,
      badge: "border-border bg-muted text-muted-foreground",
      // Recedes like `completed` — by surface, never by fading text (8 Oct).
      // A called-off class is not an alarm, so no red frame either.
      frame: "border-border bg-muted/60 [background-image:none]",
      recruiting: false,
    };
  }

  /*
   * ⚠️  BEFORE `completed`, AND VISUALLY DISTINCT FROM IT.
   *
   *     A no-show was rendering as "Finished" — the sales copy was gone
   *     but the card still claimed a successful delivery. Amber rather
   *     than muted grey: unlike a finished class, this one probably owes
   *     somebody a refund, so it should not recede.
   */
  if (state === "did_not_run") {
    return {
      key: "did_not_run",
      label: CLASS_STATE_LABEL.did_not_run,
      badge: "border-urgent/40 bg-urgent/10 text-urgent",
      frame: "border-urgent/30",
      recruiting: false,
    };
  }

  if (state === "completed") {
    return {
      key: "completed",
      label: "Finished",
      badge: "border-border bg-muted text-muted-foreground",
      // Recedes by SURFACE, not by fading its text (8 Oct, the owner's
      // "faded" complaint): a neutral grey card with no domain wash, so it
      // reads as finished at a glance and every word stays fully legible.
      frame: "border-border bg-muted/60 [background-image:none]",
      recruiting: false,
    };
  }

  // A room that is open. Only meaningful while the class is not terminal,
  // which the two branches above have now established.
  // A stale live status must not advertise a future class as joinable. The
  // schedule is the authority for whether "now" has actually arrived.
  if (session.status === "live" && Date.parse(session.scheduledAt) <= Date.now()) {
    return {
      key: "live",
      label: "Live now",
      // SOLID red with white text (8 Oct, design-system brief): "now" is the
      // one state that should outshout everything on the card. 6.48:1.
      badge: "border-destructive bg-destructive text-destructive-foreground",
      // Deliberately the loudest frame in the feed: a class in progress is
      // the only card where a second's delay actually costs the learner.
      frame: "border-destructive/40 ring-1 ring-destructive/20",
      recruiting: false,
    };
  }

  if (state === "in_progress") {
    return {
      key: "in_progress",
      label: CLASS_STATE_LABEL.in_progress,
      badge: "border-primary/30 bg-primary/10 text-primary",
      frame: "border-primary/30",
      // Under way: "needs 2 more to run" is false, and seats are answered by
      // the late-join window rather than by capacity.
      recruiting: false,
    };
  }

  if (state === "full") {
    return {
      key: "full",
      label: CLASS_STATE_LABEL.full,
      badge: "border-border bg-muted text-muted-foreground",
      frame: "border-border",
      recruiting: true,
    };
  }

  if (!session.meetsFloor) {
    return {
      key: "needs",
      label: "Needs learners",
      badge: "border-urgent/30 bg-urgent/10 text-urgent",
      frame: "border-urgent/30",
      recruiting: true,
    };
  }

  return { key: "upcoming", label: "Upcoming", badge: "", frame: "border-border", recruiting: true };
}

/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  ⚠️  BADGE BUDGET: TWO. THE ORDER, AND WHY IT IS THAT ORDER.
 * ═══════════════════════════════════════════════════════════════════════════
 *
 *  Reviews measured cards carrying five or more competing chips. On THIS
 *  card the candidates are three, and the fourth was the price pill (see
 *  below, where `Free` stops being a pill). Ranked:
 *
 *   1. ENROLMENT — `You're in`. The only badge on the card that is about
 *      the VIEWER rather than about the class, and it changes what the card
 *      is FOR: a seat you hold is something to attend, not something to
 *      evaluate. It is also rare, which is most of why it is worth a chip.
 *
 *   2. STATE — `Live now`, `Needs learners`, `Full`, `In progress`,
 *      `Did not run`, `Finished`, `Cancelled`. Urgency or a blocker, and
 *      `stateOf` guarantees at most ONE of them is ever true. Below
 *      enrolment because it is a fact about availability, and knowing you
 *      already hold a seat answers the availability question first.
 *
 *   3. TRACK — the category. Last, because it is true of every card in the
 *      grid: a reason that appears everywhere has stopped being a reason.
 *      It is also the only one of the three with a second carrier already
 *      on the card, the 6px hue rule at the top.
 *
 *  ⚠️  THE TRACK LOSES ITS CHIP, IT DOES NOT LOSE ITS WORDS. When the budget
 *      is spent it moves to the metadata line, and that is not a
 *      formality. The hue rule is `aria-hidden`, and `domainHue` separates
 *      siblings by as little as 10° — BPSC and SSC are two shades of the
 *      same amber. Colour alone already "excludes roughly one man in
 *      twelve" by this file's own reasoning at the top; colour alone at 10°
 *      of separation excludes nearly everyone. So the rule is a scanning
 *      aid for the track, never the statement of it.
 *
 *  Two and not three: with `Free` demoted to plain text there are exactly
 *  three candidates, so a budget of three would cap nothing and this would
 *  be a comment pretending to be a rule.
 */
const BADGE_BUDGET = 2;

/** How a person says the delivery mode — the card used to print the enum. */
export const MODE_LABEL: Record<SessionSummary["mode"], string> = { video: "Video", audio: "Audio", text: "Text" };

export default function SessionCard({
  session,
  verticalLabel,
  youAreIn = false,
  partner = null,
  parts = null,
}: {
  session: SessionSummary;
  verticalLabel: string;
  /**
   * Where a multi-part class stands (`cardPartsFor`). Optional for the same
   * reason as `partner`: the card never queries, the page batches it.
   */
  parts?: CardParts | null;
  /**
   * The viewer holds a confirmed seat. Stated on the card because a
   * learner should never have to work out their own enrolment from
   * "6 joined · 4 seats left", which is a fact about other people.
   */
  youAreIn?: boolean;
  /**
   * Who teaches it, and their verified title — the credential is the main
   * reason to trust a class. Optional because `SessionSummary` carries only
   * `mentorId`: a caller that already holds the public projection passes
   * it, and the card never queries for it. Omit it where the page is
   * already about that partner (their profile, their own dashboard).
   */
  partner?: CardPartner | null;
}) {
  const full = session.seatsLeft <= 0;
  const family = inferDomainFamily({ key: session.verticalKey, label: verticalLabel });
  const state = stateOf(session);
  // Keyed by the session: a class is rendered once per grid, and Live Track
  // uses its own prefix, so the id stays unique on a page showing both.
  // Keep this predicate server-safe. `PartnerLine` is a client component, so
  // its exported helper cannot be called while rendering this server card.
  const partnerId = partner && (partner.name || partner.verifiedTitle)
    ? `card-partner-${session.id}`
    : undefined;

  // Highest priority first — see BADGE_BUDGET above.
  const badges: ReactNode[] = [];
  if (youAreIn) {
    badges.push(
      /* Green here means "you", not "available" — the class state below
         carries availability. */
      <span
        key="enrolled"
        className="badge-label inline-flex items-center gap-1 rounded-full border border-success/30 bg-success/10 px-2 py-0.5 text-success"
      >
        You&rsquo;re in
      </span>
    );
  }
  if (state.badge) {
    badges.push(
      /* The state in words. `live` also pulses, but never colour alone.
         `badge-label`, not 10px bold capitals tracked out: that combination
         is the tell globals.css retired from every chip. */
      <span
        key="state"
        className={`badge-label inline-flex items-center gap-1 rounded-full border px-2 py-0.5 ${state.badge}`}
      >
        {state.key === "live" && (
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-destructive-foreground motion-safe:animate-pulse" aria-hidden />
        )}
        {state.label}
      </span>
    );
  }
  const trackKeepsItsChip = badges.length < BADGE_BUDGET;
  const shown = badges.slice(0, BADGE_BUDGET);

  const showBar = state.recruiting && session.capacity > 0;

  return (
    <Link
      href={`/sessions/${session.id}`}
      /*
        Same family the artwork below resolves, so the card body and its
        header share one hue rather than the wash fighting the gradient.
        See `.card-interactive` in globals.css. The inline style adds the
        per-vertical shift, so BPSC and Bank PO no longer render identically.
      */
      data-domain={family}
      data-state={state.key}
      style={domainStyle(family, session.verticalKey)}
      className={`card-interactive group overflow-hidden ${state.frame}`}
      aria-label={`${session.title}. ${state.label}.${youAreIn ? " You are in this class." : ""} Open class`}
      /* The `aria-label` replaces the card's text as its name, so the
         partner would be silent without this. A description rather than
         more label: `probe-personalization-gate` parses the label's shape. */
      aria-describedby={partnerId}
    >
      {/* `rule`: a 6px hue bar. A scanning aid for the track, never the
          statement of it — the track is always named in words below, as a
          chip or, once the badge budget is spent, on the metadata line. */}
      <DomainArtwork verticalKey={session.verticalKey} verticalLabel={verticalLabel} rule />
      {/* `card-body`: the padding hook `.list-compact` tightens below `sm`. */}
      <div className="card-body p-5">
        {/* Never empty: the track holds the row whenever the budget is
            not spent, and the budget can only be spent by a badge. */}
        <div className="flex flex-wrap items-center gap-1.5">
          {trackKeepsItsChip && <p className="eyebrow">{verticalLabel}</p>}
          {shown}
        </div>

        {/*
          ⚠️  THE PERSON FIRST (8 Oct, the design-system brief and the outside
              review of it). Who teaches — face, seal, credential — is the
              trust decision this product exists to make easy, so it now
              leads the card instead of following the title. It wraps rather
              than clamps — see PartnerLine.
        */}
        {partnerId && partner && <PartnerLine partner={partner} id={partnerId} className="mt-2.5" />}

        {/* `line-clamp-2`: a long title must not be able to push the time
            and the seats off a 360px card. `break-words` stays for the
            single unbroken token case. */}
        <h3 className="card-title mt-2 line-clamp-2 break-words transition group-hover:text-primary">
          {session.title}
        </h3>

        {/* Content, not metadata: when a class runs is half the decision. */}
        <div className="mt-1.5 text-content">
          <SessionTime utc={session.scheduledAt} canonicalTz={session.timezone} />
        </div>

        {/*
          ⚠️  CAPACITY IS ONLY A FACT WHILE YOU CAN STILL BUY A SEAT.
              "7 seats left" on a finished class, and "10 seats left · needs
              2 more to run" on a CANCELLED one, were both live defects. Past
              tense for anything terminal; seats only while recruiting.
        */}
        {/*
          ⚠️  THE POOL FILLING IS THE PRODUCT. IT WAS 12px OF GREY TEXT.

              A group forming is the one thing here that no course
              marketplace can show, and on the card where a learner
              actually decides it read as a footnote — quieter than a
              decorative circle above it. The pool page has had a proper
              progress view all along; the card, where it matters most,
              had a number.

              Rendered only while RECRUITING, for the reason the note
              above gives: a bar filling towards a threshold on a finished
              or cancelled class describes something that can no longer
              happen. `aria-hidden` on the bar itself because the count
              BESIDE it says the same thing in words — a screen reader
              should hear it once, not twice.
        */}
        {/*
          ⚠️  THE COUNT IS CONTENT AND IT WAS FILED AS METADATA.

              "6 of 10 joined" used to be the first clause of a 12px grey
              line that ran "…· 60 min · video · 4 seats left", so the pool
              filling — the mechanic this product is built on — was set at
              the same size and colour as the delivery mode, inside the
              same sentence. Nothing in the typography said which half
              mattered.

              Moved beside the bar it describes, at 15px: the two halves of
              one fact now sit together, the metadata line below drops to
              the three things that genuinely are metadata, and the card
              gets SHORTER rather than taller — at 360px that sentence was
              wrapping to two lines and now does not.

              The bar itself is `SeatFill`, shared with the series and Live
              Track cards so the three cannot describe one class three ways.
              Below its floor it also carries a tick at the floor, so "needs
              2 more to run" is visible on the bar and not only in the
              sentence further down.
        */}
        {/* The parts, above the seats: how far through the class is matters
            more to a late joiner than who else is in it. Not on a class that
            was called off — its parts will never run. */}
        {parts && state.key !== "cancelled" && state.key !== "did_not_run" && (
          <PartsStrip parts={parts} className="mt-2.5" />
        )}

        {showBar && (
          <SeatFill
            className="mt-2.5"
            enrolled={session.enrolledCount}
            capacity={session.capacity}
            floor={session.floorLearners}
            meetsFloor={session.meetsFloor}
          />
        )}

        {/*
          True metadata: duration, delivery mode, and the remainder. 12px is
          right for these — they qualify the decision, they are not it. The
          track joins them when it has lost its chip to the badge budget,
          which keeps it as real, selectable text rather than a 6px colour.
        */}
        {/* Separate items with space, not a run of "·" (8 Oct review: the
            dotted metadata sentence is a generated-interface tell). The
            delivery mode is a word a person reads ("Video"), not the enum. */}
        <p className="mt-2 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
          {[
            !trackKeepsItsChip ? verticalLabel : null,
            !showBar
              ? state.recruiting
                ? `${session.enrolledCount} of ${session.capacity} joined`
                : `${session.enrolledCount} ${session.enrolledCount === 1 ? "learner" : "learners"}`
              : null,
            `${session.durationMinutes} min`,
            MODE_LABEL[session.mode] ?? session.mode,
            state.recruiting ? (full ? "Full" : `${session.seatsLeft} seats left`) : null,
          ]
            .filter(Boolean)
            .map((item) => <span key={item as string}>{item}</span>)}
        </p>

        {/* Said by the seat row itself now ("N more needed to run", beside the
            dashed seats); repeated here only when there is no seat row. */}
        {state.recruiting && !session.meetsFloor && !showBar && (
          <p className="mt-2 text-xs text-urgent">
            Needs {session.floorLearners - session.enrolledCount} more to run.
          </p>
        )}
        {/*
          ⚠️  NOT A BUTTON. IT WAS ONE, ON EVERY CARD, AND THAT WAS THE PROBLEM.

              This was a solid primary `<span>` reading "View class →" inside a
              card that is ALREADY a single `<Link>` with an aria-label. So:

              · it was a fake affordance — button-shaped, not a button;
              · a solid primary control repeated on twenty cards destroys
                hierarchy, and primary emphasis should be reserved for actions
                that actually commit something (Pay, Reserve, Join);
              · it cost a border-top plus ~45px on every card, pushing real
                information below the fold on a phone.

              The original concern was sound — "clickability should be visible
              rather than merely technically present" — so it is kept, as an
              affordance rather than a competing CTA, turning primary with the
              card's own hover/focus. The title does the same.
              `.card-interactive` still supplies the elevation.

          ⚠️  8 Oct: THE PRICE SITS HERE, BESIDE THE ACTION, and the arrow is
              gone. "The price sits beside Join, which is where someone
              deciding looks" (the design-system brief) — so the foot is price
              left, what a tap does right. Still NOT a "Join" button: the card
              opens the class page, where joining and paying happen, and a
              Join label would promise something this tap does not do. No
              arrow either: the label says what happens (the brief's rule).

          ⚠️  NEUTRAL, NOT `success`, AND NOT A PILL. A PRICE IS NOT A STATUS:
              green means "you're in" on this same card, and "Free" in a chip
              made the same slot read as a status on a free class and as
              information on a paid one. `.amount` whatever it says.
        */}
        <div className="mt-3 flex items-center justify-between gap-3 border-t border-border/70 pt-3">
          <span className="amount text-base font-bold">
            {session.free ? "Free" : rupees(session.pricePaise)}
          </span>
          {/* `card-affordance`: hidden below `sm` inside `.list-compact`,
              where there is no hover for it to respond to — the price stays. */}
          <span className="card-affordance text-xs font-semibold text-muted-foreground transition group-hover:text-primary group-hover:underline group-focus-visible:text-primary">
            {state.key === "completed"
              ? "See what happened"
              // Not "Open →" on something that was called off — that is the
              // sales verb, and there is nothing to open into.
              : state.key === "cancelled"
                ? "Why it was called off"
                : state.key === "did_not_run"
                  ? "What happens about this"
                  // "Open" on a FULL card reads as availability rather than
                  // as "open the details". Reported from the screenshot set.
                  : "View class"}
          </span>
        </div>
      </div>
    </Link>
  );
}
