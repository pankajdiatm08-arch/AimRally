/**
 * ═══════════════════════════════════════════════════════════════════════
 *  246 — HOW WELL A PLACE FITS A POOL. PURE, DETERMINISTIC, EXPLAINED.
 * ═══════════════════════════════════════════════════════════════════════
 *  THE ONLY COPY OF THE FIT ARITHMETIC. Migration 246's `promote_insights`
 *  gathers the facts (and its mock twin returns the same JSON); the server
 *  runs this on them for every driver, via `./service.ts`, so there is no
 *  SQL version to drift from it. It stays INTEGER-ONLY anyway, so a result
 *  can be checked by hand against the reasons it prints.
 *
 *  Points (0–100, clamped):
 *    track       15   the place is tagged with the pool's track (every
 *                     candidate is, so this is a base, shown as a reason)
 *    topic    0–55   round(55 × (0.6 × matched/placeTopics + 0.4 × matched/poolTopics))
 *                     — RELEVANCE DOMINATES: a broad place matches a small
 *                     share of what it is about, a targeted one most of it
 *    language 0/8/15  other / takes any language / the pool's language
 *    size      0–5    one point per digit past two (100 → 1 … 1,000,000 → 5),
 *                     a tie-break only: it can never outweigh one topic
 *    history   0–10   healthy paid conversions per visit on SIMILAR pools
 *                     (same track), smoothed by `priorVisits`, only past
 *                     `minSampleVisits`, capped
 *    freshness −25/−5 no activity for longer than `staleAfterDays` / never
 *                     checked
 *  `unsuitable` is separate from the score: a share that carries a link
 *  cannot go where the posting rules forbid links. It sorts last.
 *
 *  ⚠️  NO WORD LISTS. Topics are `demand_topic_concepts` keys (235) — data a
 *      member of staff attaches to a place; labels come from the same rows.
 *      The only strings here are the English reason sentences, which are UI
 *      copy, not vocabulary.
 */

export type LanguageMatch = "exact" | "any" | "other";

export type FitSettings = {
  staleAfterDays: number;
  stalePenalty: number;
  unknownActivityPenalty: number;
  minSampleVisits: number;
  priorVisits: number;
  historyBoostCap: number;
  fullBoostRateBp: number;
  sizePointsMax: number;
};

export const DEFAULT_FIT_SETTINGS: FitSettings = {
  staleAfterDays: 90,
  stalePenalty: 25,
  unknownActivityPenalty: 5,
  minSampleVisits: 20,
  priorVisits: 10,
  historyBoostCap: 10,
  fullBoostRateBp: 1000,
  sizePointsMax: 5,
};

export const FIT_POINTS = { track: 15, topicMax: 55, languageExact: 15, languageAny: 8 } as const;

export type FitConcept = { key: string; label: string };

export type FitPlaceInput = {
  id: string;
  name: string;
  languages: readonly string[];
  sortWeight: number;
  /** Concept keys staff attached to the place. */
  topics: readonly string[];
  /** null = posting rules not checked. */
  linksAllowed: boolean | null;
  memberCount: number | null;
  /** ISO instant of the latest activity staff saw, or null. */
  lastActivityAt: string | null;
  /** Visits and healthy paid conversions through this place on similar pools. */
  history: { pools: number; visits: number; healthy: number };
};

export type FitPoolInput = {
  language: string;
  /** The pool's concepts (track-linked, named in its text, or implied). */
  concepts: readonly FitConcept[];
  /** Every share Promote makes carries the pool's tracked link. */
  needsLink: boolean;
};

export type FitReasonCode =
  | "track"
  | "topic"
  | "topic_none"
  | "topic_unknown"
  | "language"
  | "language_any"
  | "language_other"
  | "fresh"
  | "stale"
  | "activity_unknown"
  | "size"
  | "size_unknown"
  | "history"
  | "history_thin"
  | "history_none"
  | "links_allowed"
  | "links_unknown"
  | "links_forbidden"
  | "links_forbidden_no_link";

export type FitReason = { code: FitReasonCode; points: number; text: string };

export type FitParts = {
  track: number;
  topic: number;
  language: number;
  freshness: number;
  size: number;
  history: number;
};

export type FitResult = {
  id: string;
  score: number;
  unsuitable: boolean;
  languageMatch: LanguageMatch;
  parts: FitParts;
  reasons: FitReason[];
};

const DAY_MS = 86_400_000;

/** round(a / b) for a ≥ 0, b > 0 — half up, the same as Postgres `round(numeric)` on positives. */
export function roundHalfUp(a: number, b: number): number {
  return Math.floor((2 * a + b) / (2 * b));
}

export function languageMatchOf(placeLanguages: readonly string[], language: string): LanguageMatch {
  if (placeLanguages.includes(language)) return "exact";
  if (placeLanguages.length === 0) return "any";
  return "other";
}

/** 0–55. Zero when the place has no topics, or none in common with the pool. */
export function topicPoints(matched: number, placeTopics: number, poolTopics: number): number {
  if (matched <= 0 || placeTopics <= 0 || poolTopics <= 0) return 0;
  // 55 × (3m/(5p) + 2m/(5c)) = 55 × (3mc + 2mp) / (5pc), in integers.
  return roundHalfUp(FIT_POINTS.topicMax * (3 * matched * poolTopics + 2 * matched * placeTopics), 5 * placeTopics * poolTopics);
}

/** One point per digit past two, capped: 20,000 → 3, 1,000,000 → 5. Integer, so no log10 drift. */
export function sizePoints(memberCount: number | null, max: number): number {
  if (memberCount === null || !Number.isFinite(memberCount) || memberCount <= 0) return 0;
  return Math.min(max, Math.max(0, String(Math.trunc(memberCount)).length - 2));
}

/** Smoothed healthy-conversion rate in basis points, then a capped boost. */
export function historyPoints(history: { visits: number; healthy: number }, s: FitSettings): number {
  if (history.visits <= 0 || history.visits < s.minSampleVisits) return 0;
  const rateBp = Math.floor((history.healthy * 10_000) / (history.visits + s.priorVisits));
  return Math.min(s.historyBoostCap, Math.floor((s.historyBoostCap * rateBp) / s.fullBoostRateBp));
}

export function daysSince(iso: string, now: number): number {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return 0;
  return Math.max(0, Math.floor((now - at) / DAY_MS));
}

const formatCount = (n: number): string => Math.trunc(n).toLocaleString("en-US");

export function scorePlace(place: FitPlaceInput, pool: FitPoolInput, s: FitSettings = DEFAULT_FIT_SETTINGS, now: number = Date.now()): FitResult {
  const reasons: FitReason[] = [{ code: "track", points: FIT_POINTS.track, text: "Tagged for this pool's track" }];

  // Relevance: the topics the place is about, against the pool's.
  const poolKeys = new Set(pool.concepts.map((c) => c.key));
  const placeTopics = [...new Set(place.topics)];
  const matched = pool.concepts
    .filter((c) => placeTopics.includes(c.key))
    .map((c) => c.label)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const topic = topicPoints(matched.length, placeTopics.length, poolKeys.size);
  if (placeTopics.length === 0) reasons.push({ code: "topic_unknown", points: 0, text: "No topics recorded for this place" });
  else if (matched.length === 0) reasons.push({ code: "topic_none", points: 0, text: "No topic in common with this pool" });
  else reasons.push({ code: "topic", points: topic, text: `Topics in common: ${matched.join(", ")} (${matched.length} of its ${placeTopics.length})` });

  const languageMatch = languageMatchOf(place.languages, pool.language);
  const language = languageMatch === "exact" ? FIT_POINTS.languageExact : languageMatch === "any" ? FIT_POINTS.languageAny : 0;
  if (languageMatch === "exact") reasons.push({ code: "language", points: language, text: "In the pool's language" });
  else if (languageMatch === "any") reasons.push({ code: "language_any", points: language, text: "Takes any language" });
  else reasons.push({ code: "language_other", points: 0, text: "In a different language" });

  let freshness = 0;
  if (place.lastActivityAt === null) {
    freshness = -s.unknownActivityPenalty;
    reasons.push({ code: "activity_unknown", points: freshness, text: "Recent activity not checked" });
  } else {
    const days = daysSince(place.lastActivityAt, now);
    if (days > s.staleAfterDays) {
      freshness = -s.stalePenalty;
      reasons.push({ code: "stale", points: freshness, text: `No activity for ${days} days (stale after ${s.staleAfterDays})` });
    } else {
      reasons.push({ code: "fresh", points: 0, text: `Last active ${days} days ago` });
    }
  }

  const size = sizePoints(place.memberCount, s.sizePointsMax);
  if (place.memberCount === null) reasons.push({ code: "size_unknown", points: 0, text: "Member count not recorded" });
  else reasons.push({ code: "size", points: size, text: `${formatCount(place.memberCount)} members` });

  const history = historyPoints(place.history, s);
  if (place.history.visits <= 0) reasons.push({ code: "history_none", points: 0, text: "No history on similar pools yet" });
  else if (place.history.visits < s.minSampleVisits) {
    reasons.push({ code: "history_thin", points: 0, text: `Too little history yet: ${place.history.visits} of ${s.minSampleVisits} visits needed` });
  } else {
    reasons.push({
      code: "history",
      points: history,
      text: `On similar pools, ${place.history.healthy} of ${place.history.visits} visits became paying learners who kept their place`,
    });
  }

  const unsuitable = pool.needsLink && place.linksAllowed === false;
  if (place.linksAllowed === false) {
    reasons.push(
      pool.needsLink
        ? { code: "links_forbidden", points: 0, text: "Its rules forbid links: ask its admin for permission before posting" }
        : { code: "links_forbidden_no_link", points: 0, text: "Its rules forbid links; this share has none" },
    );
  } else if (place.linksAllowed === null) {
    reasons.push({ code: "links_unknown", points: 0, text: "Posting rules on links not checked" });
  } else {
    reasons.push({ code: "links_allowed", points: 0, text: "Its rules allow links" });
  }

  const raw = FIT_POINTS.track + topic + language + size + history + freshness;
  return {
    id: place.id,
    score: Math.max(0, Math.min(100, raw)),
    unsuitable,
    languageMatch,
    parts: { track: FIT_POINTS.track, topic, language, freshness, size, history },
    reasons,
  };
}

const LANGUAGE_RANK: Record<LanguageMatch, number> = { exact: 0, any: 1, other: 2 };

/**
 * Suitable first; then score; then the board's own order (language band,
 * staff weight, name, id) so the two drivers cannot disagree on a tie.
 */
export function compareFit(
  a: { result: FitResult; place: Pick<FitPlaceInput, "sortWeight" | "name" | "id"> },
  b: { result: FitResult; place: Pick<FitPlaceInput, "sortWeight" | "name" | "id"> },
): number {
  if (a.result.unsuitable !== b.result.unsuitable) return a.result.unsuitable ? 1 : -1;
  if (a.result.score !== b.result.score) return b.result.score - a.result.score;
  const rank = LANGUAGE_RANK[a.result.languageMatch] - LANGUAGE_RANK[b.result.languageMatch];
  if (rank !== 0) return rank;
  if (a.place.sortWeight !== b.place.sortWeight) return b.place.sortWeight - a.place.sortWeight;
  const an = a.place.name.toLowerCase();
  const bn = b.place.name.toLowerCase();
  if (an !== bn) return an < bn ? -1 : 1;
  return a.place.id < b.place.id ? -1 : a.place.id > b.place.id ? 1 : 0;
}

export function rankPlaces(places: readonly FitPlaceInput[], pool: FitPoolInput, s: FitSettings = DEFAULT_FIT_SETTINGS, now: number = Date.now()): FitResult[] {
  return places
    .map((place) => ({ place, result: scorePlace(place, pool, s, now) }))
    .sort(compareFit)
    .map((x) => x.result);
}

/** "₹1,234.50" from integer paise. Display only — money stays paise everywhere else. */
export function rupeesFromPaise(paise: number): string {
  const whole = Math.trunc(paise / 100);
  const rest = Math.abs(paise % 100);
  return `₹${whole.toLocaleString("en-IN")}${rest ? `.${String(rest).padStart(2, "0")}` : ""}`;
}
