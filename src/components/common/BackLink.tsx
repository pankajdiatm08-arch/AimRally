import Link from "next/link";
import { ArrowLeft } from "lucide-react";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  A WAY OUT OF AN INNER PAGE
 * ═══════════════════════════════════════════════════════════════════════
 *  Reported by the product owner: several screens have no back button and
 *  no back arrow. Confirmed — before this component there was no back
 *  affordance anywhere in the codebase.
 *
 *  ⚠️  A LINK TO A KNOWN PLACE, NOT `router.back()`.
 *
 *      `history.back()` is the tempting one-liner and it is wrong here.
 *      It sends the user wherever they happened to come from, which on
 *      these screens can be an external referrer, a payment redirect, or
 *      nothing at all on a fresh tab — and on a form it can re-enter a
 *      half-submitted state. A declared destination always goes somewhere
 *      that exists and means the same thing every time.
 *
 *  ⚠️  A REAL <a>, SO IT BEHAVES LIKE ONE. Middle-click, ctrl-click and
 *      "copy link" all work, which a button wired to an onClick breaks.
 *      That also keeps this a server component: no client bundle for what
 *      is fundamentally a hyperlink.
 *
 *  Accessibility is not decoration here (see the house style rules): the
 *  arrow is `aria-hidden` because the label already says where you are
 *  going, the target is a full-height tap area rather than a 16px glyph,
 *  and focus is visible because it inherits the global focus ring.
 */
export default function BackLink({
  href,
  label,
}: {
  /** Where "back" actually is. Required — there is no sensible default. */
  href: string;
  /** Names the destination: "Back to your progress", not a bare "Back". */
  label: string;
}) {
  return (
    <Link
      href={href}
      // Link colour, not muted grey (9 Oct redesign: three agents flagged the
      // way back as the faintest thing on their pages). 44px tall on touch.
      className="inline-flex min-h-11 items-center gap-1.5 py-2 text-sm font-semibold text-primary underline-offset-4 transition-colors hover:underline focus-visible:underline"
    >
      <ArrowLeft className="h-4 w-4" aria-hidden />
      {label}
    </Link>
  );
}
