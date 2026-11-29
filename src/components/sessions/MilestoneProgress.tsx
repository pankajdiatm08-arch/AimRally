"use client";
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE MILESTONE BAR — WHAT THIS CLASS IS MADE OF, AND WHAT IT COSTS NOW
 * ═══════════════════════════════════════════════════════════════════════
 *  A class broken into parts (029) where a learner buys only the parts they
 *  need (119). This is the one place that shows the shape of the class and
 *  the price of joining from here, together.
 *
 *  ⚠️  A NUMBERED PATH SINCE 9 OCT 2026 (it was a bar of boxes whose width
 *      carried duration — see the note above `Step`). Colour says done /
 *      running / still to come — NOT one hue per part.
 *
 *  ⚠️  COLOUR IS NEVER THE ONLY SIGNAL. Done carries a tick and a "Done"
 *      chip, the running part a "Now" chip, and every step says its state to
 *      a screen reader ("Part 2, running now").
 *
 *  ⚠️  THE ACTION IS ON THE PATH, NOT BEHIND A PAGE. Each part still to come
 *      has its own "Include this part" box, with the total updating as you
 *      pick. But the money still needs ONE explicit confirmation: selecting
 *      is not paying, and a single tap must never create a charge.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import SessionTime from "@/components/common/SessionTime";
import { partsDisclosure, reconcileParts } from "@/lib/sessions/partsPricing";

export type Milestone = {
  id: string;
  title: string;
  sortOrder: number;
  pricePaise: number;
  durationMinutes: number;
  /** Derived from the class start plus the durations before it (119). */
  startsAt: string;
  endsAt: string;
};

type State = "done" | "now" | "ahead";

const rupees = (paise: number): string =>
  paise === 0 ? "Free" : `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

/**
 * ⚠️  MUTED GREEN = DONE, BRAND = RUNNING NOW, NEUTRAL = STILL TO COME.
 *
 *     AMBER WAS HERE AND IT WAS WRONG, for a reason specific to this
 *     product rather than to progress bars in general.
 *
 *     The note this replaces argued that amber reads as "not yet" and is
 *     what people expect from a progress bar. True in the abstract — and
 *     `--urgent` is already load-bearing here for something else.
 *     `notifications/tone.ts` states the rule outright: "`--urgent`
 *     (amber) means 'this expires'", and it is deliberately kept distinct
 *     from `--destructive`. The same amber marks money held, a pool about
 *     to expire, and a class short of learners.
 *
 *     So an ORDINARY future part was painted in the product's
 *     needs-attention colour, on a bar where most segments are ordinary
 *     future parts. Flagged in an external review, and the cost is not
 *     cosmetic: a token that means "act now" in six places and "nothing to
 *     do" in the seventh stops meaning anything, which is exactly the
 *     notification-fatigue argument `tone.ts` makes.
 *
 *     The current part now has the only saturated colour on the bar, which
 *     is what should draw the eye. `done` is muted green rather than full:
 *     finished work should reassure, not compete with what is happening.
 *
 * ⚠️  COLOUR IS STILL NEVER ALONE. Each segment carries its state in text and
 *     in `aria-label`, finished parts are labelled "finished" and collapsed
 *     behind a count, and `title` puts the name and price under the cursor
 *     on hover. A red/green-blind learner loses nothing.
 *
 *     (This note used to say finished parts were "struck through", which
 *     contradicted the rule 200 lines below: strikethrough reads as
 *     CANCELLED, not completed, and was deliberately removed. A comment
 *     describing behaviour the file no longer has is worse than none —
 *     somebody re-adds it in good faith.)
 */
const TONE: Record<State, { bar: string; chip: string; label: string }> = {
  done: {
    bar: "bg-success/70",
    chip: "border-success/30 bg-success/10 text-success",
    label: "finished",
  },
  now: {
    bar: "bg-primary",
    chip: "border-primary/30 bg-accent text-accent-foreground",
    label: "running now",
  },
  ahead: {
    // Neutral, not amber. Nothing is owed on a part that has not started.
    //
    // ⚠️  OUTLINED, NOT A PALE FILL. This was `bg-secondary` on a white card —
    //     1.2:1 — so every upcoming part, each a clickable button, rendered
    //     as a near-invisible grey slab that read as empty or disabled, and
    //     the legend swatch beside "still to come" all but vanished. An
    //     outline at `border-input` (≥3:1, WCAG 1.4.11) keeps it neutral and
    //     visibly "not yet", against the solid done/now segments. NEVER
    //     dashed: a dashed edge means "a seat still needed to run" (SeatFill).
    bar: "border-2 border-input bg-card",
    chip: "border-border bg-muted text-muted-foreground",
    label: "still to come",
  },
};

export default function MilestoneProgress({
  sessionId, milestones, canonicalTz, wholePricePaise, joinable, alreadyIn, windowOpen, windowClosesAt,
  nowIso,
}: {
  sessionId: string;
  milestones: Milestone[];
  canonicalTz: string;
  /**
   * The instant the SERVER rendered at. Required, not optional with a
   * `Date.now()` default — a default would silently reintroduce the
   * hydration mismatch at any call site that forgot it, which is the whole
   * defect. See the note beside `now` below.
   */
  nowIso: string;
  /** The sticker price of the whole class, so the parts can be reconciled to it. */
  wholePricePaise: number;
  /** False for the mentor, a signed-out visitor, or when the feature is off. */
  joinable: boolean;
  alreadyIn: boolean;
  windowOpen: boolean;
  windowClosesAt: string | null;
}) {
  const router = useRouter();
  /** Finished parts stay in the product, collapsed — never scrolled, never struck out. */
  const [showDone, setShowDone] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [quoted, setQuoted] = useState<{ amountPaise: number; parts: number } | null>(null);

  /**
   * ⚠️  THE SERVER'S CLOCK FOR THE FIRST RENDER, THE BROWSER'S AFTERWARDS.
   *
   *     This was `const now = Date.now()` in the body of a CLIENT component.
   *     The server renders at T1 and the browser hydrates at T2, so whenever
   *     a part boundary falls between them the two disagree — and `stateOf`
   *     does not merely change a label, it feeds `title`, `aria-label`, the
   *     segment colour and which parts land in `selectable` vs `doneList`.
   *     React reports that as "some attributes of the server rendered HTML
   *     didn't match the client properties" and, in its own words, **"This
   *     won't be patched up"**: the server's value is kept and the browser's
   *     is discarded, so the bar can sit there describing a part as still to
   *     come when it has started.
   *
   *     Rare by nature — the seeded parts are 40 minutes long, so the window
   *     is a second or so in every 2400 — which is exactly why it showed up
   *     as an intermittent 1-3% of screenshots and resisted being reproduced
   *     on demand. Cheap to hit in principle, impossible to schedule.
   *
   *     `nowIso` comes from the server render, so the first client render is
   *     identical to the HTML by construction. The interval then takes over,
   *     which is a post-hydration update and legitimate — the bar SHOULD
   *     advance while somebody is looking at it, and before this it only
   *     ever advanced if they reloaded.
   */
  const [now, setNow] = useState(() => Date.parse(nowIso));
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const stateOf = (m: Milestone): State =>
    Date.parse(m.endsAt) <= now ? "done" : Date.parse(m.startsAt) <= now ? "now" : "ahead";

  const totalMinutes = useMemo(
    () => milestones.reduce((sum, m) => sum + m.durationMinutes, 0) || 1,
    [milestones]
  );

  const selectable = milestones.filter((m) => stateOf(m) !== "done");
  const doneList = milestones.filter((m) => stateOf(m) === "done");
  const pickedTotal = milestones
    .filter((m) => picked.includes(m.id))
    .reduce((sum, m) => sum + m.pricePaise, 0);

  // The default offer is "everything still to come", which is what somebody
  // arriving part-way through almost always wants.
  const remaining = selectable.reduce((sum, m) => sum + m.pricePaise, 0);
  const effective = picked.length > 0 ? pickedTotal : remaining;
  const effectiveCount = picked.length > 0 ? picked.length : selectable.length;

  /*
   * ⚠️  THE PARTS AND THE WHOLE ARE COMPARED OVER ALL PARTS, NOT `selectable`.
   *
   *     This is a fact about how the class is priced, not about what is left
   *     to buy from here. Reconciling against `remaining` would make the
   *     sentence change every time a part finished, and would quietly claim a
   *     "saving" that is really just the parts already gone.
   */
  const reconciliation = useMemo(
    () => reconcileParts(wholePricePaise, milestones.map((m) => m.pricePaise)),
    [wholePricePaise, milestones]
  );
  const disclosure = partsDisclosure(reconciliation);

  function toggle(m: Milestone) {
    if (stateOf(m) === "done") return;
    setPicked((prev) => prev.includes(m.id) ? prev.filter((x) => x !== m.id) : [...prev, m.id]);
  }

  async function requestToJoin() {
    setBusy(true);
    setError(null);
    try {
      // Sending ids when the learner chose some, and asking for "whatever is
      // left" when they did not — the server prices both, and never takes an
      // amount from the client.
      const res = picked.length > 0
        ? await fetch(`/api/sessions/${sessionId}/milestones/quote`, {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ milestoneIds: picked }),
          })
        : await fetch(`/api/sessions/${sessionId}/milestones/quote`, {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ remaining: true }),
          });
      const json = await res.json();
      if (!json.ok) {
        setError(json.error?.message ?? "Could not price that selection.");
        return;
      }
      setQuoted({ amountPaise: json.data.amountPaise, parts: json.data.parts });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  if (milestones.length === 0) return null;

  const doneCount = doneList.length;
  const numberOf = (m: Milestone) => milestones.indexOf(m) + 1;

  /*
   * ⚠️  PARTS ARE A PATH, SEATS ARE A GROUP (9 Oct 2026, two outside
   *     reviews). The timeline used to be a row of rounded boxes, dashed for
   *     "still to come" — the same shape and the same dash as the seat row,
   *     where a dashed box means "a seat still needed to run". On one page a
   *     learner read lessons as people. Seats stay separate boxes because
   *     people arrive in no order; parts are a NUMBERED PATH JOINED BY A LINE
   *     because lessons happen one after another. No dashes here, ever.
   *
   * ⚠️  ONE LISTING. The path IS the list of parts — title, time, length and
   *     price on each step — so the page no longer shows the parts as a bar,
   *     then as two text lists, then again in a collapsed "All parts as a
   *     list". Finished parts collapse behind one toggle (never struck out:
   *     strikethrough reads as cancelled, and a taught part happened).
   *     Width no longer carries duration; the minutes are written on the step.
   */
  const Step = ({ m, last }: { m: Milestone; last: boolean }) => {
    const state = stateOf(m);
    const n = numberOf(m);
    return (
      <li className="relative flex gap-3 pb-4 last:pb-0" data-part-state={state}>
        {/* The line to the next step: green once this part has run. */}
        {!last && (
          <span aria-hidden className={`absolute left-4 top-9 -bottom-0 w-0.5 -translate-x-1/2 ${state === "done" ? "bg-success" : "bg-border"}`} />
        )}
        <span
          aria-hidden
          className={`relative z-[1] flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold ${
            state === "done"
              ? "bg-success text-success-foreground"
              : state === "now"
                ? "bg-primary text-primary-foreground ring-4 ring-accent"
                : "border-2 border-input bg-card text-foreground"
          }`}
        >
          {state === "done" ? (
            <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M3.5 8.5l3 3 6-7" /></svg>
          ) : n}
        </span>
        <div className="min-w-0 flex-1 pt-0.5">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="sr-only">Part {n}, {TONE[state].label}: </span>
            <span className="font-semibold text-foreground">{m.title}</span>
            {state === "now" && <span className="chip-brand">Now</span>}
            {state === "done" && <span className="chip border-success/30 bg-success/10 text-success">Done</span>}
          </p>
          <div className="mt-0.5 text-sm">
            <SessionTime utc={m.startsAt} canonicalTz={canonicalTz} />
          </div>
          <p className="mt-0.5 flex flex-wrap gap-x-3 text-sm text-muted-foreground">
            <span>{m.durationMinutes} minutes</span>
            <span className="price text-foreground">{rupees(m.pricePaise)}</span>
          </p>
          {joinable && state !== "done" && !alreadyIn && (
            <label className="mt-1 inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm font-semibold">
              <input
                type="checkbox"
                checked={picked.includes(m.id)}
                onChange={() => toggle(m)}
                className="h-5 w-5 rounded border-input accent-[hsl(var(--primary))]"
              />
              Include this part
            </label>
          )}
          {state === "done" && (
            /*
              ⚠️  "Nothing you pay covers it" WAS TOO ABSOLUTE AND TOO
                  PERMANENT. An accounting line about one part, which is what
                  it is.
            */
            <p className="mt-0.5 text-sm text-muted-foreground">Already taught, so not in your price.</p>
          )}
        </div>
      </li>
    );
  };

  return (
    <section aria-labelledby="milestone-heading" className="card mt-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 id="milestone-heading" className="text-base font-bold">What this class covers</h2>
        {/* Its OWN counter, so the only "of" on the page is no longer the
            seat count (which read as progress through the course). */}
        <p className="flex flex-wrap gap-x-3 text-sm">
          <span className="font-semibold text-foreground" data-parts-done={doneCount}>
            {doneCount} of {milestones.length} parts done
          </span>
          <span className="text-muted-foreground">{totalMinutes} minutes in all</span>
        </p>
      </div>

      {doneList.length > 0 && (
        <div className="mt-3">
          <button
            type="button"
            onClick={() => setShowDone((v) => !v)}
            aria-expanded={showDone}
            className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-primary underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1"
          >
            {showDone ? "Hide" : "Show"} {doneList.length} completed{" "}
            {doneList.length === 1 ? "part" : "parts"}
          </button>
        </div>
      )}

      <ol aria-label="Parts, in order" className="mt-3">
        {(showDone ? milestones : selectable).map((m, i, list) => (
          <Step key={m.id} m={m} last={i === list.length - 1} />
        ))}
      </ol>

      {/*
        ── The parts reconciled to the whole. ──

        ⚠️  SHOWN TO EVERYONE, NOT ONLY TO SOMEBODY ABOUT TO BUY. The person
            most likely to add the parts up is the one who arrived on a
            shared link and is still deciding — signed out, `joinable`
            false. Putting this inside the offer box would hide the
            explanation from exactly the reader the missing arithmetic
            loses. It is also not conditional on having picked anything:
            the gap exists whether or not a checkbox has been ticked.
      */}
      {disclosure && (
        <p className="mt-4 rounded-xl border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
          {disclosure}
        </p>
      )}

      {/* ── The offer and the single confirm. ── */}
      {joinable && !alreadyIn && selectable.length > 0 && (
        <div className="mt-4 rounded-xl border border-primary/20 bg-primary/5 p-3">
          <p className="text-sm font-bold">
            {rupees(effective)}{" "}
            <span className="font-semibold text-muted-foreground">
              for {effectiveCount} {effectiveCount === 1 ? "part" : "parts"}
              {picked.length === 0 && " still to come"}
            </span>
          </p>
          {windowOpen && windowClosesAt && (
            <p className="mt-1 text-xs text-muted-foreground">
              The Learning Partner has joining open until{" "}
              <SessionTime utc={windowClosesAt} canonicalTz={canonicalTz} />.
            </p>
          )}
          {!windowOpen && (
            <p className="mt-1 text-xs font-medium text-urgent">
              This class has started and joining is closed right now. The Learning
              Partner can open it.
            </p>
          )}

          {quoted ? (
            <p role="status" className="mt-3 text-sm font-semibold text-success">
              Held at {rupees(quoted.amountPaise)} for {quoted.parts}{" "}
              {quoted.parts === 1 ? "part" : "parts"}. Continue to payment to take your seat.
            </p>
          ) : (
            <button
              type="button"
              onClick={() => void requestToJoin()}
              disabled={busy || !windowOpen}
              className="btn-primary mt-3 inline-flex"
            >
              {busy ? "Pricing…" : `Request to join for ${rupees(effective)}`}
            </button>
          )}
          <p className="mt-2 text-xs text-muted-foreground">
            Selecting parts does not charge you. This holds the price; payment is
            the next step.
          </p>
          {error && (
            <p role="alert" className="mt-2 rounded-lg border border-destructive/30 bg-destructive/10 p-2 text-xs font-medium text-destructive">
              {error}
            </p>
          )}
        </div>
      )}

      {alreadyIn && (
        <p className="mt-3 text-xs font-medium text-success">
          You are in this class. Parts already finished are not charged again.
        </p>
      )}
    </section>
  );
}
