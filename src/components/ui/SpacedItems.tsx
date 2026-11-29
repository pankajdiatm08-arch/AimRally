import type { ReactNode } from "react";

/**
 * Short facts side by side, separated by SPACE rather than joined into a run
 * of "·" (8 Oct review: the dotted metadata sentence is a generated-interface
 * tell; 9 Oct capture review asked for it gone from every non-admin page).
 * The same treatment `SessionCard`'s metadata line uses, for lists that are
 * built at run time — ranking reasons, counts, a name and a title.
 *
 * Empty items (`null`, `false`, `""`) are dropped, so a caller can pass
 * conditional facts without filtering first. `inline-flex`, so it can follow
 * a label such as "Why:" inside a sentence-level element.
 */
export default function SpacedItems({ items, className = "" }: { items: ReactNode[]; className?: string }) {
  const shown = items.filter((item) => item !== null && item !== undefined && item !== false && item !== "");
  if (shown.length === 0) return null;
  return (
    <span className={`inline-flex flex-wrap gap-x-3 gap-y-0.5 ${className}`}>
      {shown.map((item, i) => <span key={i}>{item}</span>)}
    </span>
  );
}
