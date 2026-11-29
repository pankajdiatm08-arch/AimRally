/**
 * ═══════════════════════════════════════════════════════════════════════
 *  RECOMMENDATIONS WHILE THE ADMIN SWITCH IS ON (227)
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  `service.ts` hands over to this module ONLY when
 *  `enableHyperPersonalRecommendations` resolves on. With it off, nothing
 *  here runs and `service.ts` behaves exactly as it always did.
 *
 *  With it on, the learner's own switch decides:
 *
 *    not personalized (logged out, never chosen, said no, unreadable)
 *        → CLASSIC: automatic surfaces get nothing — what they get today
 *          with the admin switch off — and explicit search goes through
 *          `recommend_learning_feed_explore_classic`, which is 171's explore
 *          with the hyper branch removed. The existing explore cannot be
 *          used for this: it reads the admin flag itself and would rank
 *          hyper-personally for everybody.
 *    personalized
 *        → the admin-on path as it was before 227, plus two guarantees:
 *
 *  ⚠️  1. A HYPER FAILURE OR TIMEOUT FALLS BACK TO CLASSIC. The page never
 *         breaks and never shows the error. Logged once per process.
 *
 *  ⚠️  2. PERSONALIZATION ONLY RE-RANKS; IT NEVER DROPS OR BURIES A STRONG
 *         EXACT MATCH. The hyper ranker re-scores a bounded candidate pool and
 *         drops anything the learner dismissed, so a class whose title IS the
 *         query could fall out. On page 1 of an explicit search, any result
 *         classic ranking has on its first page whose title equals the query
 *         is put back, first — and one the personalized page still holds, but
 *         lower, is moved to the front too (10 Oct, S7 C16/D18/H32): 239's
 *         linked candidates (an AI-suggested concept, or a lexicon link) are
 *         scored as if their concept had been typed, so a live class titled
 *         "BPSC Mains — live answer-writing clinic" outscored the class whose
 *         title the learner had typed letter for letter.
 */
import { ai } from "@/lib/ai";
import { isEnabled } from "@/lib/config/flags";
import { store, type LearningRecommendation } from "@/lib/db";
import { expandQueryForRanking } from "./expandQuery";
import { resolvePersonalization } from "./personalization";
import { splitSections, withoutMain, type ResultSections } from "./sections";

export type RecommendationsInput = {
  query: string | null;
  vertical: string | null;
  language: string | null;
  page: number;
  limit: number;
};

export type RecommendationsPage = {
  items: LearningRecommendation[];
  page: number;
  limit: number;
  total: number;
  pages: number;
  /** 249: kept apart from `items`, page 1 only — see `sections.ts`. */
  sections?: ResultSections;
};

type ListInput = { query: string | null; vertical: string | null; language: string | null; limit: number; offset: number };
type HyperListInput = ListInput & { useTone: boolean; useBehavior: boolean };

export type PersonalizedDeps = {
  /** Is personalization on for THIS viewer — both switches. */
  active: () => Promise<boolean>;
  flag: (key: string) => Promise<boolean>;
  listStrict: (input: HyperListInput) => Promise<LearningRecommendation[]>;
  listExplore: (input: HyperListInput) => Promise<LearningRecommendation[]>;
  listExploreClassic: (input: ListInput) => Promise<LearningRecommendation[]>;
  timeoutMs: number;
  warn: (message: string) => void;
  /**
   * 239's AI seam (expand_query): ask the free-AI layer for related concepts
   * and store them for this learner's query, so the ranking reads them before
   * the staff lexicon. Absent, or answering null, = the lexicon path, unchanged.
   */
  expand?: (query: string) => Promise<unknown>;
};

/** Long enough for a cold pool on a phone network, short enough that nobody waits on a ranking. */
export const HYPER_TIMEOUT_MS = 2_500;

let warned = false;

function defaultDeps(): PersonalizedDeps {
  const data = store();
  return {
    active: async () => (await resolvePersonalization()).active,
    flag: isEnabled,
    listStrict: (input) => data.recommendations.listStrict(input),
    listExplore: (input) => data.recommendations.listExplore(input),
    listExploreClassic: (input) => data.personalization.listExploreClassic(input),
    timeoutMs: HYPER_TIMEOUT_MS,
    warn: (message) => {
      if (warned) return;
      warned = true;
      console.warn(message);
    },
    expand: (query) => expandQueryForRanking(ai(), query,
      (q, related, provider) => data.recommendations.rememberQueryExpansion({ query: q, related, provider })),
  };
}

/**
 * Results that were meant to be personalized and fell back to classic.
 * A WeakSet rather than a field on the result, so the shape every existing
 * caller reads is untouched; Discover asks via `fellBackToClassic`.
 */
const classicFallbacks = new WeakSet<object>();

export function fellBackToClassic(result: object): boolean {
  return classicFallbacks.has(result);
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`personalized ranking exceeded ${ms}ms`)), ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

/**
 * ⚠️  WHAT THE PERSONALISED PATH RULED OUT, THE CLASSIC ROWS CAN STILL CARRY.
 *
 *     199 lists a completed class on purpose ("a completed class — see how it
 *     went"), which is right for classic search. But a learner on the
 *     personalised path has HYPER's eligibility, and a finished class is not
 *     eligible there. The eval's #39 caught the fallback serving one (7 Oct
 *     external review: "the fallback must keep HYPER's exclusions"). So the
 *     fallback, and an exact match put back on page 1, drop finished classes.
 *     The plain classic path — a learner who is not personalised — is
 *     untouched.
 */
const FINISHED_CLASS = new Set(["completed", "cancelled", "mentor_no_show", "not_held"]);
export function stillOnOffer(row: LearningRecommendation): boolean {
  const status = row.metadata?.status;
  return !(row.kind === "session" && typeof status === "string" && FINISHED_CLASS.has(status));
}

/** A page of classic rows, served to a personalised learner. */
function onOffer(rows: LearningRecommendation[]): LearningRecommendation[] {
  const kept = rows.filter(stillOnOffer);
  const removed = rows.length - kept.length;
  return removed === 0 ? rows : kept.map((row) => ({ ...row, totalCount: Math.max(kept.length, row.totalCount - removed) }));
}

export function normalizeTitle(value: string): string {
  return value.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * A title as its words, one space apart — what SQL's
 * `learning_text_wordline` (234) compares, so "structure — free",
 * "structure - free" and "structure free" are the same title here too
 * (S7-N1). Everything outside [a-z0-9+#.] separates words.
 */
export function titleWords(value: string): string {
  return value.normalize("NFKC").toLowerCase().replace(/[^a-z0-9+#.]+/g, " ").trim();
}

/** The row's title IS the query: exactly (case, width, spacing), or word for word. */
export function isExactTitle(title: string, query: string): boolean {
  const wanted = normalizeTitle(query);
  if (!wanted) return false;
  if (normalizeTitle(title) === wanted) return true;
  const words = titleWords(query);
  return words !== "" && titleWords(title) === words;
}

/**
 * Put back any strong exact match the personalized ranking lost, and lift
 * any it holds lower down. Pure. "Strong exact match" = a result whose title
 * is the query (see `isExactTitle`), from the classic first page or from the
 * personalized page itself. Exact matches lead, in classic order; order among
 * the rest is the personalized order; nothing personalized is removed except
 * to keep the page at `limit`. A page whose exact matches already lead is
 * returned untouched.
 */
export function keepExactMatches(
  personalized: LearningRecommendation[],
  classic: LearningRecommendation[],
  query: string,
  limit: number,
): LearningRecommendation[] {
  if (!normalizeTitle(query)) return personalized;
  const key = (row: LearningRecommendation) => `${row.kind}:${row.entityId}`;
  const exact = (row: LearningRecommendation) => isExactTitle(row.title, query) && stillOnOffer(row);
  const present = new Map(personalized.map((row) => [key(row), row]));
  const missing = classic.filter((row) => exact(row) && !present.has(key(row)));
  // Held on the personalized page: classic order first, then the personalized order.
  const classicOrder = new Map(classic.map((row, i) => [key(row), i]));
  const held = personalized.filter(exact).sort((a, b) =>
    (classicOrder.get(key(a)) ?? Infinity) - (classicOrder.get(key(b)) ?? Infinity));
  if (missing.length === 0 && held.every((row, i) => personalized[i] === row)) return personalized;

  if (missing.length === 0) {
    // A pure reorder within the page: same rows, same total.
    const lifted = new Set(held.map(key));
    return [...held, ...personalized.filter((row) => !lifted.has(key(row)))];
  }
  const front = [...missing, ...held].sort((a, b) =>
    (classicOrder.get(key(a)) ?? Infinity) - (classicOrder.get(key(b)) ?? Infinity));
  const lifted = new Set(front.map(key));
  const rows = [...front, ...personalized.filter((row) => !lifted.has(key(row)))].slice(0, Math.max(limit, front.length));
  const total = Math.max(personalized[0]?.totalCount ?? 0, classic[0]?.totalCount ?? 0, rows.length);
  return rows.map((row) => ({ ...row, totalCount: total }));
}

export async function personalizedLearningRecommendations(
  input: RecommendationsInput,
  deps: PersonalizedDeps = defaultDeps(),
): Promise<RecommendationsPage> {
  const automatic = !input.query?.trim() && !input.vertical;
  const common: ListInput = {
    query: input.query, vertical: input.vertical, language: input.language,
    limit: input.limit, offset: (input.page - 1) * input.limit,
  };
  const empty = (): RecommendationsPage => ({ items: [], page: input.page, limit: input.limit, total: 0, pages: 0 });
  const pageOf = (items: LearningRecommendation[], sections?: ResultSections): RecommendationsPage => {
    // A section row carries the MAIN total too, so an empty main list with
    // extras still reports its true (zero) count.
    const total = items[0]?.totalCount ?? 0;
    const page: RecommendationsPage = { items, page: input.page, limit: input.limit, total, pages: total === 0 ? 0 : Math.ceil(total / input.limit) };
    if (sections) page.sections = withoutMain(sections, items);
    return page;
  };
  // Classic, as the admin-off path defines it: no automatic cards, and
  // explicit search ranked without personalization.
  const classic = async (): Promise<RecommendationsPage> =>
    automatic ? empty() : pageOf(await deps.listExploreClassic(common));

  let active = false;
  try {
    active = await deps.active();
  } catch {
    active = false;
  }
  if (!active) return classic();

  const guardExact = !automatic && input.page === 1 && Boolean(input.query?.trim());
  // Started alongside, not after: it is both the exact-match reference and
  // the ready-made fallback, so a failure costs no second round trip. Never
  // rejects — a failed reference just means nothing to put back.
  const classicFirstPage: Promise<LearningRecommendation[] | null> | null = guardExact
    ? Promise.resolve().then(() => deps.listExploreClassic(common)).then((rows) => rows, () => null)
    : null;

  try {
    // ── The admin-on path as it stood before 227 ────────────────────────
    const strict = await deps.flag("enableStrictDomainRecommendations");
    if (automatic && !strict) return empty();
    const useTone = await deps.flag("enableRecommendationIntentTone");
    const useBehavior = await deps.flag("enableRecommendationBehaviorSignals");
    const hyperInput: HyperListInput = { ...common, useTone, useBehavior };

    // 239: AI first for an explicit query; never blocks or fails the search.
    if (!automatic && input.query?.trim() && deps.expand) {
      await withTimeout(Promise.resolve().then(() => deps.expand?.(input.query ?? "")), Math.min(1_500, deps.timeoutMs)).catch(() => undefined);
    }
    const hyper = Promise.resolve().then(() => (automatic ? deps.listStrict(hyperInput) : deps.listExplore(hyperInput)));
    const { main, sections } = splitSections(await withTimeout(hyper, deps.timeoutMs));
    if (!classicFirstPage) return pageOf(main, sections);
    const reference = await classicFirstPage;
    return pageOf(reference ? keepExactMatches(main, reference, input.query ?? "", input.limit) : main, sections);
  } catch (error) {
    deps.warn(
      `[recommendations] personalized ranking failed, serving classic ranking instead: ${error instanceof Error ? error.message : String(error)}`,
    );
    let fallback: RecommendationsPage;
    try {
      const ready = classicFirstPage ? await classicFirstPage : null;
      // HYPER's eligibility survives the fallback (see `stillOnOffer`).
      fallback = ready ? pageOf(onOffer(ready)) : automatic ? empty() : pageOf(onOffer(await deps.listExploreClassic(common)));
    } catch {
      fallback = empty();
    }
    classicFallbacks.add(fallback);
    return fallback;
  }
}
