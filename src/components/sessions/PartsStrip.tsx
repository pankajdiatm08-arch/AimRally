import { cardPartsLabel, type CardParts } from "@/lib/sessions/cardParts";

/** Above this a row of segments is a comb, as with seats — a bar says more. */
const MAX_SEGMENTS = 12;

/**
 * A multi-part class on a card: one segment per part, then the words.
 *
 * ⚠️  FLAT SEGMENTS, NOT DOTS. Seats are round (people); parts are a path.
 *     On a card that carries both rows, a second row of circles would read
 *     as more seats. Done is leaf, the part on now is indigo, the rest are
 *     white with the field edge — the colours of the numbered path on the
 *     class page, so the card and the page say the same thing.
 *
 * `aria-hidden` on the graphic: the label beside it says it in words.
 */
export default function PartsStrip({ parts, className = "" }: { parts: CardParts; className?: string }) {
  const label = cardPartsLabel(parts);
  /* The strip takes the card's FULL width on its own row, the words below.
     Sharing a row with the label squeezed 12 segments to 8px squares, which
     read as dots — seats again (9 Oct capture). Full width keeps each one
     wider than it is tall. */
  return (
    <div className={className} data-card-parts={`${parts.done}/${parts.total}`}>
      {parts.total <= MAX_SEGMENTS ? (
        <div aria-hidden className="flex items-center gap-[3px]">
          {Array.from({ length: parts.total }, (_, i) => {
            const n = i + 1;
            const tone =
              n <= parts.done
                ? "bg-success"
                : parts.now === n
                  ? "bg-primary"
                  : "border border-input bg-card";
            return <span key={i} className={`h-2 flex-1 rounded-[2px] ${tone}`} />;
          })}
        </div>
      ) : (
        <div aria-hidden className="relative h-2 overflow-hidden rounded-[2px] border border-input bg-card">
          <div className="h-full bg-success" style={{ width: `${Math.round((parts.done / parts.total) * 100)}%` }} />
        </div>
      )}
      <p className="mt-1.5 flex flex-wrap items-baseline gap-x-3">
        <span className={`text-sm font-semibold ${parts.now !== null ? "text-primary" : "text-foreground"}`}>{label}</span>
        {parts.now !== null && parts.done > 0 && (
          <span className="text-xs font-semibold text-success">{parts.done} done</span>
        )}
      </p>
    </div>
  );
}
