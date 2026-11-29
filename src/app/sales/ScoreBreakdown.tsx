import type { LeadScoreReason } from "@/lib/db/types";
import { SCORE_CAVEAT, TOTAL_WEIGHT } from "@/lib/leadops/scoring";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  WHY THE NUMBER IS WHAT IT IS
 * ═══════════════════════════════════════════════════════════════════════
 *  ⚠️  EVERY COMPONENT IS SHOWN, INCLUDING THE ONES THAT CONTRIBUTED
 *      NOTHING.
 *
 *      A breakdown that lists only what helped is a sales pitch. The
 *      most useful line on this panel is usually "Reachable with
 *      consent — 0 of 10: no route we are allowed to use", which is the
 *      thing that tells a staffer not to bother. Hiding the zeros would
 *      remove exactly the rows that change a decision.
 *
 *  ⚠️  NO PERCENT SIGN, ANYWHERE. `78` out of 100 is a rank. `78%` is a
 *      probability of purchase, which nothing in this product can
 *      support — there is no conversion history to calibrate against.
 *      The reference implementation rendered the percent and that is the
 *      single most misleading thing in it.
 *
 *  A server component: it is a table of numbers with no interaction.
 */
export default function ScoreBreakdown({
  reasons,
  suppressed,
}: {
  reasons: LeadScoreReason[];
  suppressed: boolean;
}) {
  if (suppressed) {
    return (
      // An opt-out is the "do not act" state: the urgent tint, ink at full strength.
      <div className="rounded-xl border border-urgent/30 bg-urgent/10 p-4">
        <p className="text-sm font-semibold text-urgent">Scored zero, deliberately.</p>
        <p className="mt-1 text-sm text-foreground">
          This person asked not to be contacted, so every other component is
          ignored. A stale high score cannot survive an opt-out.
        </p>
      </div>
    );
  }

  if (reasons.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        Not scored yet. A score appears the first time a signal is ingested
        for this person.
      </p>
    );
  }

  const total = reasons.reduce((sum, r) => sum + r.contribution, 0);

  return (
    <div>
      <h4 className="text-sm font-semibold">How this score was built</h4>
      <ul className="mt-2 space-y-2">
        {reasons.map((r) => (
          <li key={r.key || r.label} className="text-sm">
            <div className="flex items-baseline justify-between gap-3">
              <span className="font-medium">{r.label}</span>
              <span className="tabular-nums text-muted-foreground">
                {r.contribution} of {r.weight}
              </span>
            </div>
            {/*
              A bar, not a percentage. Width is the share of the
              component's own ceiling, so a full bar means "as good as
              this factor gets" rather than "100% likely" — and it is
              aria-hidden because the numbers beside it say the same
              thing, which a screen reader should hear once.
            */}
            <div
              className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted"
              aria-hidden
            >
              <div
                className="h-full rounded-full bg-primary"
                style={{
                  width: `${r.weight > 0 ? Math.round((r.contribution / r.weight) * 100) : 0}%`,
                }}
              />
            </div>
            <p className="mt-1 text-xs text-muted-foreground">{r.detail}</p>
          </li>
        ))}
      </ul>

      <p className="mt-3 text-sm font-semibold tabular-nums">
        Total {total} of {TOTAL_WEIGHT}
      </p>
      <p className="mt-1 text-xs text-muted-foreground">{SCORE_CAVEAT}</p>
    </div>
  );
}
