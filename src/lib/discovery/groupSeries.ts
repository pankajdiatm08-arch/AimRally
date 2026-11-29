/**
 * I4 — collapse a flat session list into cards, one per SERIES rather than
 * one per occurrence.
 *
 * Pure and DB-free on purpose: the series-summary lookup is injected rather
 * than reached for internally, so the grouping itself — the part most
 * likely to have an off-by-one or a wrong sort key — is testable without a
 * mock store or a real Postgres connection.
 */
import type { SeriesSummary, SessionSummary } from "@/lib/db";

export type DiscoveryCard =
  | { kind: "single"; session: SessionSummary }
  | { kind: "series"; series: SeriesSummary; sample: SessionSummary };

export async function groupBySeries(
  sessions: readonly SessionSummary[],
  seriesSummaryOf: (seriesId: string) => Promise<SeriesSummary | null>
): Promise<DiscoveryCard[]> {
  const singles: SessionSummary[] = [];
  // Earliest occurrence seen per series wins as the representative sample —
  // it is what a learner should land on, and its date is what "next" means.
  const samples = new Map<string, SessionSummary>();

  for (const s of sessions) {
    if (!s.seriesId) { singles.push(s); continue; }
    const current = samples.get(s.seriesId);
    if (!current || new Date(s.scheduledAt) < new Date(current.scheduledAt)) {
      samples.set(s.seriesId, s);
    }
  }

  const seriesCards = await Promise.all(
    [...samples.entries()].map(async ([seriesId, sample]) => {
      const series = await seriesSummaryOf(seriesId);
      // A summary that vanished between the list read and here is dropped
      // rather than shown broken — on the next request the sample session
      // simply falls back to rendering as an ordinary single card.
      return series ? { kind: "series" as const, series, sample } : null;
    })
  );

  const cards: DiscoveryCard[] = [
    ...singles.map((session): DiscoveryCard => ({ kind: "single", session })),
    ...seriesCards.filter((c): c is NonNullable<typeof c> => c !== null),
  ];

  const timeOf = (c: DiscoveryCard) =>
    new Date(
      c.kind === "single" ? c.session.scheduledAt : c.series.nextAt ?? c.sample.scheduledAt
    ).getTime();
  return cards.sort((a, b) => timeOf(a) - timeOf(b));
}
