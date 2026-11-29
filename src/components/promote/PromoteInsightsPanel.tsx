/**
 * ═══════════════════════════════════════════════════════════════════════
 *  246 — HOW EACH PLACE FITS THIS POOL, AND WHAT EACH ONE DELIVERED
 * ═══════════════════════════════════════════════════════════════════════
 *  A server component: nothing here is interactive beyond native
 *  <details>, which is keyboard-operable without a line of script.
 *
 *  ⚠️  EVERY POINT IS EXPLAINED. A score with no reasons is a number to
 *      argue with; each one opens to the sentence and the points behind it,
 *      straight from `scoring.ts`.
 *
 *  ⚠️  COUNTS ONLY. Nobody who visited, joined or paid is named. Money is
 *      shown from integer paise with `rupeesFromPaise`, display only.
 */
import Link from "next/link";
import { ChartColumn } from "lucide-react";
import SessionTime from "@/components/common/SessionTime";
import { KIND_LABELS, promoteLanguageLabel } from "@/lib/promote/vocabulary";
import { rupeesFromPaise, type FitReason } from "@/lib/promote/insights/scoring";
import type { FunnelRow, PromoteInsights, RankedPlace } from "@/lib/promote/insights/types";

function signed(points: number): string {
  return points > 0 ? `+${points}` : String(points);
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** The name of a ref, wherever it appears: a listed place, the viewer's own channel, or neither. */
function nameFor(ref: string, insights: PromoteInsights): string {
  const place = insights.places.find((p) => p.ref === ref);
  if (place) return place.name;
  const row = insights.funnel.find((f) => f.ref === ref);
  if (row?.name) return row.name;
  return ref.startsWith("my_") ? "An organiser's own channel" : "A place no longer listed";
}

function Reason({ reason }: { reason: FitReason }) {
  const tone = reason.points > 0 ? "text-foreground" : reason.points < 0 ? "text-destructive" : "text-muted-foreground";
  return (
    <li className="flex items-start justify-between gap-3 py-1 text-sm">
      <span className="min-w-0">{reason.text}</span>
      <span className={`shrink-0 font-semibold tabular-nums ${tone}`}>{reason.points === 0 ? "0" : signed(reason.points)}</span>
    </li>
  );
}

function FitRow({ item }: { item: RankedPlace }) {
  const { place, fit } = item;
  const scoreId = `insight-score-${place.id}`;
  return (
    <li className="rounded-xl border border-border p-4" data-testid="insight-place" data-ref={place.ref} data-score={fit.score} data-unsuitable={fit.unsuitable ? "true" : "false"}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex flex-wrap gap-x-3 text-xs font-semibold text-muted-foreground"><span>#{item.rank}</span><span>{KIND_LABELS[place.kind]}</span></p>
          <h4 className="mt-0.5 break-words font-bold">{place.name}</h4>
        </div>
        <div className="text-right">
          <p id={scoreId} className="text-2xl font-bold tabular-nums">
            {fit.score}
            <span className="text-sm font-semibold text-muted-foreground"> / 100</span>
          </p>
          {fit.unsuitable && (
            <p className="chip-urgent mt-1" data-testid="insight-unsuitable">Not suitable for a shared link</p>
          )}
        </div>
      </div>
      <div
        className="mt-3 h-2 overflow-hidden rounded-full bg-muted"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={fit.score}
        aria-labelledby={scoreId}
      >
        <div className={`h-full rounded-full ${fit.unsuitable ? "bg-destructive" : "bg-primary"}`} style={{ width: `${fit.score}%` }} />
      </div>
      <details className="mt-3">
        <summary className="cursor-pointer text-sm font-semibold underline-offset-4 hover:underline">Why this score</summary>
        <ul className="mt-2 divide-y divide-border" data-testid="insight-reasons">
          {fit.reasons.map((r) => (
            <Reason key={r.code} reason={r} />
          ))}
        </ul>
        {(place.lastVerifiedAt || place.activityNote) && (
          <p className="mt-2 text-xs text-muted-foreground">
            {place.lastVerifiedAt && (
              <>
                Checked by staff: <SessionTime utc={place.lastVerifiedAt} />.
              </>
            )}
            {place.activityNote ? ` ${place.activityNote}` : ""}
          </p>
        )}
      </details>
    </li>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-semibold tabular-nums">{value}</dd>
      {hint && <dd className="text-xs text-muted-foreground">{hint}</dd>}
    </div>
  );
}

function FunnelCard({ row, insights }: { row: FunnelRow; insights: PromoteInsights }) {
  // Every value is a number, so the grid lines up; the words go underneath.
  const repeatHint =
    row.repeatBuyers === 0
      ? undefined
      : row.repeatValueWithheld || row.repeatValuePaise === null
        ? `Amount hidden until ${insights.settings.repeatValueMinPeople} people have bought again`
        : rupeesFromPaise(row.repeatValuePaise);
  const partnerHint = [
    row.partnersApplied > 0 ? `${row.partnersApproved} verified` : null,
    row.partnerAccepted ? "Your partner arrived through here" : null,
  ].filter(Boolean).join(". ");
  return (
    <li className="rounded-xl border border-border p-4" data-testid="insight-funnel" data-ref={row.ref}>
      <h4 className="break-words font-bold">{nameFor(row.ref, insights)}</h4>
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
        <Stat label="Visits" value={String(row.visits)} hint={plural(row.visitors, "signed-in person", "signed-in people")} />
        <Stat label="Joined" value={String(row.joins)} hint={row.assists > 0 ? `Helped ${row.assists} more join elsewhere` : undefined} />
        <Stat label="Paid" value={String(row.paid)} hint={row.paid > 0 ? rupeesFromPaise(row.capturedPaise) : undefined} />
        <Stat
          label="Kept their place"
          value={String(row.healthy)}
          hint={row.refunded > 0 ? `${plural(row.refunded, "refund", "refunds")} (${rupeesFromPaise(row.refundedPaise)}) not counted` : undefined}
        />
        <Stat label="Attended" value={String(row.attended)} />
        <Stat label="Completed" value={String(row.completed)} />
        <Stat label="Bought again" value={String(row.repeatBuyers)} hint={repeatHint} />
        <Stat label="Partners applied" value={String(row.partnersApplied)} hint={partnerHint || undefined} />
      </dl>
    </li>
  );
}

export default function PromoteInsightsPanel({ insights }: { insights: PromoteInsights }) {
  const t = insights.totals;
  const windowDays = insights.attributionWindowDays;
  return (
    /*
     * 9 Oct: a brand panel (SectionPanel's classes by hand, ids and test
     * hooks kept); the faded header strip is gone and each part is a white
     * card on the tint.
     */
    <section className="section-panel section-panel-brand mt-6" aria-labelledby="promote-insights-title" data-testid="promote-insights" data-section-tone="brand">
      <div>
        <div className="flex min-w-0 items-start gap-3">
          <span className="section-panel-icon" aria-hidden>
            <ChartColumn className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <p className="eyebrow">Only you see this</p>
            <h2 id="promote-insights-title" className="section-panel-title mt-0.5">How your places are doing</h2>
            <p className="mt-1 max-w-2xl text-sm text-foreground">
              How well each place fits this pool, and what each brought in. A join counts for the last
              place someone came through in the {windowDays} days before joining. Nobody is named.
            </p>
          </div>
        </div>
        <p className="mt-3 text-sm" data-testid="insight-concepts">
          {insights.concepts.length > 0 ? (
            <>
              <span className="font-semibold">Read from your pool:</span> {insights.concepts.map((c) => c.label).join(", ")}.
              {" "}Language: {promoteLanguageLabel(insights.language)}.
            </>
          ) : insights.conceptsDegraded ? (
            "Topics could not be read just now, so no place gets points for topics. Reload in a minute."
          ) : (
            "No topics could be read from this pool's title or description, so no place gets points for topics."
          )}
        </p>
        {/* Spaced items, not a "·" run (9 Oct capture review). */}
        <p className="mt-2 flex flex-wrap gap-x-3 gap-y-0.5 text-sm font-semibold" data-testid="insight-totals">
          <span>{plural(t.visits, "visit", "visits")}</span>
          <span>{t.joins} joined</span>
          <span>{t.paid} paid ({rupeesFromPaise(t.capturedPaise)})</span>
          <span>{t.healthy} kept their place</span>
          <span>{t.attended} attended</span>
          <span>{t.completed} completed</span>
        </p>
      </div>

      <div className="card mt-5 p-5">
        <h3 className="text-base font-bold">Best places for this pool</h3>
        {insights.ranked.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">No places are listed for this track yet.</p>
        ) : (
          <ol className="mt-3 space-y-3" aria-label="Places, best fit first">
            {insights.ranked.map((item) => (
              <FitRow key={item.place.id} item={item} />
            ))}
          </ol>
        )}
      </div>

      <div className="card mt-5 p-5">
        <h3 className="text-base font-bold">What each place delivered</h3>
        {insights.funnel.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">
            Nobody has arrived through one of your links yet. Results appear here as people do.
          </p>
        ) : (
          <ul className="mt-3 space-y-3">
            {insights.funnel.map((row) => (
              <FunnelCard key={row.ref} row={row} insights={insights} />
            ))}
          </ul>
        )}
      </div>

      {insights.paths.length > 0 && (
        <div className="card mt-5 p-5">
          <h3 className="text-base font-bold">Routes people took to joining</h3>
          <ul className="mt-3 space-y-2" data-testid="insight-paths">
            {insights.paths.map((p) => (
              // The route in words ("A, then B, then joined"), not a run of
              // arrows: the arrow is the interface giveaway (COLOUR_DECISIONS #50).
              <li key={`${p.path.join(",")}|${p.credited}`} className="rounded-xl border border-primary/20 bg-accent p-3 text-sm text-accent-foreground" data-testid="insight-path" data-steps={p.path.length}>
                <span className="font-semibold">{plural(p.joiners, "person", "people")}:</span>{" "}
                {p.path.map((ref) => nameFor(ref, insights)).join(", then ")}, then joined
                {p.path.length > 1 && <span> (counted for {nameFor(p.credited, insights)})</span>}
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className="mt-4 text-xs text-foreground">
        Facts about each place, such as its member count, recent activity and whether it allows links, are checked by staff.
        {insights.canEditFacts && (
          <>
            {" "}
            <Link href="/admin/promotion-channels/facts" className="font-semibold underline">Edit place facts</Link>
          </>
        )}
      </p>
    </section>
  );
}
