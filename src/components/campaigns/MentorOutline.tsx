import { ListChecks } from "lucide-react";
import { terms } from "@/config/terminology";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  WHAT THE PARTNER SAID THEY WOULD TEACH
 * ═══════════════════════════════════════════════════════════════════════
 *  `campaigns.mentor_outline` is written by `mentor_accept_campaign` (010)
 *  from the form in `CampaignMentorActions`, which asks for "what you will
 *  teach, milestone by milestone". It is projected by
 *  `campaign_summary_secure` (140) and mapped to `mentorOutline` by the
 *  repository.
 *
 *  ⚠️  AND UNTIL THIS COMPONENT, NOTHING RENDERED IT. Collected, stored,
 *      projected through two layers, mapped to a domain field — and shown
 *      on no screen in the product. A grep for `mentorOutline` across
 *      `src/**` returned the type, the row, the mapper, the mock seeds and
 *      not one `.tsx`. The buyer's own page served the title, price,
 *      committed count and a verified badge, and never the one sentence the
 *      partner wrote about what the money buys.
 *
 *  ⚠️  ABSENT WHEN EMPTY, NOT AN EMPTY HEADING. `mentor_outline` is NULL on
 *      every pool no partner has accepted, which is most of them, and
 *      "What your Learning Partner plans to cover" over nothing reads as a
 *      broken page. `trim()` as well as null, because the column has no
 *      CHECK on length and an outline of spaces is not an outline.
 *
 *  Rendered as pre-wrapped text rather than parsed into a list. Partners
 *  type "1. Diagnostics 2. Weak-area drills 3. Full mock" on one line as
 *  often as they type three lines, and inventing structure that is not
 *  there would misrepresent a commitment somebody is about to pay against.
 */
export default function MentorOutline({
  outline,
  className = "",
}: {
  outline: string | null;
  className?: string;
}) {
  const text = outline?.trim();
  if (!text) return null;

  return (
    <section className={`card p-4 ${className}`} aria-labelledby="mentor-outline-title">
      <div className="flex items-start gap-2">
        <ListChecks className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
        <div className="min-w-0">
          <h2 id="mentor-outline-title" className="text-sm font-bold">
            What your {terms.partnerLower} plans to cover
          </h2>
          <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">
            {text}
          </p>
        </div>
      </div>
    </section>
  );
}
