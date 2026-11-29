/**
 * ═══════════════════════════════════════════════════════════════════════
 *  "WHAT ARE YOU PREPARING FOR?" — THE DECISION, AS PURE FUNCTIONS
 * ═══════════════════════════════════════════════════════════════════════
 *  Behind `enableLandingFieldChoice` (252, ships OFF). The owner's wireframe
 *  of 9 Oct 2026, with its reviewer's corrections:
 *
 *    · ASKED ONLY WHEN NOTHING IS KNOWN. A saved choice, or a clue from a
 *      shared class or pool link, means the page already knows — so it shows
 *      "Showing <field>" with a separate Change button instead of asking.
 *    · OPTIONS ARE THE ENABLED TRACKS, grouped by category. `getConfig()`
 *      carries only enabled verticals (dormant ones are absent from the
 *      payload, CLAUDE.md), so a dormant field can never be offered and
 *      switching one on in admin adds it here with no code change.
 *    · A TAP IS A STRONG SIGNAL, A PAGE VISIT A WEAK ONE. A chip the visitor
 *      chose lasts ~6 months and always wins; a track inferred from a shared
 *      link lasts 30 days and is only used when nothing was chosen — one
 *      curious click must not pin someone to a field forever.
 *    · A COOKIE HOLDS A FIELD NAME, NEVER PERSONAL DATA — and a value that no
 *      longer names an enabled track (renamed, switched off) is ignored, not
 *      trusted: the cookie is a hint, the config is the authority.
 *
 *  Pure, so the whole decision is unit-tested (`fieldChoice.test.ts`) and
 *  the page and the component cannot disagree about it.
 */
import type { Vertical } from "@/lib/config/flags";

/** The visitor's own choice. ~6 months. */
export const FIELD_COOKIE = "mp_field";
/** Inferred from a shared class or pool page. 30 days. Never overrides a choice. */
export const FIELD_SEEN_COOKIE = "mp_field_seen";
export const FIELD_COOKIE_MAX_AGE = 180 * 24 * 60 * 60;
export const FIELD_SEEN_MAX_AGE = 30 * 24 * 60 * 60;

/** The words a visitor would use, not the schema's categories. */
/** Legacy copy is a graceful fallback for old cookies and local fixtures. */
export const FIELD_LABEL: Record<string, string> = {
  exam: "Government exams",
  tech: "Software and tech",
  vocational: "Skilled trades",
  // 270: career coaching and personality development. Offered only once one
  // of them is switched on — both ship dormant.
  career: "Career and soft skills",
  research: "Research",
  wellness: "Health and wellbeing",
};
/** What a heading calls the classes of a field ("Government exam classes"). */
const FIELD_NOUN: Record<string, string> = {
  exam: "Government exam",
  tech: "Software and tech",
  vocational: "Skilled trade",
  career: "Career and soft skills",
  research: "Research",
  wellness: "Health and wellbeing",
};
/** The old order remains a deterministic fallback when metadata is unavailable. */
const LEGACY_FIELD_ORDER = ["exam", "tech", "vocational", "career", "research", "wellness"];
const legacyOrder = new Map(LEGACY_FIELD_ORDER.map((key, index) => [key, index]));

export type FieldOption = {
  category: string;
  label: string;
  tracks: { key: string; label: string }[];
};

/**
 * ⚠️  THE CATCH-ALL TRACK IS NOT A FIELD (found 9 Oct 2026). `general`
 *     ("Anything else") is filed under the `research` category, so while the
 *     real Research track was switched OFF the question still offered
 *     "Research" — for a catch-all with no research in it. That choice is
 *     what "Something else" already is; it never becomes a field of its own.
 */
const CATCH_ALL_TRACKS = new Set(["general"]);

const readableKey = (key: string) => key.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
function categoryMeta(category: string, verticals: Vertical[]) {
  const sample = verticals.find((vertical) => vertical.category === category && !CATCH_ALL_TRACKS.has(vertical.key));
  return {
    label: sample?.categoryLabel?.trim() || FIELD_LABEL[category] || readableKey(category),
    noun: FIELD_NOUN[category] || sample?.categoryLabel?.trim() || readableKey(category),
    order: sample?.categorySortOrder ?? legacyOrder.get(category) ?? 100000,
  };
}

/** One option per category that has at least one ENABLED track, in product order. */
export function fieldOptions(verticals: Vertical[]): FieldOption[] {
  const byCategory = new Map<string, Vertical[]>();
  for (const v of verticals) {
    if (CATCH_ALL_TRACKS.has(v.key)) continue;
    byCategory.set(v.category, [...(byCategory.get(v.category) ?? []), v]);
  }
  return [...byCategory.keys()]
    .sort((a, b) => categoryMeta(a, verticals).order - categoryMeta(b, verticals).order || categoryMeta(a, verticals).label.localeCompare(categoryMeta(b, verticals).label))
    .map((category) => ({
    category,
    label: categoryMeta(category, verticals).label,
    tracks: [...byCategory.get(category)!]
      .sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label))
      .map((v) => ({ key: v.key, label: v.label })),
    }));
}

export type FieldPreference = {
  category: Vertical["category"];
  /** Set when the visitor narrowed to one track (or a link named one). */
  trackKey: string | null;
  /** "Government exams", or the track's own label when narrowed ("BPSC"). */
  label: string;
  /** "Government exam classes", "BPSC classes" — for a heading. */
  classesLabel: string;
  /** Chosen by a tap, or inferred from a shared link. */
  source: "chosen" | "seen";
  /** For a "seen" clue: whether a class or a pool link left it. */
  seenFrom: "class" | "pool" | null;
};

/** Encode a choice for the cookie: `cat:exam`, `track:bpsc`, or a weak clue `track:bpsc@pool`. */
export function encodeField(choice: { category: string } | { trackKey: string; from?: "class" | "pool" }): string {
  if ("trackKey" in choice) return `track:${choice.trackKey}${choice.from ? `@${choice.from}` : ""}`;
  return `cat:${choice.category}`;
}

function decode(raw: string | null | undefined, verticals: Vertical[], source: FieldPreference["source"]): FieldPreference | null {
  if (!raw) return null;
  // A malformed escape throws in `decodeURIComponent`; a bad cookie must
  // cost the hint, never the page.
  let value: string;
  try { value = decodeURIComponent(raw).trim(); } catch { return null; }
  if (!value.includes(":")) return null;
  const [kind, name] = [value.slice(0, value.indexOf(":")), value.slice(value.indexOf(":") + 1)];
  if (kind === "track") {
    // `track:bpsc@pool` — the weak clue also says WHERE it came from.
    const [key, from] = name.split("@");
    const v = verticals.find((x) => x.key === key);
    if (!v || CATCH_ALL_TRACKS.has(v.key)) return null; // not an enabled field: a hint, never an authority
    const seenFrom = source === "seen" && (from === "pool" || from === "class") ? from : null;
    return { category: v.category, trackKey: v.key, label: v.label, classesLabel: `${v.label} classes`, source, seenFrom };
  }
  if (kind === "cat") {
    const category = name;
    // A category counts only through a real (non-catch-all) enabled track.
    if (!verticals.some((v) => v.category === category && !CATCH_ALL_TRACKS.has(v.key))) return null;
    const meta = categoryMeta(category, verticals);
    return { category, trackKey: null, label: meta.label, classesLabel: `${meta.noun} classes`, source, seenFrom: null };
  }
  return null;
}

/** A tap beats a page visit; either is ignored if it no longer names an enabled field. */
export function resolveFieldPreference(input: {
  chosen?: string | null;
  seen?: string | null;
  verticals: Vertical[];
}): FieldPreference | null {
  return decode(input.chosen, input.verticals, "chosen") ?? decode(input.seen, input.verticals, "seen");
}

/** Does this track belong to the preference? */
export function matchesField(verticalKey: string, pref: FieldPreference | null, verticals: Vertical[]): boolean {
  if (!pref) return false;
  if (pref.trackKey) return verticalKey === pref.trackKey;
  // The catch-all is never "in" a field, whatever category it is filed under.
  if (CATCH_ALL_TRACKS.has(verticalKey)) return false;
  return verticals.find((v) => v.key === verticalKey)?.category === pref.category;
}

/*
 * "Popular outcomes" under the landing search, per field (9 Oct review: the
 * generic row sat directly above the field question, looked the same, did a
 * different thing, and still offered "Workplace communication" to someone who
 * had just chosen Government exams). Search terms, so a tap is an explicit
 * search — no promise that any class exists.
 */
const OUTCOMES: Record<string, string[]> = {
  exam: ["Answer writing", "Previous year papers", "Exam strategy", "Interview practice"],
  tech: ["Interview practice", "System design", "Test automation", "Workplace communication"],
  vocational: ["Practical technician skills", "Interview practice"],
  career: ["Career coaching", "Interview confidence", "Communication skills"],
  research: ["Research methods", "Writing a paper"],
  wellness: ["Exam strategy"],
};
/**
 * ⚠️  NO FIXED DEFAULT (outside review, 13 Oct). The old default row offered
 *     "Practical technician skills" while vocational was switched off, and
 *     ignored the admin's featured field. Now: the visitor's field; else the
 *     featured field (262); else one outcome from each field that has an
 *     ENABLED track. A dormant field is never offered.
 */
export function popularOutcomesFor(
  pref: FieldPreference | null,
  ctx: { featured?: string | null; verticals?: Vertical[] } = {},
): string[] {
  if (pref) return OUTCOMES[pref.category] ?? [];
  const live = (c: string) => (ctx.verticals ?? []).some((v) => v.category === c && !CATCH_ALL_TRACKS.has(v.key));
  const featuredOutcomes = ctx.featured ? OUTCOMES[ctx.featured] : undefined;
  if (ctx.featured && live(ctx.featured) && featuredOutcomes) return featuredOutcomes;
  const mixed = [...new Set(fieldOptions(ctx.verticals ?? []).map((option) => OUTCOMES[option.category]?.[0]).filter((o): o is string => !!o))].slice(0, 4);
  return mixed.length ? mixed : ["Exam strategy", "Interview practice"];
}

/**
 * ⚠️  THE LANDING PAGE FILTERS, IT DOES NOT ONLY REORDER (owner, 9 Oct 2026:
 *     "government exam will show in the entire page, software only software,
 *     research only research"). "We'll show the classes that fit" is the
 *     promise the question makes, so after a choice the automatic surfaces —
 *     the hero's pool, the upcoming classes, the Live Track — carry only that
 *     field, and an empty field says so rather than filling with others.
 *     Search stays global: a typed query is an explicit request.
 *     No preference → the list is returned untouched (the same array).
 */
export function filterByField<T>(items: T[], keyOf: (item: T) => string, pref: FieldPreference | null, verticals: Vertical[]): T[] {
  if (!pref) return items;
  return items.filter((item) => matchesField(keyOf(item), pref, verticals));
}

/**
 * No choice → a MIX (the feature file's "ignoring the question shows a
 * mix"): the soonest items, taken round-robin across fields so no single
 * field fills the row while others have something to show. Each field keeps
 * its own soonest-first order; with only one field available it is simply
 * the soonest items — a mix is never invented.
 *
 * `lead` (262, the admin's "featured landing field") puts that field's lane
 * first, so the row LEADS with it and still shows the others — a software
 * visitor who has not chosen yet sees one card of their own on the first
 * screen instead of three exam cards. Null keeps the plain round-robin.
 */
export function mixByField<T>(
  items: T[],
  keyOf: (item: T) => string,
  verticals: Vertical[],
  n: number,
  lead: Vertical["category"] | null = null,
): T[] {
  const categoryOf = (key: string) => (CATCH_ALL_TRACKS.has(key) ? "other" : verticals.find((v) => v.key === key)?.category ?? "other");
  const queues = new Map<string, T[]>();
  for (const item of items) {
    const c = categoryOf(keyOf(item));
    queues.set(c, [...(queues.get(c) ?? []), item]);
  }
  // Stable: every other lane keeps the order it was first seen in.
  const lanes = [...queues.entries()]
    .sort(([a], [b]) => Number(b === lead) - Number(a === lead))
    .map(([, lane]) => lane);
  const out: T[] = [];
  for (let round = 0; out.length < n && lanes.some((l) => l.length > round); round++) {
    for (const lane of lanes) {
      if (out.length >= n) break;
      if (lane[round] !== undefined) out.push(lane[round]!);
    }
  }
  return out;
}

/**
 * Matching items first, everything else after, each group in its ORIGINAL
 * order (stable). Kept for surfaces that should lean towards a field without
 * hiding the rest; the landing page itself filters (`filterByField`).
 */
export function orderByField<T>(items: T[], keyOf: (item: T) => string, pref: FieldPreference | null, verticals: Vertical[]): T[] {
  if (!pref) return items;
  const hit: T[] = [], rest: T[] = [];
  for (const item of items) (matchesField(keyOf(item), pref, verticals) ? hit : rest).push(item);
  return [...hit, ...rest];
}
