/**
 * 246 — Promote insights, assembled. PURE: no store, no clock unless given.
 *
 * Postgres (`promote_insights`) gathers the facts; this reads the pool's
 * concepts from its own words and ranks the places. Both halves are written
 * once, so no driver can disagree with another about either:
 *
 *   · concepts — 235's `understandCampaign`, the reader demand signals use
 *     (typos, synonyms, romanised Hindi, the track's own concepts, and what
 *     they imply). Generic wants ("preparation", "a study group") are left
 *     out: they name no subject a place can be about.
 *   · fit — `scoring.ts`.
 */
import { understandCampaign, type Synonym } from "@/lib/demandSignals/understand";
import type { Vocabulary } from "@/lib/demandSignals/vocabularyModel";
import { rankPlaces, type FitConcept, type FitPoolInput } from "./scoring";
import type { FunnelRow, FunnelTotals, InsightPlace, InsightsPool, PromoteInsights, RawInsights, RankedPlace } from "./types";

export function poolConcepts(pool: InsightsPool, vocab: Vocabulary, synonyms: ReadonlyArray<Synonym> = []): FitConcept[] {
  const understood = understandCampaign(
    {
      title: pool.title,
      description: pool.description,
      mentorOutline: pool.mentorOutline,
      verticalKey: pool.verticalKey,
      verticalLabel: pool.verticalLabel,
    },
    vocab,
    { synonyms },
  );
  const seen = new Set<string>();
  const out: FitConcept[] = [];
  for (const c of understood.concepts) {
    if (c.kind === "generic" || seen.has(c.key)) continue;
    seen.add(c.key);
    out.push({ key: c.key, label: c.label });
  }
  return out.sort((a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));
}

export function funnelTotals(rows: readonly FunnelRow[]): FunnelTotals {
  const t: FunnelTotals = {
    visits: 0,
    visitors: 0,
    joins: 0,
    assists: 0,
    multiTouchJoins: 0,
    paid: 0,
    capturedPaise: 0,
    refunded: 0,
    refundedPaise: 0,
    healthy: 0,
    healthyPaise: 0,
    attended: 0,
    completed: 0,
    repeatBuyers: 0,
    partnersApplied: 0,
    partnersApproved: 0,
    partnerAccepted: 0,
  };
  for (const r of rows) {
    t.visits += r.visits;
    // A person can arrive through two places; per-place visitor counts do not add up to people.
    t.visitors += r.visitors;
    t.joins += r.joins;
    t.assists += r.assists;
    t.multiTouchJoins += r.multiTouchJoins;
    t.paid += r.paid;
    t.capturedPaise += r.capturedPaise;
    t.refunded += r.refunded;
    t.refundedPaise += r.refundedPaise;
    t.healthy += r.healthy;
    t.healthyPaise += r.healthyPaise;
    t.attended += r.attended;
    t.completed += r.completed;
    t.repeatBuyers += r.repeatBuyers;
    t.partnersApplied += r.partnersApplied;
    t.partnersApproved += r.partnersApproved;
    if (r.partnerAccepted) t.partnerAccepted += 1;
  }
  return t;
}

export function buildInsights(
  raw: RawInsights,
  vocab: Vocabulary,
  synonyms: ReadonlyArray<Synonym> = [],
  now: number = Date.now(),
): PromoteInsights {
  const concepts = poolConcepts(raw.campaign, vocab, synonyms);
  // Every share Promote makes carries the pool's tracked link.
  const pool: FitPoolInput = { language: raw.language, concepts, needsLink: true };
  const byId = new Map<string, InsightPlace>(raw.places.map((p) => [p.id, p]));
  const ranked: RankedPlace[] = [];
  for (const fit of rankPlaces(raw.places, pool, raw.settings, now)) {
    const place = byId.get(fit.id);
    if (place) ranked.push({ rank: ranked.length + 1, place, fit });
  }
  return {
    ...raw,
    concepts,
    conceptsDegraded: vocab.degraded,
    ranked,
    totals: funnelTotals(raw.funnel),
  };
}
