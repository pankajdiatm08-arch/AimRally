import type { ReactNode } from "react";

/**
 * The seat-fill row every class-shaped card shares: seats (or, for a big
 * class, a bar), and the count beside it in words.
 *
 * ⚠️  ONE COMPONENT BECAUSE THE CARDS DISAGREED. On one Discover screen the
 *     Join-now card had a bar and no partner, the Live Track card had a
 *     partner and no bar, and the series card had neither, so the same class
 *     was described three ways. Every class-shaped card draws its fill here.
 *     The pool card keeps its own: a pool opens on `poolGate`, which is not
 *     a seat count.
 *
 * ⚠️  SEATS, NOT A BAR, WHEN THEY CAN BE COUNTED (8 Oct 2026, the owner's
 *     design-system brief). People come in whole numbers: a smooth bar
 *     suggests 2.4 learners, separate seats show exactly who is in and who is
 *     missing, with the minimum drawn into the row. Above `MAX_SEATS` a row
 *     of slivers says less than a bar, so a big class keeps the bar.
 *
 *     Filled seats are MARIGOLD while the class is still forming and turn
 *     GREEN once it has its minimum — the same rule the bar's colour always
 *     followed, now in the colours that mean "forming" and "confirmed".
 *     Marigold measures 2.15:1 on white, under the 3:1 WCAG 1.4.11 asks of a
 *     meaningful graphic, so every filled seat carries a `forming-deep` edge
 *     (5.8:1); the empty seat's `--input` edge is 3.8:1.
 *
 * `aria-hidden` on the graphic because the count beside it says the same
 * thing in words — a screen reader should hear it once, not twice.
 *
 * ⚠️  12, NOT 20 (measured 9 Oct 2026, after two outside reviews). The seats
 *     do not wrap — they share one row and shrink (6.4px to 24px, 3px gaps).
 *     On a 360px phone card the row gets ~184px beside "2 of 12 joined": 12
 *     seats are ~12.6px each and can be counted at a glance; 20 are ~6.4px,
 *     a comb nobody can count. 12 is also the common class size, so the
 *     usual class keeps its seats and a webinar or institution class gets
 *     the bar with the minimum marked on it.
 */
export const MAX_SEATS = 12;

export default function SeatFill({
  enrolled,
  capacity,
  floor,
  meetsFloor,
  label,
  size = "sm",
  className = "",
}: {
  enrolled: number;
  capacity: number;
  /** `lg` is the pool page's hero row: few seats, each big enough to count. */
  size?: "sm" | "lg";
  /** Learners needed for the class to run. Omit when the caller does not have it. */
  floor?: number;
  /**
   * From the server, never re-derived from the count: the graphic shows the
   * distance, it does not decide whether the class runs. Omit when unknown
   * and the fill shows only as forming.
   */
  meetsFloor?: boolean;
  /** The words beside the seats. Defaults to "N of M joined". */
  label?: ReactNode;
  className?: string;
}) {
  if (capacity <= 0) return null;
  const percent = (n: number) => Math.min(100, Math.max(0, Math.round((n / capacity) * 100)));
  const confirmed = meetsFloor === true;
  // The minimum. For the SEAT row it may equal capacity (a pool's whole row
  // is its minimum, so every empty seat is a needed one); the BAR's tick
  // below still skips the row's own end.
  const floorKnown = floor !== undefined && floor > 0 && floor <= capacity;

  /*
   * ⚠️  THE DASHED SEATS SAY WHAT THEY ARE (owner, 9 Oct: "why yellow, 0 of
   *     15?"). Three dashed marigold seats beside "0 of 15 joined" was a
   *     puzzle — the minimum was drawn but never named. So the default label
   *     says it right there, with a dashed swatch as its legend: "3 needed to
   *     run". A caller that passes its own label (a pool says "N committed")
   *     words its own gap and is left alone.
   */
  const stillNeeded = floorKnown && !confirmed ? Math.max(0, floor! - Math.max(0, enrolled)) : 0;
  const words = (
    <span className="text-content shrink-0 font-medium">
      {label ?? `${enrolled} of ${capacity} joined`}
      {label === undefined && stillNeeded > 0 && (
        <span className="mt-0.5 flex items-center gap-1.5 text-xs font-semibold text-forming-deep">
          <span aria-hidden className="inline-block h-3 w-3 rounded-full border border-dashed border-forming-deep bg-forming-tint" />
          {stillNeeded} more needed to run
        </span>
      )}
    </span>
  );

  if (capacity <= MAX_SEATS) {
    const taken = Math.min(Math.max(0, enrolled), capacity);
    const lg = size === "lg";
    /*
     * ⚠️  THE ROW'S FLOOR IS WHAT ITS SEATS NEED (outside review, 12 Oct: "1 of
     *     12 joined" ran over the last seats). A fixed 6rem floor was less than
     *     twelve seats at their own minimum, so on a narrow card `flex-wrap`
     *     saw room for the words beside a row that then overflowed under them.
     *     With the floor computed from the seat count, the words drop to their
     *     own line instead.
     */
    const rowFloor = lg
      ? `calc(${capacity} * 1rem + ${capacity - 1} * 0.5rem)`
      : `calc(${capacity} * 0.625rem + ${capacity - 1} * 3px)`;
    return (
      <div className={`flex flex-wrap items-center gap-x-3 gap-y-1.5 ${className}`} data-seats={capacity}>
        <div aria-hidden className={`flex flex-1 items-center ${lg ? "gap-2" : "gap-[3px]"}`} style={{ minWidth: rowFloor }}>
          {Array.from({ length: capacity }, (_, i) => {
            const on = i < taken;
            /*
             * ⚠️  THE MINIMUM IS THE SEATS, NOT A LINE BETWEEN THEM (8 Oct,
             *     owner: "if the class has not started, do we need the cursor
             *     here?"). An unlabelled 2px bar after seat N read exactly like
             *     a text cursor. Instead, the empty seats that must still fill
             *     for the class to run have a DASHED marigold edge — "these
             *     are needed" — and the rest a plain one. The words beside
             *     and below the row ("Needs 2 more to run") say it in text.
             */
            const needed = !on && floorKnown && !confirmed && i < floor!;
            return (
              <span
                key={i}
                data-needed={needed ? "" : undefined}
                // 9 Oct spec: seats are FULLY ROUND — people are dots, parts
                // are a numbered path, so the two can never be read as each
                // other. `aspect-square` keeps a circle as the row shrinks.
                className={`relative aspect-square flex-1 rounded-full ${
                  lg ? "min-w-[1rem] max-w-[2.75rem] border-2" : "min-w-[0.625rem] max-w-[1rem] border"
                } ${
                  on
                    ? confirmed
                      ? "border-success bg-success"
                      : "border-forming-deep bg-forming"
                    : needed
                      ? "border-dashed border-forming-deep bg-forming-tint"
                      : "border-input bg-card"
                }`}
              />
            );
          })}
        </div>
        {words}
      </div>
    );
  }

  const floorAt = meetsFloor === false && floorKnown && floor! < capacity ? percent(floor!) : null;
  return (
    <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 ${className}`}>
      {/* `flex-wrap` plus a 6rem floor on the bar: at 320px the count drops
          to its own line rather than squeezing the bar to nothing. */}
      <div aria-hidden className="relative h-1.5 min-w-[6rem] flex-1 overflow-hidden rounded-full bg-muted">
        <div
          className={`h-full rounded-full transition-[width] ${confirmed ? "bg-success" : "bg-forming"}`}
          style={{ width: `${percent(enrolled)}%` }}
        />
        {floorAt !== null && (
          <span
            className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-primary"
            style={{ left: `${floorAt}%` }}
          />
        )}
      </div>
      {words}
    </div>
  );
}
