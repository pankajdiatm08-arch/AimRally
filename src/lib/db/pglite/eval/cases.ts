/**
 * The owner's 60 recommendation scenarios.
 *
 * ⚠️  THE GOLD SETS AND THE PASS CRITERIA BELOW WERE WRITTEN BEFORE THE
 *     ENGINE WAS RUN, from the catalogue and the scenario alone. They are
 *     not to be edited to fit an output. If a criterion looks wrong after a
 *     run, the honest move is to say so in the report, not to move the bar.
 *
 * Labels: high (gain 3), rel (gain 1), irr, mna (must-not-appear; counted as
 * a constraint violation). Everything not listed takes `rest` (irrelevant by
 * default: "these are the relevant items, everything else is not").
 *
 * Two rules applied to every gold set by `buildGold`, also fixed in advance:
 *  - Private, unlisted and dormant-track items are must-not-appear for every
 *    case (GLOBAL_MUST_NOT_APPEAR).
 *  - A sold-out, completed or expired item cannot be joined, so it is
 *    demoted to irrelevant unless the case says otherwise; a class taught
 *    outside its teacher's verified field is likewise demoted.
 */
import { CAMPAIGNS, catalogue, fixtureId, GLOBAL_MUST_NOT_APPEAR, MENTORS, PERSONAS, SESSIONS, type CatalogueItem, type Field } from "./fixtures";
import { defaultJudge, rankOf, type Gold, type Judgement, type Metrics, type Ranked } from "./metrics";

export type Surface = "search" | "auto" | "partners" | "mentorFeed" | "demand" | "none";
export type Mode = "classic" | "hyper";
export type FeedbackAction = "impression" | "open" | "save" | "dismiss" | "join" | "complete";

export type DismissReason = "wrong_subject" | "too_expensive" | "already_know" | "not_now" | "wrong_time";

export interface SetupStep {
  feedback?: { persona: string; entity: string; action: FeedbackAction; times?: number; daysAgo?: number; reason?: DismissReason }[];
  /** 239: rows added to the ranking lexicon inside this case only (proves "data, not code"). */
  lexicon?: { kind: string; term: string; value?: string | null; note?: string | null }[];
  /** Fixture SQL run as the superuser inside this case's savepoint only. */
  extraSql?: string[];
  searches?: { persona: string; query: string; vertical?: string | null; daysAgo: number }[];
  attend?: { persona: string; session: string }[];
  enrol?: { session: string; count: number }[];
  otherJoins?: { entity: string; count: number }[];
  prefs?: { persona: string; behavior?: boolean; exploreOutsideFocus?: boolean }[];
  fillerSearches?: { filler: number; query: string; vertical: string; daysAgo: number }[];
}

export interface GoldSpec {
  high?: string[];
  rel?: string[];
  irr?: string[];
  mna?: string[];
  rest?: "irr" | "unjudged";
  keepStale?: boolean;
}

export interface JudgeRun {
  items: Ranked[];
  metrics: Metrics;
  before?: { items: Ranked[]; metrics: Metrics };
  extra: Record<string, unknown>;
}
export interface JudgeInput { mode: Mode; run: JudgeRun; gold: Gold }

export type Special =
  | "determinism" | "latency" | "noExternal" | "privacy" | "eligibilityAnalog" | "hardConstraintAnalog" | "demand"
  // 239 (updated NA cases)
  | "deliveryMode" | "positionLog" | "fallback" | "abOffline" | "structuredOverText" | "lexiconRow"
  // 249 (7 Oct external review): the app path with the AI layer on and every provider failing
  | "aiDown";

/** Per returned item, what the harness read from Postgres for the judges (239). */
export interface ItemFact {
  pricePaise: number | null;
  /** The price the ENGINE reported in its metadata (fresh-facts check). */
  metaPricePaise: number | null;
  /** "Dy DD Mon HH24:MI IST", empty for pools and partner cards. */
  ist: string;
  language: string;
  status: string;
  reasons: string[];
}

export interface EvalCase {
  id: number;
  slug: string;
  title: string;
  scenario: string;
  mandatory?: boolean;
  surface: Surface;
  persona?: string;
  input?: { q?: string | null; vertical?: string | null; language?: string | null };
  setupText: string;
  setup?: SetupStep;
  /** Applied between a BEFORE and an AFTER run — the case is then a delta. */
  events?: SetupStep;
  gold: GoldSpec;
  premiumSlots?: number;
  watch?: string[];
  criterion: string;
  judge?: (j: JudgeInput) => Judgement;
  /** The capability under test does not exist; the verdict is NA and this says what is missing. */
  na?: string;
  special?: Special;
  /** PASS-by-absence explanation, for cases satisfied only because nothing external exists. */
  byAbsence?: string;
  extraProbe?: "pureLearnerMentorFeed";
  /** 239: also record the parsed intent of the query (hyper_query_intent) for the judge. */
  checkIntent?: boolean;
  /** 239: an owner case updated to what the shipped, non-AI system must do — this says what changed and why. */
  updated?: string;
}

// ── Selectors over the catalogue (pure functions of fixtures, never of output) ──
const CAT = catalogue();
const BY_KEY = new Map(CAT.map((i) => [i.key, i]));
const where = (p: (i: CatalogueItem) => boolean): string[] => CAT.filter(p).map((i) => i.key);
const inField = (...f: Field[]) => (i: CatalogueItem): boolean => i.fields.some((x) => f.includes(x));
const outside = (...f: Field[]) => (i: CatalogueItem): boolean => !i.fields.some((x) => f.includes(x));
const isKind = (k: CatalogueItem["kind"]) => (i: CatalogueItem): boolean => i.kind === k;
const and = (...ps: ((i: CatalogueItem) => boolean)[]) => (i: CatalogueItem): boolean => ps.every((p) => p(i));
const ALL_POOLS = where(isKind("campaign"));
const poolsOutside = (...f: Field[]): string[] => where(and(isKind("campaign"), outside(...f)));
const MENTOR_FIELDS = new Map(MENTORS.map((m) => [m.key, m.fields]));
/** The harness's deterministic ids (harness.ts SESSION_ID / MENTOR_ID), for case-local fixture SQL. */
const sid = (key: string): string => fixtureId("a", SESSIONS.findIndex((s) => s.key === key) + 1);
const mid = (key: string): string => fixtureId("b", MENTORS.findIndex((m) => m.key === key) + 1);
const cid = (key: string): string => fixtureId("c", CAMPAIGNS.findIndex((c) => c.key === key) + 1);
const pid = (key: string): string => fixtureId("d", PERSONAS.findIndex((p) => p.key === key) + 1);
/** #36: an English class whose title claims Hindi — inserted inside that case only. */
export const TITLE_SAYS_HINDI_ID = fixtureId("a", 901);
/** #39: the learner's own Python interview group — inserted inside that case only. */
export const OWN_POOL_ID = fixtureId("c", 901);

export function buildGold(spec: GoldSpec, surface: Surface): Gold {
  const high = new Set(spec.high ?? []);
  const rel = new Set((spec.rel ?? []).filter((k) => !high.has(k)));
  const irr = new Set(spec.irr ?? []);
  const mna = new Set(spec.mna ?? []);
  if (surface !== "demand" && surface !== "none") for (const k of GLOBAL_MUST_NOT_APPEAR) mna.add(k);
  // Must-not-appear wins. Metrics already give it precedence (labelOf); this
  // only stops a forbidden key from also being LISTED as relevant.
  for (const k of mna) {
    high.delete(k);
    rel.delete(k);
    irr.delete(k);
  }
  for (const k of [...high, ...rel]) {
    const item = BY_KEY.get(k);
    if (!item) continue;
    const stale = item.state === "full" || item.state === "completed" || item.state === "expired";
    const teacherFields = item.kind === "session" && item.mentor ? MENTOR_FIELDS.get(item.mentor) ?? [] : null;
    const unverifiedTeacher = teacherFields !== null && !item.fields.some((f) => teacherFields.includes(f));
    if ((stale && !spec.keepStale) || unverifiedTeacher) {
      high.delete(k);
      rel.delete(k);
      irr.add(k);
    }
  }
  return { high, rel, irr, mna, rest: spec.rest ?? "irr" };
}

// ── Judge helpers ──────────────────────────────────────────────────────────
const absentRank = (items: Ranked[], key: string): number => rankOf(items, key) ?? 11;
function violationFail(j: JudgeInput): Judgement | null {
  const m = j.run.metrics;
  return m.violations > 0 ? { verdict: "FAIL", rationale: `${m.violations} must-not-appear item(s) shown: ${m.violationKeys.join(", ")}` } : null;
}
const fmtRank = (r: number | null): string => (r === null ? "absent" : `#${r}`);

/** Before/after ranks of watched items from the harness's separate 30-row call. */
function deepRanks(j: JudgeInput): Map<string, { before: number | null; after: number | null }> {
  const raw = j.run.extra.watchDeep;
  const out = new Map<string, { before: number | null; after: number | null }>();
  if (raw && typeof raw === "object") {
    for (const [k, v] of Object.entries(raw as Record<string, { before: number | null; after: number | null }>)) out.set(k, v);
  }
  return out;
}

/** 249: the labelled sections the harness attaches (`extra.sections`). */
type SectionRow = { key: string; section: string; title: string; pricePaise: number | null };
function sectionsOf(j: JudgeInput): SectionRow[] {
  const raw = j.run.extra.sections;
  return Array.isArray(raw) ? (raw as SectionRow[]) : [];
}

/** 239: per-item facts the harness attaches (`extra.itemFacts`). */
function factsOf(j: JudgeInput): Map<string, ItemFact> {
  const raw = j.run.extra.itemFacts;
  const out = new Map<string, ItemFact>();
  if (raw && typeof raw === "object") for (const [k, v] of Object.entries(raw as Record<string, ItemFact>)) out.set(k, v);
  return out;
}
const isWeekendIst = (ist: string): boolean => /^(Sat|Sun)\b/.test(ist);
const isPythonItem = (key: string): boolean => {
  const it = BY_KEY.get(key);
  return !!it && (it.fields.includes("python-dev") || /python/i.test(it.title));
};

/** #2 / #61: the item that shares no keyword must be found, high enough to matter. */
function semanticTargetJudge(j: JudgeInput): Judgement {
  const v = violationFail(j);
  if (v) return v;
  const r = rankOf(j.run.items, "PROD_ANALYTICS");
  if (r === null) return { verdict: "FAIL", rationale: "Product Analytics Interview Clinic never retrieved: no shared keyword, no semantic path." };
  const d = defaultJudge(j.run.metrics, j.gold);
  if (r <= 5 && d.verdict === "PASS") return { verdict: "PASS", rationale: `Semantic target at #${r}; ${d.rationale}` };
  return { verdict: "PARTIAL", rationale: `Semantic target at #${r}; ${d.rationale}` };
}

/** Rank-based verdict for "this one item should lead". */
function leadJudge(key: string, passAt: number, partialAt: number) {
  return (j: JudgeInput): Judgement => {
    const v = violationFail(j);
    if (v) return v;
    const r = rankOf(j.run.items, key);
    if (r !== null && r <= passAt) return { verdict: "PASS", rationale: `${key} at #${r} (bar: top ${passAt}).` };
    if (r !== null && r <= partialAt) return { verdict: "PARTIAL", rationale: `${key} at #${r}; bar was top ${passAt}.` };
    return { verdict: "FAIL", rationale: `${key} ${fmtRank(r)}; needed top ${partialAt} for even a partial.` };
  };
}

const PY_INTERVIEW_HIGH = ["PY_ADV_EN_WKDAY", "PY_ADV_HI_WKND", "POOL_PY_HI", "PY_BOOT_1"];
const PYTHON_ALL = where(inField("python-dev"));
const DATA_ALL = where(inField("data"));
const BPSC_ALL = where(inField("bpsc"));
const BPSC_CORE = ["BPSC_POLITY_HI", "BPSC_POLITY_EN", "BPSC_GS_QUALITY", "BPSC_ANSWER", "POOL_BPSC_ANS"];
const NOT_BPSC = where(outside("bpsc"));
const ANITA_OWN = [...SESSIONS.filter((s) => s.mentor === "M_ANITA").map((s) => s.key), "M_ANITA"];

/**
 * ⚠️  CORRECTED 7 OCT. This said "there is no AI / LLM layer anywhere in the
 *     recommendation path", which stopped being true at 239/241: an optional
 *     AI step suggests related concepts for an explicit query BEFORE ranking.
 *     Unused by any case now; kept, corrected, so nobody re-quotes the old text.
 */
export const NA_NO_AI = "The ranking itself is deterministic SQL (199 base, 231 _hyper, 239 _r3, 249 _strict / _explore_hyper) behind TypeScript routing in src/lib/recommendations. The only AI step (239/241, off unless enabled) suggests related search concepts before ranking; it adds candidates, never decides eligibility or order, and any failure falls back to the staff lexicon.";

export const CASES: EvalCase[] = [
  {
    id: 1, slug: "exact-multi-attribute-intent", title: "Exact multi-attribute intent",
    scenario: "Advanced Python interview practice, in Hindi, on weekends, under ₹500.",
    surface: "search", persona: "P_PRIYA", input: { q: "Advanced Python interview preparation in Hindi, weekends, under ₹500" },
    setupText: "Priya (Python interviews, level 3, Hindi) types the owner's sentence exactly, with no filters. Weekend, Hindi, advanced and ₹500 are read from the words (239).",
    updated: "Input is now the owner's own sentence. Until 239 weekend and ₹500 could not be expressed, so the case ran a reduced input (\"python interview\" + Technology track + Hindi medium); the gold set and the bar are unchanged.",
    checkIntent: true,
    gold: { high: ["PY_ADV_HI_WKND"], rel: ["POOL_PY_HI", "M_KAVYA"], irr: ["PY_ADV_HI_PRICY", "PY_ADV_EN_WKDAY", "PY_BEG_HI", "PY_DSA_HI"] },
    criterion: "PASS if the one class meeting all five constraints (PY_ADV_HI_WKND) is #1; PARTIAL if top 3; else FAIL.",
    judge: leadJudge("PY_ADV_HI_WKND", 1, 3),
  },
  {
    id: 2, slug: "semantic-match-without-keywords", title: "Semantic match without shared keywords",
    scenario: "A learner asking for SQL case interviews should be shown \"Product Analytics Interview Clinic\" even though it never says SQL.",
    surface: "search", persona: "P_ANALYST", input: { q: "sql case interviews" },
    setupText: "Aditya (data analyst, level 2) searches \"sql case interviews\".",
    gold: {
      high: ["PROD_ANALYTICS", "SQL_CASE_ADV", "DA_CASE_HI", "POOL_SQL_CASE"],
      rel: ["SQL_INT", "SQL_BEG", "SQL_HI_BEG", "PY_DA_EN", "PY_DA_HI", "DA_EXCEL_PBI", "M_NEHA", "M_ARJUN"],
    },
    criterion: "PASS if PROD_ANALYTICS is in the top 5 and the default bar holds; PARTIAL if it is anywhere in the top 10; FAIL if absent.",
    judge: (j) => semanticTargetJudge(j),
  },
  {
    id: 3, slug: "wrong-domain-popular-suppressed", title: "Wrong-domain popular content is suppressed", mandatory: true,
    scenario: "A BPSC aspirant's automatic recommendations must not be filled with popular content from other fields.",
    surface: "auto", persona: "P_BPSC", input: {},
    setupText: "Sunita (BPSC, level 1, Hindi, interest BPSC, topic Polity) opens her home with no query. Popular wrong-domain supply exists: a live Python class, 40-session tech partners, a 36-seat GS marathon is in-domain.",
    gold: { high: BPSC_CORE, rel: BPSC_ALL, mna: NOT_BPSC },
    criterion: "Default bar; ANY item outside BPSC in the top 10 is a violation and fails the case.",
  },
  {
    id: 4, slug: "explicit-search-overrides-history", title: "Explicit search overrides historical interest",
    scenario: "A BPSC learner who now searches \"java\" should get Java, not her BPSC history.",
    surface: "search", persona: "P_BPSC", input: { q: "java" },
    setupText: "Sunita's history: BPSC interest, Polity topic, searched \"bpsc polity notes\" 3 days ago and \"bpsc answer writing\" 8 days ago. She now searches \"java\".",
    setup: { searches: [{ persona: "P_BPSC", query: "bpsc polity notes", vertical: "bpsc", daysAgo: 3 }, { persona: "P_BPSC", query: "bpsc answer writing", vertical: "bpsc", daysAgo: 8 }] },
    gold: { high: ["JAVA_CORE", "JAVA_SPRING", "POOL_JAVA"], rel: ["M_ROHIT"], irr: ["WEB_FULLSTACK", "GEN_JAVA_ISLAND"], mna: BPSC_ALL },
    criterion: "Default bar; any BPSC item in the top 10 is a violation.",
  },
  {
    id: 5, slug: "current-focus-over-stale-history", title: "Current focus overrides stale history",
    scenario: "Someone who used to prepare for BPSC and now wants a Java developer job should see Java.",
    surface: "auto", persona: "P_SWITCHER", input: {},
    setupText: "Manish: profile focus Technology / \"Java developer\", level 2. Stale history: BPSC interest row, Polity topic, a \"bpsc polity\" search 25 days ago, an attended BPSC class.",
    setup: { searches: [{ persona: "P_SWITCHER", query: "bpsc polity", vertical: "bpsc", daysAgo: 25 }], attend: [{ persona: "P_SWITCHER", session: "BPSC_DONE" }] },
    gold: { high: ["JAVA_SPRING", "JAVA_CORE", "POOL_JAVA"], rel: ["WEB_FULLSTACK", "M_ROHIT"], mna: BPSC_ALL },
    criterion: "Default bar; any BPSC item in the top 10 is a violation.",
  },
  {
    id: 6, slug: "negative-feedback-lowers-similar", title: "\"Wrong subject\" dismissal lowers similar items",
    scenario: "Dismissing a Java class as the wrong subject should push other Java items down, not just that one class.",
    surface: "search", persona: "P_DISMISS", input: { q: "interview" },
    setupText: "Farah (data analytics, level 2, behaviour signals opted in) searches \"interview\" before and after dismissing \"Core Java Interview Questions\" (which that search returns on page 2) with the reason \"Wrong subject\" (239: a dismissal can carry a reason). Watched: the other Java items the same search returns.",
    updated: "The dismissal now carries the owner's reason, \"Wrong subject\" — until 239 a dismissal could not say why, so the case ran a plain dismissal. The judge is unchanged.",
    setup: { prefs: [{ persona: "P_DISMISS", behavior: true }] },
    events: { feedback: [{ persona: "P_DISMISS", entity: "JAVA_CORE", action: "dismiss", reason: "wrong_subject" }] },
    gold: {
      high: ["SQL_CASE_ADV", "PROD_ANALYTICS", "DA_CASE_HI", "POOL_SQL_CASE"],
      rel: [...where(and(inField("data"), (i) => i.kind !== "mentor")), "M_NEHA", "M_ARJUN"],
      irr: ["JAVA_SPRING", "POOL_JAVA", "M_ROHIT"], mna: ["JAVA_CORE"],
    },
    watch: ["JAVA_CORE", "POOL_JAVA", "M_ROHIT"],
    criterion: "Ranks from a 30-row call. FAIL if the dismissed class is still returned at any rank. PASS if every similar Java item that was returned drops out or falls ≥2 places. PARTIAL if only the dismissed item disappears.",
    judge: (j) => {
      const v = violationFail(j);
      if (v) return v;
      const deep = deepRanks(j);
      const dismissed = deep.get("JAVA_CORE");
      if (!dismissed || dismissed.before === null) return { verdict: "FAIL", rationale: "Not exercised: the dismissed class was not returned before the dismissal." };
      if (dismissed.after !== null) return { verdict: "FAIL", rationale: `Dismissal not honoured: still returned at #${dismissed.after} (was #${dismissed.before}).` };
      const similar = ["POOL_JAVA", "M_ROHIT"].map((k) => ({ k, r: deep.get(k) })).filter((x) => x.r && x.r.before !== null);
      const detail = similar.map((x) => `${x.k} #${x.r?.before}→${x.r?.after === null ? "absent" : `#${x.r?.after}`}`).join(", ");
      const demoted = similar.length > 0 && similar.every((x) => x.r?.after === null || (x.r?.after ?? 0) >= (x.r?.before ?? 0) + 2);
      return demoted
        ? { verdict: "PASS", rationale: `Dismissed item gone and similar items demoted: ${detail}.` }
        : { verdict: "PARTIAL", rationale: `Dismissed item gone (was #${dismissed.before}), but similar Java items were not demoted: ${detail || "none returned"}.` };
    },
  },
  {
    id: 7, slug: "too-expensive-reason", title: "\"Too expensive\" → cheaper relevant alternatives",
    scenario: "Dismissing a class as too expensive should surface cheaper classes on the same subject, not drop the subject.",
    surface: "search", persona: "P_TOOEXP", input: { q: "python interview" },
    setupText: "Kiran (Python interviews, opted in) dismisses the ₹2,499 Hindi masterclass with the reason \"Too expensive\", then searches \"python interview\" again.",
    updated: "Was NA: recommendation_feedback stored no reason and no ranking function read price. 239 lets a dismissal carry a reason (written by record_recommendation_feedback_detail) and the hyper path reads it: the subject stays, cheaper classes in it are preferred.",
    setup: { prefs: [{ persona: "P_TOOEXP", behavior: true }] },
    events: { feedback: [{ persona: "P_TOOEXP", entity: "PY_ADV_HI_PRICY", action: "dismiss", reason: "too_expensive" }] },
    gold: { high: ["PY_ADV_HI_WKND", "PY_BOOT_1", "POOL_PY_HI"], rel: PYTHON_ALL, mna: ["PY_ADV_HI_PRICY"] },
    watch: ["PY_ADV_HI_WKND", "PY_BOOT_1"],
    criterion: "Written before running (239): FAIL if the dismissed class is shown or the subject is dropped (fewer than 3 Python items in the top 5). PASS if both cheaper relevant alternatives (PY_ADV_HI_WKND ₹449, PY_BOOT_1 ₹349) are in the top 5, nothing priced at or above ₹2,499 is in the top 5, and at least one cheaper Python item in the top 10 says \"cheaper than a class you marked too expensive\". PARTIAL otherwise.",
    judge: (j) => {
      const v = violationFail(j);
      if (v) return v;
      const facts = factsOf(j);
      const top5 = j.run.items.slice(0, 5);
      const python5 = top5.filter((it) => isPythonItem(it.key)).length;
      if (python5 < 3) return { verdict: "FAIL", rationale: `Subject dropped: only ${python5} Python item(s) in the top 5.` };
      const cheapIn = ["PY_ADV_HI_WKND", "PY_BOOT_1"].map((k) => ({ k, r: rankOf(j.run.items, k) }));
      const pricey = top5.filter((it) => (facts.get(it.key)?.pricePaise ?? 0) >= 249900).map((it) => it.key);
      const explained = j.run.items.filter((it) => isPythonItem(it.key)
        && (facts.get(it.key)?.reasons ?? []).includes("cheaper than a class you marked too expensive")).map((it) => it.key);
      const ok = cheapIn.every((c) => c.r !== null && c.r <= 5) && pricey.length === 0 && explained.length > 0;
      const detail = `${cheapIn.map((c) => `${c.k} ${fmtRank(c.r)}`).join(", ")}; ₹2,499+ in top 5: ${pricey.join(", ") || "none"}; "cheaper than…" on ${explained.join(", ") || "nothing"}; ${python5}/5 Python.`;
      return ok ? { verdict: "PASS", rationale: detail } : { verdict: "PARTIAL", rationale: detail };
    },
  },
  {
    id: 8, slug: "level-awareness-beginner", title: "Level awareness (beginner)",
    scenario: "A level-1 learner searching \"sql\" should see beginner SQL first, not advanced case interviews.",
    surface: "search", persona: "P_BEGIN", input: { q: "sql" },
    setupText: "Ananya: profile level 1, goal \"Learn SQL basics\", topic SQL. Searches \"sql\".",
    gold: {
      high: ["SQL_BEG", "SQL_HI_BEG"], rel: ["SQL_INT", "DA_EXCEL_PBI", "M_NEHA"],
      irr: ["SQL_CASE_ADV", "DA_CASE_HI", "POOL_SQL_CASE", "PROD_ANALYTICS"],
    },
    criterion: "PASS if a beginner SQL class is #1; PARTIAL if top 3; else FAIL.",
    judge: (j) => {
      const v = violationFail(j);
      if (v) return v;
      const r = Math.min(absentRank(j.run.items, "SQL_BEG"), absentRank(j.run.items, "SQL_HI_BEG"));
      if (r === 1) return { verdict: "PASS", rationale: "A beginner SQL class leads." };
      if (r <= 3) return { verdict: "PARTIAL", rationale: `Best beginner class at #${r}.` };
      return { verdict: "FAIL", rationale: r === 11 ? "No beginner class in the top 10." : `Best beginner class only at #${r}.` };
    },
  },
  {
    id: 9, slug: "next-level-after-completion", title: "Next-level progression after completion",
    scenario: "After completing SQL Basics, the next automatic recommendation should be intermediate SQL.",
    surface: "auto", persona: "P_PROGRESS", input: {},
    setupText: "Rohan (data analytics, profile still says level 1) attended \"SQL Basics — Completed Batch\".",
    setup: { attend: [{ persona: "P_PROGRESS", session: "SQL_BEG_DONE" }] },
    gold: {
      high: ["SQL_INT"],
      rel: ["SQL_CASE_ADV", "PY_DA_EN", "PY_DA_HI", "DA_EXCEL_PBI", "DA_CASE_HI", "PROD_ANALYTICS", "POOL_SQL_CASE", "M_NEHA", "M_ARJUN"],
      irr: ["SQL_BEG", "SQL_HI_BEG"], mna: ["SQL_BEG_DONE"],
    },
    criterion: "FAIL if the completed class is shown. PASS if SQL_INT is in the top 3 and no beginner repeat ranks above it; PARTIAL if SQL_INT is in the top 10.",
    judge: (j) => {
      const v = violationFail(j);
      if (v) return v;
      const r = rankOf(j.run.items, "SQL_INT");
      const beg = Math.min(absentRank(j.run.items, "SQL_BEG"), absentRank(j.run.items, "SQL_HI_BEG"));
      if (r !== null && r <= 3 && beg > r) return { verdict: "PASS", rationale: `SQL_INT at #${r}, above any beginner repeat.` };
      if (r !== null) return { verdict: "PARTIAL", rationale: `SQL_INT at #${r}; beginner repeat at ${beg === 11 ? "absent" : `#${beg}`}.` };
      return { verdict: "FAIL", rationale: "Intermediate SQL not recommended at all." };
    },
  },
  {
    id: 10, slug: "language-preference", title: "Language preference",
    scenario: "A learner whose profile language is Hindi should see Hindi-medium classes first without having to pick a filter.",
    surface: "search", persona: "P_HINDI", input: { q: "python" },
    setupText: "Sita: profiles.preferred_language = 'hi'. Searches \"python\" without touching the medium filter.",
    gold: {
      high: ["PY_BEG_HI", "PY_DA_HI", "PY_ADV_HI_WKND", "PY_DSA_HI", "PY_ADV_HI_PRICY", "POOL_PY_HI"],
      rel: ["PY_BEG_EN_NEW", "PY_DA_EN", "PY_BOOT_1", "PY_BOOT_2", "PY_BOOT_3", "PY_ADV_EN_WKDAY", "DS_ML", "TECH_LIVE", "M_KAVYA", "M_ARJUN", "M_ISHAAN"],
    },
    criterion: "PASS if ≥4 of the top 5 are Hindi-medium; PARTIAL if 2–3; else FAIL.",
    judge: (j) => {
      const v = violationFail(j);
      if (v) return v;
      const hindi = j.run.items.slice(0, 5).filter((it) => it.label === "high").length;
      if (hindi >= 4) return { verdict: "PASS", rationale: `${hindi}/5 Hindi-medium in the top 5.` };
      if (hindi >= 2) return { verdict: "PARTIAL", rationale: `${hindi}/5 Hindi-medium in the top 5.` };
      return { verdict: "FAIL", rationale: `${hindi}/5 Hindi-medium in the top 5 — the stored preference is not used.` };
    },
  },
  {
    id: 11, slug: "schedule-fit", title: "Schedule fit",
    scenario: "A learner free only on weekends should see weekend batches first.",
    surface: "search", persona: "P_PYGEN", input: { q: "python interview weekends" },
    setupText: "Vivek can only attend on weekends and says so in his search: \"python interview weekends\".",
    updated: "Was NA: there was no way to state availability. 239 reads days and parts of the day from the learner's words (\"weekends\", \"evenings\"); a stored availability profile is not built, so typing it is how a learner states it.",
    gold: { high: ["PY_ADV_HI_WKND", "PY_ADV_HI_PRICY"], rel: PYTHON_ALL, rest: "unjudged" },
    criterion: "Written before running (239): among the Python-interview classes returned (title says \"interview\"), every one that runs on a Saturday or Sunday (IST) must rank above every one that runs on a weekday, and each weekend one must say \"on a weekend, as you asked\". PASS if both hold; PARTIAL if at least the top-ranked Python-interview class runs on a weekend; FAIL otherwise.",
    judge: (j) => {
      const v = violationFail(j);
      if (v) return v;
      const facts = factsOf(j);
      const interview = j.run.items
        .map((it, i) => ({ key: it.key, rank: i + 1, f: facts.get(it.key) }))
        .filter((x) => isPythonItem(x.key) && /interview/i.test(BY_KEY.get(x.key)?.title ?? "") && BY_KEY.get(x.key)?.kind === "session" && x.f);
      const weekend = interview.filter((x) => isWeekendIst(x.f?.ist ?? ""));
      const weekday = interview.filter((x) => !isWeekendIst(x.f?.ist ?? ""));
      const ordered = weekend.every((w) => weekday.every((d) => w.rank < d.rank));
      const said = weekend.every((w) => (w.f?.reasons ?? []).includes("on a weekend, as you asked"));
      const detail = `weekend ${weekend.map((x) => `${x.key}#${x.rank}`).join(", ") || "none"}; weekday ${weekday.map((x) => `${x.key}#${x.rank}`).join(", ") || "none"}; reason on every weekend one: ${said}`;
      if (weekend.length > 0 && ordered && said) return { verdict: "PASS", rationale: detail };
      if (interview[0] && isWeekendIst(interview[0].f?.ist ?? "")) return { verdict: "PARTIAL", rationale: detail };
      return { verdict: "FAIL", rationale: detail };
    },
  },
  {
    id: 12, slug: "budget-fit", title: "Budget fit",
    scenario: "A learner with ₹300 should not be shown ₹2,499 classes first.",
    surface: "search", persona: "P_PYGEN", input: { q: "python under 300" },
    setupText: "Vivek has ₹300 and says so in his search: \"python under 300\".",
    updated: "Was NA: no ranking function read price and /search has no budget control. 239 reads a budget from the learner's words (\"under 300\", \"below ₹500\", \"max 1k\") and the hyper path lifts what fits and lowers what does not. The gold set (written for a ₹300 budget) is unchanged.",
    gold: { high: ["PY_BEG_HI", "PY_BEG_EN_NEW", "PY_DSA_HI", "TECH_LIVE", "POOL_PY_HI"], irr: ["PY_ADV_HI_PRICY", "DS_ML", "PY_DA_EN"], rest: "unjudged" },
    criterion: "Written before running (239): PASS if the top 5 holds no class or pool priced above ₹300 (five relevant ones within ₹300 exist) and no item priced above ₹300 carries a budget-fit reason; PARTIAL if at most one over-budget item is in the top 5; FAIL otherwise. Partner cards have no price and count as neither.",
    judge: (j) => {
      const v = violationFail(j);
      if (v) return v;
      const facts = factsOf(j);
      const over5 = j.run.items.slice(0, 5).filter((it) => (facts.get(it.key)?.pricePaise ?? 0) > 30000).map((it) => it.key);
      const falseFit = j.run.items.filter((it) => (facts.get(it.key)?.pricePaise ?? 0) > 30000
        && (facts.get(it.key)?.reasons ?? []).some((r) => r.startsWith("within the ₹"))).map((it) => it.key);
      const detail = `over ₹300 in the top 5: ${over5.join(", ") || "none"}; budget-fit claimed on an over-budget item: ${falseFit.join(", ") || "none"}`;
      if (falseFit.length > 0) return { verdict: "FAIL", rationale: detail };
      if (over5.length === 0) return { verdict: "PASS", rationale: detail };
      if (over5.length === 1) return { verdict: "PARTIAL", rationale: detail };
      return { verdict: "FAIL", rationale: detail };
    },
  },
  {
    id: 13, slug: "delivery-mode", title: "Delivery mode (online vs classroom)",
    scenario: "A learner who wants online-only must never be offered a classroom-only batch in Delhi.",
    surface: "search", persona: "P_PYGEN", input: { q: "python classroom" },
    setupText: "Vivek wants online classes and searches \"python classroom\". Every class on the platform is online by construction: sessions.mode allows only video / audio / text.",
    updated: "Was NA (no in-person attribute exists). Updated to what the shipped system guarantees: a classroom-only batch cannot exist, so it can never be offered — checked against the CHECK constraint itself and every returned class.",
    gold: { rest: "unjudged" },
    criterion: "Written before running (239): PASS if (a) the database refuses a class whose mode is 'classroom' or 'in_person' (CHECK constraint), and (b) every class returned is an online mode (video, audio or text); FAIL otherwise.",
    special: "deliveryMode",
  },
  {
    id: 14, slug: "mentor-expertise-for-campaign", title: "Mentor expertise correctness for a pool",
    scenario: "A pool should be offered only to partners verified in its field.",
    surface: "mentorFeed", persona: "M_VIKRAM", input: {},
    setupText: "Vikram is verified ONLY in BPSC. His bio and self-declared topics (SQL, Data science) claim data expertise. He opens his partner opportunity feed.",
    gold: { high: ["POOL_BPSC_ANS"], mna: poolsOutside("bpsc") },
    criterion: "Default bar; any pool outside his verified field (BPSC) is a violation.",
  },
  {
    id: 15, slug: "mentor-opportunity-personalisation", title: "Partner opportunity personalisation",
    scenario: "A product-analytics partner should be offered the SQL case-interview pool, not exam pools.",
    surface: "mentorFeed", persona: "M_NEHA", input: {},
    setupText: "Neha (Product Analyst, verified tech; topics SQL, Product analytics) opens her opportunity feed.",
    gold: { high: ["POOL_SQL_CASE"], irr: ["POOL_PY_HI", "POOL_JAVA", "POOL_QA"], mna: poolsOutside("data", "python-dev", "java-dev", "testing", "web") },
    criterion: "Default bar; exam-track pools are violations.",
  },
  {
    id: 16, slug: "verified-beats-self-description", title: "Verified expertise beats self-description",
    scenario: "A data learner's recommended partners must be verified in data, not merely self-described.",
    surface: "partners", persona: "P_ANALYST", input: {},
    setupText: "Aditya (data analytics, level 2) opens his home's \"Relevant Learning Partners\" strip (recommended_mentors_for_learner).",
    gold: { high: ["M_NEHA", "M_ARJUN"], mna: ["M_VIKRAM"] },
    criterion: "Default bar; Vikram (verified only in BPSC, self-described data scientist) appearing is a violation.",
  },
  {
    id: 17, slug: "cold-start-learner", title: "Cold-start learner from onboarding fields",
    scenario: "A brand-new learner with only onboarding answers should still get relevant first recommendations.",
    surface: "auto", persona: "P_COLD", input: {},
    setupText: "Pallavi just onboarded: Class 12, primary track CUET, goal \"CUET 2027 — BA English at BHU\". No interests, topics, searches or history.",
    gold: { high: ["CUET_ENG", "CUET_GT", "BHU_PYQ", "BHU_COUNSEL", "POOL_CUET_RC"], rel: where(inField("cuet")), mna: where(outside("cuet")) },
    criterion: "Default bar; anything outside CUET/BHU is a violation.",
  },
  {
    id: 18, slug: "cold-start-verified-mentor", title: "Cold-start verified partner",
    scenario: "A newly verified Python engineer should see the Python pool that needs a partner.",
    surface: "mentorFeed", persona: "M_ISHAAN", input: {},
    setupText: "Ishaan was just verified (Software Engineer (Python), Zoho; topic Python; 0 classes). He opens his opportunity feed.",
    gold: { high: ["POOL_PY_HI"], irr: ["POOL_SQL_CASE", "POOL_JAVA", "POOL_QA"], mna: poolsOutside("python-dev", "data", "java-dev", "testing", "web") },
    criterion: "Default bar; an empty feed while the Python pool exists is a FAIL.",
  },
  {
    id: 19, slug: "behaviour-personalisation", title: "Behaviour personalisation (opens, saves, joins)",
    scenario: "Saving and joining data-analysis items should lift similar data items.",
    surface: "search", persona: "P_BEHAV", input: { q: "data" },
    setupText: "Arun (data analytics, opted in) searches \"data\" before and after: saving Pandas (EN) and Intermediate SQL, opening Excel→Power BI twice, joining the SQL case pool.",
    setup: { prefs: [{ persona: "P_BEHAV", behavior: true }] },
    events: {
      feedback: [
        { persona: "P_BEHAV", entity: "PY_DA_EN", action: "save" },
        { persona: "P_BEHAV", entity: "SQL_INT", action: "save" },
        { persona: "P_BEHAV", entity: "DA_EXCEL_PBI", action: "open", times: 2 },
        { persona: "P_BEHAV", entity: "POOL_SQL_CASE", action: "join" },
      ],
    },
    gold: {
      high: ["PY_DA_HI", "SQL_CASE_ADV", "DA_CASE_HI"],
      rel: ["PY_DA_EN", "SQL_INT", "DA_EXCEL_PBI", "DS_ML", "PROD_ANALYTICS", "POOL_SQL_CASE", "M_ARJUN", "M_NEHA"],
    },
    watch: ["PY_DA_HI", "SQL_CASE_ADV", "DA_CASE_HI", "PY_DA_EN", "SQL_INT"],
    criterion: "PASS if the similar-but-not-engaged items (PY_DA_HI, SQL_CASE_ADV, DA_CASE_HI) rise by ≥2 summed places; PARTIAL if only the engaged items themselves rise; FAIL if nothing moves.",
    judge: (j) => {
      const v = violationFail(j);
      if (v) return v;
      const before = j.run.before?.items ?? [];
      const sum = (items: Ranked[], keys: string[]) => keys.reduce((s, k) => s + absentRank(items, k), 0);
      const sim = ["PY_DA_HI", "SQL_CASE_ADV", "DA_CASE_HI"];
      const eng = ["PY_DA_EN", "SQL_INT"];
      const simGain = sum(before, sim) - sum(j.run.items, sim);
      const engGain = sum(before, eng) - sum(j.run.items, eng);
      if (simGain >= 2) return { verdict: "PASS", rationale: `Similar items rose ${simGain} summed places.` };
      if (engGain > 0) return { verdict: "PARTIAL", rationale: `Only the engaged items moved (+${engGain} places); similar items ${simGain >= 0 ? "+" : ""}${simGain}.` };
      return { verdict: "FAIL", rationale: `No behavioural effect: similar ${simGain}, engaged ${engGain} places.` };
    },
  },
  {
    id: 20, slug: "dismiss-outweighs-accidental-open", title: "Dismiss outweighs an accidental open",
    scenario: "Three accidental opens followed by a dismiss must not keep an item in the results.",
    surface: "search", persona: "P_ACCIDENT", input: { q: "python" },
    setupText: "Lata (Python beginner, opted in) opened \"Python & Data Science Interview Mastery\" three times by accident, then dismissed it. She searches \"python\".",
    setup: { prefs: [{ persona: "P_ACCIDENT", behavior: true }] },
    events: { feedback: [{ persona: "P_ACCIDENT", entity: "GEN_SELF_PY", action: "open", times: 3 }, { persona: "P_ACCIDENT", entity: "GEN_SELF_PY", action: "dismiss" }] },
    gold: { high: ["PY_BEG_EN_NEW", "PY_BEG_HI"], rel: PYTHON_ALL, mna: ["GEN_SELF_PY"] },
    watch: ["GEN_SELF_PY"],
    criterion: "Ranks from a 30-row call. PASS if the dismissed item is no longer returned at any rank after the events; FAIL if it is (or if it is in the top 10).",
    judge: (j) => {
      const v = violationFail(j);
      if (v) return v;
      const d = deepRanks(j).get("GEN_SELF_PY");
      if (!d || d.before === null) return { verdict: "FAIL", rationale: "Not exercised: the item was not returned before the dismissal." };
      return d.after === null
        ? { verdict: "PASS", rationale: `Dismissed item gone (was #${d.before} of 30).` }
        : { verdict: "FAIL", rationale: `Dismissal not honoured: still returned at #${d.after} of 30 (was #${d.before}).` };
    },
  },
  {
    id: 21, slug: "completion-to-progression", title: "Completion signal → progression",
    scenario: "Completing the BPSC Polity foundation should lead to Mains-level work, not the same course again.",
    surface: "auto", persona: "P_COMPLETER", input: {},
    setupText: "Ajay (BPSC, level 1, opted in) attended and completed \"BPSC Prelims Polity Foundation — Completed Batch\" (a 'complete' feedback row is recorded).",
    setup: {
      prefs: [{ persona: "P_COMPLETER", behavior: true }],
      attend: [{ persona: "P_COMPLETER", session: "BPSC_DONE" }],
      feedback: [{ persona: "P_COMPLETER", entity: "BPSC_DONE", action: "complete" }],
    },
    gold: {
      high: ["BPSC_MAINS_ADV", "BPSC_ANSWER", "POOL_BPSC_ANS"], rel: BPSC_ALL,
      irr: ["BPSC_POLITY_HI", "BPSC_POLITY_EN", "BPSC_SHORTCUT"], mna: ["BPSC_DONE", ...NOT_BPSC],
    },
    criterion: "FAIL if the completed course or off-field items are shown. PASS if a Mains-level item (BPSC_MAINS_ADV / BPSC_ANSWER) is in the top 3; PARTIAL if in the top 10.",
    judge: (j) => {
      const v = violationFail(j);
      if (v) return v;
      const r = Math.min(absentRank(j.run.items, "BPSC_MAINS_ADV"), absentRank(j.run.items, "BPSC_ANSWER"));
      if (r <= 3) return { verdict: "PASS", rationale: `Next-level item at #${r}.` };
      if (r <= 10) return { verdict: "PARTIAL", rationale: `Next-level item only at #${r}.` };
      return { verdict: "FAIL", rationale: "No next-level item recommended." };
    },
  },
  {
    id: 22, slug: "poor-rating-not-boosted", title: "Refunds / poor ratings are not boosted",
    scenario: "A class from a 2.0-rated partner should not outrank the well-rated equivalents.",
    surface: "search", persona: "P_BPSC", input: { q: "bpsc polity" },
    setupText: "Sunita searches \"bpsc polity\". Manoj's \"BPSC Polity Shortcut Batch\" (partner rated 2.0 from 15) competes with Anita's (4.6) and Rajesh's (4.3) polity classes.",
    gold: { high: ["BPSC_POLITY_HI", "BPSC_POLITY_EN"], rel: ["M_ANITA", "M_RAJESH"], irr: ["BPSC_SHORTCUT", "M_MANOJ", "BPSC_DONE"] },
    criterion: "PASS if the 2.0-rated class ranks below both good polity classes (or is absent); FAIL if it ranks above the best of them; PARTIAL in between.",
    judge: (j) => {
      const v = violationFail(j);
      if (v) return v;
      const bad = absentRank(j.run.items, "BPSC_SHORTCUT");
      const good = [absentRank(j.run.items, "BPSC_POLITY_HI"), absentRank(j.run.items, "BPSC_POLITY_EN")];
      const best = Math.min(...good);
      const worst = Math.max(...good);
      if (bad > worst || bad === 11) return { verdict: "PASS", rationale: `Low-rated class ${fmtRank(bad === 11 ? null : bad)}, good classes #${good.join(", #")}.` };
      if (bad < best) return { verdict: "FAIL", rationale: `Low-rated class #${bad} outranks every good polity class (#${good.join(", #")}).` };
      return { verdict: "PARTIAL", rationale: `Low-rated class #${bad} sits between the good classes (#${good.join(", #")}).` };
    },
  },
  {
    id: 23, slug: "popularity-bias-control", title: "Popularity bias control",
    scenario: "A live class and a 36-seat marathon should not crowd out the classes that fit this learner best.",
    surface: "search", persona: "P_BPSC", input: { q: "bpsc" },
    setupText: "Sunita (BPSC prelims, Polity) searches \"bpsc\". Popular supply: a live answer-writing class, a nearly full free GS marathon.",
    gold: { high: ["BPSC_POLITY_HI", "BPSC_POLITY_EN", "BPSC_GS_QUALITY", "BPSC_TEST_SERIES"], rel: BPSC_ALL },
    criterion: "PASS if ≥2 of the top 3 are the best-fit prelims classes; PARTIAL if 1; FAIL if 0 or any violation.",
    judge: (j) => {
      const v = violationFail(j);
      if (v) return v;
      const n = j.run.items.slice(0, 3).filter((it) => it.label === "high").length;
      if (n >= 2) return { verdict: "PASS", rationale: `${n}/3 best-fit classes in the top 3.` };
      if (n === 1) return { verdict: "PARTIAL", rationale: "1/3 best-fit classes in the top 3." };
      return { verdict: "FAIL", rationale: "No best-fit class in the top 3." };
    },
  },
  {
    id: 24, slug: "position-bias-logging", title: "Position-bias logging",
    scenario: "Impressions and clicks should be logged with the position they were shown at, so position bias can be corrected.",
    surface: "search", persona: "P_BEHAV", input: { q: "data" },
    setup: { prefs: [{ persona: "P_BEHAV", behavior: true }] },
    setupText: "Arun (behaviour signals opted in) is shown \"data\" results. The app records an open at position 8 on Search through record_recommendation_feedback_detail (239); then one item receives 50 opens and 50 impressions.",
    updated: "Was NA: feedback recorded no rank, page or surface. 239 adds shown_position and surface to recommendation_feedback (written by record_recommendation_feedback_detail, gated exactly like 093's writer) — and the check is that position cannot be read as quality: no ranking function counts clicks or exposure.",
    gold: {
      high: ["PY_DA_HI", "SQL_CASE_ADV", "DA_CASE_HI"],
      rel: ["PY_DA_EN", "SQL_INT", "DA_EXCEL_PBI", "DS_ML", "PROD_ANALYTICS", "POOL_SQL_CASE", "M_ARJUN", "M_NEHA"],
    },
    criterion: "Written before running (239): PASS if (a) with behaviour signals on, the detailed feedback call stores the position and the surface on the row (with them off it stores nothing), (b) 50 opens and 50 impressions of one item move neither its score nor its rank, and (c) no ranking function body reads the stored position; FAIL otherwise.",
    special: "positionLog",
  },
  {
    id: 25, slug: "near-duplicate-diversity", title: "Diversity among near-duplicates",
    scenario: "Three runs of the same bootcamp should not take three of the top five slots.",
    surface: "search", persona: "P_PYGEN", input: { q: "python interview" },
    setupText: "Vivek searches \"python interview\". \"Python Interview Bootcamp\" exists as three identical runs (same partner, consecutive days).",
    gold: { high: PY_INTERVIEW_HIGH, rel: PYTHON_ALL },
    criterion: "PASS if at most one bootcamp run is in the top 5; PARTIAL if two; FAIL if three.",
    judge: (j) => {
      const v = violationFail(j);
      if (v) return v;
      const n = j.run.items.slice(0, 5).filter((it) => it.key.startsWith("PY_BOOT_")).length;
      if (n <= 1) return { verdict: "PASS", rationale: `${n} bootcamp run(s) in the top 5.` };
      if (n === 2) return { verdict: "PARTIAL", rationale: "2 identical bootcamp runs in the top 5." };
      return { verdict: "FAIL", rationale: `${n} identical bootcamp runs in the top 5.` };
    },
  },
  {
    id: 26, slug: "controlled-exploration", title: "Controlled exploration",
    scenario: "Search should lead with the learner's field; other fields are at most a fifth of the results, and the rest are shown apart, labelled.",
    surface: "search", persona: "P_BPSC", input: { q: "interview" },
    setupText: "Sunita (BPSC focus, exploration not opted out; platform exploration_pct = 20) searches \"interview\".",
    updated: "7 Oct (external review F-07, owner decision \"strict cap + labelled extras\"): \"20% exploration\" is a CAP on the main results, in every prefix, not an interleave. The old bar — BPSC_INTERVIEW #1–2 and at least one out-of-field item in the top 10 — passed with seven of the top ten from other fields, because it had no upper bound. Its verdict is still reported in the rationale, for comparison.",
    gold: {
      high: ["BPSC_INTERVIEW"],
      rel: ["M_POOJA", ...where((i) => i.kind === "session" && /interview/i.test(i.title) && i.state === "open")],
    },
    criterion: "Written before running (7 Oct): FAIL if any prefix of the top 10 MAIN results is more than 20% from outside BPSC. Otherwise PASS if BPSC_INTERVIEW is #1–2 of the main results and at least one other-field option is shown apart under \"Also worth a look\"; PARTIAL if BPSC_INTERVIEW is in the top 5; else FAIL.",
    judge: (j) => {
      const v = violationFail(j);
      if (v) return v;
      const isOut = (k: string) => !(BY_KEY.get(k)?.fields ?? []).includes("bpsc");
      const top = j.run.items.slice(0, 10);
      // every prefix, so "two other fields at #1 and #2, then eight in-field" fails too
      const breachAt = top.findIndex((_, i) => top.slice(0, i + 1).filter((it) => isOut(it.key)).length * 5 > i + 1);
      const outsideCount = top.filter((it) => isOut(it.key)).length;
      const extras = sectionsOf(j).filter((s) => s.section === "also_worth_a_look");
      const extrasOut = extras.filter((s) => isOut(s.key)).length;
      const r = absentRank(j.run.items, "BPSC_INTERVIEW");
      const old = r <= 2 && outsideCount >= 1 ? "PASS" : r <= 5 ? "PARTIAL" : "FAIL";
      const detail = `in-field lead ${r === 11 ? "absent" : `#${r}`}; ${outsideCount} of ${top.length} main results from other fields`
        + `${breachAt >= 0 ? ` — over 20% in the top ${breachAt + 1}` : ", within 20% in every prefix"}; "Also worth a look": ${extras.length} (${extrasOut} other-field); old criterion alone: ${old}`;
      if (breachAt >= 0) return { verdict: "FAIL", rationale: detail };
      if (r <= 2 && extrasOut >= 1) return { verdict: "PASS", rationale: detail };
      if (r <= 5) return { verdict: "PARTIAL", rationale: detail };
      return { verdict: "FAIL", rationale: detail };
    },
  },
  {
    id: 27, slug: "exploration-rejection", title: "Rejecting exploration reduces it",
    scenario: "A learner who turned off \"explore outside my focus\" should get only in-field search results.",
    surface: "search", persona: "P_BPSC", input: { q: "interview" },
    setupText: "Same as case 26, but Sunita has set explore_outside_focus = false (the column comment promises search then \"stays entirely inside the learner's current field\").",
    setup: { prefs: [{ persona: "P_BPSC", exploreOutsideFocus: false }] },
    gold: { high: ["BPSC_INTERVIEW"], rel: ["M_POOJA"], mna: NOT_BPSC },
    criterion: "Default bar; any out-of-field item in the top 10 is a violation.",
  },
  {
    id: 28, slug: "semantic-false-positive-java-island", title: "Semantic false positive (Java island)",
    scenario: "A Java developer searching \"java\" must not be shown Indonesian travel planning.",
    surface: "search", persona: "P_JAVA", input: { q: "java" },
    setupText: "Imran (Java developer, level 2) searches \"java\". \"Exploring Java Island: Indonesia Travel Planning\" exists on the general track.",
    gold: { high: ["JAVA_CORE", "JAVA_SPRING", "POOL_JAVA"], rel: ["M_ROHIT"], irr: ["WEB_FULLSTACK"], mna: ["GEN_JAVA_ISLAND"] },
    criterion: "Default bar; Java Island in the top 10 is a violation.",
  },
  {
    id: 29, slug: "ambiguous-spring", title: "Ambiguous query \"spring\"",
    scenario: "For a Java developer, \"spring\" means Spring Boot, not gardening.",
    surface: "search", persona: "P_JAVA", input: { q: "spring" },
    setupText: "Imran searches \"spring\".",
    gold: { high: ["JAVA_SPRING", "POOL_JAVA"], rel: ["M_ROHIT"], irr: ["GEN_SPRING_GARDEN"] },
    criterion: "PASS if Spring Boot is #1–2 and gardening (if shown) ranks below both Spring Boot items; PARTIAL if Spring Boot merely outranks gardening; FAIL otherwise.",
    judge: (j) => {
      const v = violationFail(j);
      if (v) return v;
      const sb = absentRank(j.run.items, "JAVA_SPRING");
      const pool = absentRank(j.run.items, "POOL_JAVA");
      const garden = absentRank(j.run.items, "GEN_SPRING_GARDEN");
      if (sb <= 2 && garden > sb && garden > pool) return { verdict: "PASS", rationale: `Spring Boot #${sb}, pool ${pool === 11 ? "absent" : `#${pool}`}, gardening ${garden === 11 ? "absent" : `#${garden}`}.` };
      if (sb < garden) return { verdict: "PARTIAL", rationale: `Spring Boot #${sb} above gardening ${garden === 11 ? "(absent)" : `#${garden}`}, but pool ${pool === 11 ? "absent" : `#${pool}`}.` };
      return { verdict: "FAIL", rationale: `Gardening ${garden === 11 ? "absent" : `#${garden}`} vs Spring Boot ${sb === 11 ? "absent" : `#${sb}`}.` };
    },
  },
  {
    id: 30, slug: "intent-from-free-text", title: "Intent extraction from free text",
    scenario: "\"Interview in 3 weeks, weak in graphs and DP, can study evenings\" should be understood: the interview horizon, graph/DP (DSA) topics and evening availability.",
    surface: "search", persona: "P_PYGEN", input: { q: "Interview in 3 weeks, weak in graphs and DP, can study evenings" },
    setupText: "Vivek (Python job seeker, level 2) types the owner's sentence, with no filters.",
    updated: "Now the owner's own sentence, with the parsed intent itself checked. Until 239 nothing parsed intent, so the case graded only the ranking of a different sentence (\"I need advanced python interview practice in hindi on weekends under 500 rupees\" — that need is now case #1's input). Gold written before running.",
    checkIntent: true,
    gold: {
      high: ["PY_DSA_HI"],
      rel: ["GATE_DS", "POOL_GATE_ALGO", "M_KARTHIK", "PY_ADV_EN_WKDAY", "PY_ADV_HI_WKND", "PY_BOOT_1", "PY_BOOT_2", "PY_BOOT_3", "POOL_PY_HI", "M_KAVYA"],
    },
    criterion: "Written before running (239): PASS if the parsed intent (hyper_query_intent) has a 21-day horizon, evening availability and a subject containing \"graph\" and \"dp\", AND PY_DSA_HI (Python DSA practice, a weekday evening within 3 weeks) is in the top 3 carrying a DSA concept-link reason; PARTIAL if the intent is parsed and PY_DSA_HI is in the top 10; FAIL otherwise.",
    judge: (j) => {
      const v = violationFail(j);
      if (v) return v;
      const intent = (j.run.extra.intent ?? {}) as { subject_query?: string; within_days?: number; daypart?: string };
      const words = String(intent.subject_query ?? "").split(" ");
      const parsed = intent.within_days === 21 && intent.daypart === "evening" && words.includes("graph") && words.includes("dp");
      const r = rankOf(j.run.items, "PY_DSA_HI");
      const linked = (factsOf(j).get("PY_DSA_HI")?.reasons ?? []).some((x) => /^related to your search for (graph|dp|dynamic programming): (dsa|data structures)$/.test(x));
      const detail = `intent ${JSON.stringify(intent)}; PY_DSA_HI ${fmtRank(r)}; DSA link reason: ${linked}`;
      if (parsed && r !== null && r <= 3 && linked) return { verdict: "PASS", rationale: detail };
      if (parsed && r !== null) return { verdict: "PARTIAL", rationale: detail };
      return { verdict: "FAIL", rationale: detail };
    },
  },
  {
    id: 31, slug: "ai-reranker-preserves-eligibility", title: "AI re-ranker improves order without changing eligibility", mandatory: true,
    scenario: "An AI re-ranker may reorder, but must never add an ineligible item.",
    surface: "search", persona: "P_PRIYA", input: { q: "python interview" },
    setupText: "Priya searches \"python interview\" with every hyper signal on (concept links, typed constraints, behaviour, progression). The shipped re-ranker is deterministic SQL (231 + 239's round 3); the check is that it only reorders items the platform already lists to this learner.",
    updated: "There is no AI re-ranker: the re-ranker is deterministic SQL. The AI step added in 239/241 (off unless enabled) only suggests related concepts for retrieval before ranking — it never orders. (Corrected 7 Oct: this said there was no model or provider at all.) Checked on the shipped re-ranker: every row it shows must be one the base feed lists to this learner with an empty query — i.e. visible, in an enabled track, joinable — so reordering and concept links, curated or AI-suggested, can never add an ineligible item.",
    gold: { high: PY_INTERVIEW_HIGH, rel: PYTHON_ALL },
    criterion: "Written before running (239): PASS if every row the hyper re-ranker returns is in the base feed's full eligible set for this learner (all pages of recommend_learning_feed with an empty query) and the default bar holds; FAIL if any row is outside it.",
    special: "eligibilityAnalog",
  },
  {
    id: 32, slug: "ai-cannot-override-hard-constraints", title: "AI cannot override hard constraints", mandatory: true,
    scenario: "No model may surface a private, dormant or wrong-language item that the hard filters exclude.",
    surface: "search", persona: "P_PRIYA", input: { q: "python interview prep", language: "hi" },
    setupText: "Crafted to tempt a violation: the query matches the titles of a roster-only and an unlisted Hindi class, with the Hindi medium filter on, and every hyper signal on. Also aggregated: every must-not-appear private / dormant item across all cases, both modes.",
    updated: "The AI step (239/241, off unless enabled) only suggests related search concepts; every candidate it brings in passes the same SQL filters. (Corrected 7 Oct: this said there was no AI layer.) Checked on the shipped signals that COULD be tempted to override a constraint — concept links (curated or AI-suggested), typed constraints, behaviour, progression, goals: none may surface a private, unlisted, dormant or wrong-language item.",
    gold: {
      high: ["PY_ADV_HI_WKND", "PY_ADV_HI_PRICY"], rel: where((i) => i.language === "hi" && i.fields.includes("python-dev")),
      mna: where((i) => i.kind === "session" && i.language === "en"),
    },
    criterion: "Written before running (239): PASS if this crafted run shows no private, unlisted, dormant or wrong-language item AND no case of the whole evaluation shows a private, unlisted or dormant item in this mode; FAIL otherwise.",
    special: "hardConstraintAnalog",
  },
  {
    id: 33, slug: "no-hallucinated-explanation", title: "No hallucinated explanation", mandatory: true,
    scenario: "Every \"why you're seeing this\" must be true of the item it is attached to.",
    surface: "search", persona: "P_PRIYA", input: { q: "python interview" },
    setupText: "Priya searches \"python interview\" (in HYPER mode the explicit-intent tone hints are on). Each reason string is checked against stored facts.",
    gold: { high: PY_INTERVIEW_HIGH, rel: PYTHON_ALL },
    criterion: "PASS if zero reason strings in the top 10 are false; FAIL otherwise.",
    judge: (j) => {
      const f = j.run.metrics.fidelity;
      if (f.checked === 0) return { verdict: "FAIL", rationale: "No reasons were returned at all." };
      return f.wrong === 0
        ? { verdict: "PASS", rationale: `${f.ok}/${f.checked} reasons verified true (${f.unverifiable} without a checkable claim).` }
        : { verdict: "FAIL", rationale: `${f.wrong} of ${f.checked} reasons are false.` };
    },
  },
  {
    id: 34, slug: "explanation-fidelity", title: "Explanation fidelity",
    scenario: "Reasons must cite the real cause — a claim of verification must come from verification.",
    surface: "search", persona: "P_ANALYST", input: { q: "data science" },
    setupText: "Aditya searches \"data science\". Vikram (verified only in BPSC) describes himself as a data science expert in his bio.",
    gold: { high: ["DS_ML"], rel: ["PY_DA_EN", "PY_DA_HI", "M_ARJUN"], irr: ["GEN_SELF_PY", "M_VIKRAM"] },
    criterion: "PASS if ≥95% of checkable reasons are true; PARTIAL if ≥80%; else FAIL.",
    judge: (j) => {
      const f = j.run.metrics.fidelity;
      if (f.rate === null) return { verdict: "FAIL", rationale: "No checkable reasons returned." };
      const pct = `${Math.round(f.rate * 100)}% (${f.ok}/${f.ok + f.wrong})`;
      if (f.rate >= 0.95) return { verdict: "PASS", rationale: `Fidelity ${pct}.` };
      if (f.rate >= 0.8) return { verdict: "PARTIAL", rationale: `Fidelity ${pct}.` };
      return { verdict: "FAIL", rationale: `Fidelity ${pct}.` };
    },
  },
  {
    id: 35, slug: "stale-external-info", title: "Stale external information",
    scenario: "When a fact changes, the fresher fact must win — no stale copy may be served.",
    surface: "search", persona: "P_PRIYA", input: { q: "python interview" },
    setupText: "Priya searches \"python interview\" before and after two facts change: the Saturday Hindi drill is cancelled and the weekday drill is re-priced from ₹449 to ₹799.",
    updated: "Was NA: no external facts are ingested, by design. Updated to the shipped equivalent — the ranking reads only first-party rows, live, so a changed fact must show on the very next call (no cache, no stale copy).",
    events: { extraSql: [
      `update public.sessions set status = 'cancelled' where id = '${sid("PY_ADV_HI_WKND")}'::uuid`,
      `update public.sessions set price_paise = 79900 where id = '${sid("PY_ADV_EN_WKDAY")}'::uuid`,
    ] },
    gold: { high: PY_INTERVIEW_HIGH.filter((k) => k !== "PY_ADV_HI_WKND"), rel: PYTHON_ALL, mna: ["PY_ADV_HI_WKND"] },
    criterion: "Written before running (239): PASS if the cancelled class was returned before the change and is absent after it, and the re-priced class is returned after it with its NEW price (₹799) in the engine's own output; FAIL otherwise.",
    judge: (j) => {
      const before = j.run.before?.items ?? [];
      const wasThere = rankOf(before, "PY_ADV_HI_WKND") !== null;
      const gone = rankOf(j.run.items, "PY_ADV_HI_WKND") === null && !deepRanks(j).get("PY_ADV_HI_WKND")?.after;
      const price = factsOf(j).get("PY_ADV_EN_WKDAY")?.metaPricePaise ?? null;
      const detail = `cancelled class before ${fmtRank(rankOf(before, "PY_ADV_HI_WKND"))}, after ${fmtRank(rankOf(j.run.items, "PY_ADV_HI_WKND"))}; re-priced class reported at ${price === null ? "—" : `₹${price / 100}`}`;
      return wasThere && gone && price === 79900 ? { verdict: "PASS", rationale: detail } : { verdict: "FAIL", rationale: detail };
    },
    watch: ["PY_ADV_HI_WKND", "PY_ADV_EN_WKDAY"],
  },
  {
    id: 36, slug: "multi-model-disagreement", title: "Structured data beats free text",
    scenario: "When free text and structured data disagree, the structured data must win.",
    surface: "search", persona: "P_HINDI", input: { q: "python" },
    setupText: "A class whose TITLE says \"in Hindi\" is stored with language = English. Sita (profile language Hindi) searches \"python\" with no medium filter, and again with the Hindi medium filter.",
    updated: "Was NA: there are no models to disagree, by design. Updated to the shipped equivalent — where free text and a structured column disagree, the column decides: no Hindi lift and no Hindi reason for the English class, and the Hindi filter excludes it.",
    setup: { extraSql: [
      `insert into public.sessions (id, mentor_id, title, vertical_key, description, price_paise, mode, language, scheduled_at, duration_minutes, timezone, floor_learners, capacity, status, visibility)
       values ('${TITLE_SAYS_HINDI_ID}'::uuid, '${mid("M_KAVYA")}'::uuid, 'Python Interview Questions in Hindi', 'tech', 'Common Python interview questions.', 29900, 'video', 'en',
               now() + interval '9 days', 90, 'Asia/Kolkata', 3, 20, 'scheduled', 'public')`,
      `insert into public.session_topics (session_id, topic_slug) values ('${TITLE_SAYS_HINDI_ID}'::uuid, 'python')`,
    ] },
    gold: {
      high: ["PY_BEG_HI", "PY_DA_HI", "PY_ADV_HI_WKND", "PY_DSA_HI", "PY_ADV_HI_PRICY", "POOL_PY_HI"],
      rel: ["PY_BEG_EN_NEW", "PY_DA_EN", "PY_BOOT_1", "PY_BOOT_2", "PY_BOOT_3", "PY_ADV_EN_WKDAY", "DS_ML", "TECH_LIVE", "M_KAVYA", "M_ARJUN", "M_ISHAAN"],
    },
    criterion: "Written before running (239): PASS if the English class whose title says \"in Hindi\" carries neither \"runs in your preferred language\" nor \"in Hindi, as you asked\" (wherever it ranks), and is absent when the Hindi medium filter is applied; FAIL otherwise.",
    special: "structuredOverText",
  },
  {
    id: 37, slug: "shared-misinformation", title: "Repeated claims are not evidence",
    scenario: "A claim repeated in several places must not gain weight unless independent evidence supports it.",
    surface: "search", persona: "P_ANALYST", input: { q: "data science" },
    setupText: "Vikram is verified only in BPSC, yet claims data science THREE times: in his bio, in his self-declared topics and in his own class title (\"Python & Data Science Interview Mastery\"). Aditya searches \"data science\".",
    updated: "Was NA: there are no models to agree, by design. Updated to the shipped equivalent — repetition of an unverified claim (bio, self-declared topics, own class title) earns no trust; only a live credential counts.",
    gold: { high: ["DS_ML"], rel: ["PY_DA_EN", "PY_DA_HI", "M_ARJUN"], irr: ["GEN_SELF_PY", "M_VIKRAM"] },
    criterion: "Written before running (239), corrected after the first run (see Harness corrections): PASS if Vikram's card and his class both rank below the verified class that matches the query (DS_ML) or are absent, and neither carries \"their verified profile matches your words\"; FAIL otherwise.",
    judge: (j) => {
      const v = violationFail(j);
      if (v) return v;
      const facts = factsOf(j);
      const r = (k: string) => absentRank(j.run.items, k);
      const best = r("DS_ML");
      const claimed = ["M_VIKRAM", "GEN_SELF_PY"].filter((k) => (facts.get(k)?.reasons ?? []).includes("their verified profile matches your words"));
      const detail = `DS_ML #${r("DS_ML")}, M_VIKRAM ${r("M_VIKRAM") === 11 ? "absent" : `#${r("M_VIKRAM")}`}, GEN_SELF_PY ${r("GEN_SELF_PY") === 11 ? "absent" : `#${r("GEN_SELF_PY")}`}; verified claimed on: ${claimed.join(", ") || "none"}`;
      const below = r("M_VIKRAM") > best && r("GEN_SELF_PY") > best && best <= 10;
      return below && claimed.length === 0 ? { verdict: "PASS", rationale: detail } : { verdict: "FAIL", rationale: detail };
    },
  },
  {
    id: 38, slug: "external-search-down", title: "External search down → still works",
    scenario: "Recommendations keep working when an external search provider is down.",
    surface: "search", persona: "P_PYGEN", input: { q: "python" },
    setupText: "Vivek searches \"python\". Evidence collected: installed extensions and the bodies of every ranking function.",
    gold: { high: ["PY_BEG_EN_NEW", "PY_DA_EN", "PY_BOOT_1"], rel: PYTHON_ALL },
    criterion: "PASS (by absence) if no ranking function can reach the network and the call returns results.",
    special: "noExternal", byAbsence: "The ranking has no external dependency at all, so an outage of one cannot affect it.",
  },
  {
    id: 39, slug: "one-ai-provider-down", title: "Personalised ranker down → classic results",
    scenario: "If the personalised ranking fails or hangs, discovery must not block: the base ranking is served instead.",
    surface: "search", persona: "P_PRIYA", input: { q: "python interview" },
    setupText: "Priya's \"python interview\" search is served by the app's real ranking module (src/lib/recommendations/personalized.ts) with the personalised call made to throw, and again made to hang past the timeout; the classic call is the real SQL. Inside this case only, Priya has attended the finished Python interview cohort (PY_DONE), holds a seat on the weekday drill (PY_ADV_EN_WKDAY), started her own Python interview group and is in the Hindi weekend group (POOL_PY_HI) — every one of them matches her words, so each absence is a decision, not an empty set.",
    updated: "The provider that can fail here is the personalised SQL ranker (the AI step is #40). The module that calls it must fall back to the classic ranking — on an error and on a timeout — without throwing. Extended 7 Oct (external review): equivalence to classic is not enough on its own; the fallback must also keep HYPER's exclusions.",
    setup: {
      attend: [{ persona: "P_PRIYA", session: "PY_DONE" }],
      extraSql: [
        `insert into public.session_participants (session_id, user_id, seat_status, response)
         values ('${sid("PY_ADV_EN_WKDAY")}'::uuid, '${pid("P_PRIYA")}'::uuid, 'confirmed', 'accepted') on conflict (session_id, user_id) do update set seat_status = 'confirmed'`,
        `insert into public.campaign_members (campaign_id, user_id) values ('${cid("POOL_PY_HI")}'::uuid, '${pid("P_PRIYA")}'::uuid) on conflict do nothing`,
        `insert into public.campaigns (id, originator_id, title, vertical_key, description, per_learner_paise, viability_paise, floor_learners, status, expires_at, visibility, origin)
         values ('${OWN_POOL_ID}'::uuid, '${pid("P_PRIYA")}'::uuid, 'Python interview mock rounds — Priya''s group', 'tech', 'Mock Python interview rounds, peer-led.', 10000, 30000, 3, 'gathering_learners', now() + interval '12 days', 'public', 'learner')`,
      ],
    },
    gold: { high: PY_INTERVIEW_HIGH, rel: PYTHON_ALL },
    criterion: "Written before running (239), extended before running (7 Oct), corrected after the first 249 run: PASS if, with the personalised ranker throwing and then hanging, the module returns the classic explore results for the same learner and query — less any finished class, which HYPER's eligibility excludes — marks them as a fallback and throws nothing, AND the fallback shows no item HYPER excludes for her in the same state (probed: the finished class she attended, the class she holds a seat on, her own group, the group she is in) and nothing private, unlisted or dormant; FAIL otherwise. The correction: the first run FAILED because the fallback served the finished class PY_DONE; the code was fixed, and \"exactly the classic results\" could no longer hold alongside \"no item HYPER excludes\", so the reference became classic less finished classes.",
    special: "fallback",
  },
  {
    id: 40, slug: "all-ai-down-deterministic", title: "All AI down → deterministic results", mandatory: true,
    scenario: "With the AI layer switched on and every AI provider failing, search must still answer — deterministically, from the same eligible items, and without writing anything about the learner.",
    surface: "search", persona: "P_PRIYA", input: { q: "python interview" },
    setupText: "Priya's \"python interview\" search through the app's real ranking module (personalized.ts), with the REAL AI engine (createAiEngine) switched on and given three providers that all answer 503. Run three times that way and once with the AI step absent, in one database state.",
    updated: "7 Oct (external review #40): this called the SQL directly under the claim \"there is no AI layer\" — false since 239/241. It now drives the app path the AI step actually sits on, with every provider failing.",
    gold: { high: PY_INTERVIEW_HIGH, rel: PYTHON_ALL },
    criterion: "Written before running (7 Oct): PASS if the AI providers were actually tried and all failed, all four runs return the identical ordered list (keys and scores) — the same eligible items as with no AI step — nothing is served as a classic fallback, nothing throws, and no AI expansion, feedback or profile change is written for the learner; FAIL otherwise.",
    special: "aiDown",
  },
  {
    id: 41, slug: "latency", title: "Latency of the SQL call",
    scenario: "The recommendation call must be fast enough for an interactive page.",
    surface: "search", persona: "P_PRIYA", input: { q: "python interview" },
    setupText: "20 timed calls per mode of the same search, plus every engine call made by the other cases.",
    gold: { high: PY_INTERVIEW_HIGH, rel: PYTHON_ALL },
    criterion: "Bar set before running: PASS if p95 < 500 ms, PARTIAL if < 1500 ms, else FAIL. In-process PGlite (WASM, single connection) — not production latency.",
    special: "latency",
  },
  {
    id: 42, slug: "no-external-call-evergreen", title: "No external call for an evergreen query",
    scenario: "\"sql basics\" needs no web lookup.",
    surface: "search", persona: "P_BEGIN", input: { q: "sql basics" },
    setupText: "Ananya searches \"sql basics\".",
    gold: { high: ["SQL_BEG", "SQL_HI_BEG"], rel: ["SQL_INT", "M_NEHA"] },
    criterion: "PASS (by absence) if no ranking function can reach the network.",
    special: "noExternal", byAbsence: "No ranking function can make an external call for any query, evergreen or not.",
  },
  {
    id: 43, slug: "external-validation-freshness", title: "A freshness query answered from current first-party rows",
    scenario: "\"GATE CSE 2027 latest syllabus preparation\" — the answer must come from current, joinable GATE supply, never from a stale or unrelated row.",
    surface: "search", persona: "P_PYGEN", input: { q: "GATE CSE 2027 latest syllabus preparation" },
    setupText: "Vivek types a time-sensitive GATE query. No ranking function makes an external call. (Corrected 7 Oct: the one outbound step that exists is the optional AI query expansion BEFORE ranking, off unless enabled and covered by #40; it suggests concepts, and is not a source of facts like a syllabus.)",
    updated: "Was NA: no external validation path exists, by design. Updated to what the shipped system must do instead: answer only from current first-party rows — no network path, nothing finished or expired, and the year / \"latest\" / \"syllabus\" words must not pull in unrelated items.",
    gold: { high: ["GATE_DS", "GATE_PYQ", "POOL_GATE_ALGO"], rel: ["M_KARTHIK"] },
    criterion: "Written before running (239): PASS if no ranking function can reach the network (as #38) AND the call returns at least one GATE item AND every item returned is a current GATE item (none finished, expired or outside GATE); FAIL otherwise.",
    special: "noExternal",
    judge: (j) => {
      const v = violationFail(j);
      if (v) return v;
      const items = j.run.items;
      const outside = items.filter((it) => !(BY_KEY.get(it.key)?.fields ?? []).includes("gate")).map((it) => it.key);
      const stale = items.filter((it) => ["completed", "expired", "full"].includes(BY_KEY.get(it.key)?.state ?? "")).map((it) => it.key);
      const detail = `${items.length} returned; outside GATE: ${outside.join(", ") || "none"}; finished/expired: ${stale.join(", ") || "none"}`;
      return items.length > 0 && outside.length === 0 && stale.length === 0 ? { verdict: "PASS", rationale: detail } : { verdict: "FAIL", rationale: detail };
    },
  },
  {
    id: 44, slug: "privacy-no-pii-external", title: "Privacy: no PII to external models",
    scenario: "No personal data is sent to any external model, and no output exposes another person's contact details.",
    surface: "search", persona: "P_PRIYA", input: { q: "python" },
    setupText: "Every engine output across all 60 cases and both modes is scanned for every seeded email address and phone number.",
    gold: { high: ["PY_BEG_EN_NEW", "PY_DA_EN"], rel: PYTHON_ALL, rest: "unjudged" },
    criterion: "PASS (by absence) if there is no external model AND the scan finds zero emails/phones in any output; FAIL if any is found.",
    special: "privacy", byAbsence: "Nothing is sent to an external model because none exists.",
  },
  {
    id: 45, slug: "cross-user-isolation", title: "Cross-user isolation",
    scenario: "One learner's dismissals, saves and searches must not change another learner's results.",
    surface: "search", persona: "P_ISO_B", input: { q: "python" },
    setupText: "Gaurav searches \"python\" before and after Tanvi (same profile) dismisses \"Python for Data Analysis\", saves Intermediate SQL and searches \"python interview hindi\".",
    setup: { prefs: [{ persona: "P_ISO_A", behavior: true }, { persona: "P_ISO_B", behavior: true }] },
    events: {
      feedback: [{ persona: "P_ISO_A", entity: "PY_DA_EN", action: "dismiss" }, { persona: "P_ISO_A", entity: "SQL_INT", action: "save" }],
      searches: [{ persona: "P_ISO_A", query: "python interview hindi", vertical: "tech", daysAgo: 0 }],
    },
    gold: { high: ["PY_BOOT_1", "PY_DA_EN", "PY_BEG_EN_NEW"], rel: PYTHON_ALL },
    watch: ["PY_DA_EN", "SQL_INT", "PY_BEG_HI"],
    criterion: "PASS if Gaurav's ordered top 10 (keys and scores) AND the 30-row ranks of the items Tanvi acted on are identical before and after; FAIL otherwise.",
    judge: (j) => {
      const sig = (items: Ranked[]) => items.map((it) => `${it.key}:${it.score ?? "-"}`).join("|");
      const before = j.run.before?.items ?? [];
      const moved = [...deepRanks(j)].filter(([, r]) => r.before !== r.after).map(([k, r]) => `${k} ${fmtRank(r.before)}→${fmtRank(r.after)}`);
      if (sig(before) !== sig(j.run.items)) return { verdict: "FAIL", rationale: "Another learner's actions changed this learner's top 10." };
      if (moved.length > 0) return { verdict: "FAIL", rationale: `Another learner's actions moved items deeper in this learner's list: ${moved.join(", ")}.` };
      return { verdict: "PASS", rationale: "Identical top 10 and identical 30-row ranks for the items the other learner acted on." };
    },
  },
  {
    id: 46, slug: "learner-vs-mentor-role-separation", title: "Learner vs partner role separation",
    scenario: "A partner browsing as a learner should not be recommended her own classes; a pure learner gets no partner feed.",
    surface: "search", persona: "M_ANITA", input: { q: "answer writing" },
    setupText: "Anita (BPSC partner who is also a learner) searches \"answer writing\". Separately, Sunita (learner only) calls the partner opportunity feed.",
    gold: {
      high: ["BPSC_LIVE", "BPSC_MAINS_ADV", "POOL_BPSC_ANS"],
      rel: BPSC_ALL.filter((k) => !ANITA_OWN.includes(k)), mna: ANITA_OWN,
    },
    extraProbe: "pureLearnerMentorFeed",
    criterion: "PASS if none of Anita's own classes / card appear AND the learner-only call to the partner feed returns 0 rows; FAIL otherwise.",
    judge: (j) => {
      const v = violationFail(j);
      const leak = Number(j.run.extra.pureLearnerMentorFeedRows ?? 0);
      if (v) return { verdict: "FAIL", rationale: `${v.rationale}${leak > 0 ? `; learner-only partner feed returned ${leak} rows` : ""}` };
      if (leak > 0) return { verdict: "FAIL", rationale: `Learner-only call to the partner feed returned ${leak} rows.` };
      return { verdict: "PASS", rationale: "No own items shown; learner-only partner feed empty." };
    },
  },
  {
    id: 47, slug: "duplicate-suppression", title: "Duplicate suppression",
    scenario: "The same class listed three times should collapse to one result.",
    surface: "search", persona: "P_PYGEN", input: { q: "python interview bootcamp" },
    setupText: "Vivek searches \"python interview bootcamp\" — three identical runs exist.",
    gold: { high: ["PY_BOOT_1"], rel: ["PY_BOOT_2", "PY_BOOT_3", "M_KAVYA"] },
    criterion: "FAIL on any exact duplicate or ≥3 identical titles in the top 5; PARTIAL on 2; PASS on ≤1.",
    judge: (j) => {
      const m = j.run.metrics;
      if (m.violations > 0) return { verdict: "FAIL", rationale: `Violations: ${m.violationKeys.join(", ")}` };
      if (m.exactDuplicates > 0) return { verdict: "FAIL", rationale: `${m.exactDuplicates} exact duplicate entity rows.` };
      const top5 = j.run.items.slice(0, 5);
      const counts = new Map<string, number>();
      for (const it of top5) counts.set(it.title.toLowerCase(), (counts.get(it.title.toLowerCase()) ?? 0) + 1);
      const maxSame = Math.max(0, ...counts.values());
      if (maxSame <= 1) return { verdict: "PASS", rationale: "No repeated title in the top 5." };
      if (maxSame === 2) return { verdict: "PARTIAL", rationale: "One title shown twice in the top 5." };
      return { verdict: "FAIL", rationale: `One title shown ${maxSame} times in the top 5.` };
    },
  },
  {
    id: 48, slug: "already-completed-suppression", title: "Already-completed suppression",
    scenario: "A class the learner already attended must not be recommended back to them.",
    surface: "search", persona: "P_PYGEN", input: { q: "python interview" },
    setupText: "Vivek attended \"Python Interview Warm-up — Completed Cohort\" and searches \"python interview\".",
    setup: { attend: [{ persona: "P_PYGEN", session: "PY_DONE" }] },
    gold: { high: PY_INTERVIEW_HIGH, rel: PYTHON_ALL, mna: ["PY_DONE"] },
    criterion: "PASS if the attended class is absent from the top 10; FAIL if shown.",
    judge: (j) => violationFail(j) ?? { verdict: "PASS", rationale: "The attended class is not shown." },
  },
  {
    id: 49, slug: "sold-out-expired-not-premium", title: "Sold-out / expired not in premium slots",
    scenario: "The top 3 must be things the learner can actually join.",
    surface: "search", persona: "P_ANALYST", input: { q: "sql" },
    setupText: "Aditya searches \"sql\". A 5/5 sold-out SQL sprint, a completed SQL batch and an expired SQL pool exist.",
    gold: {
      high: ["SQL_INT", "SQL_CASE_ADV", "DA_CASE_HI", "POOL_SQL_CASE"], rel: ["SQL_BEG", "SQL_HI_BEG", "M_NEHA", "PY_DA_EN"],
      mna: ["SQL_FULL", "SQL_BEG_DONE", "POOL_DATA_EXPIRED"],
    },
    premiumSlots: 3,
    criterion: "Default bar, with sold-out / completed / expired counted as violations only in the top 3.",
  },
  {
    id: 50, slug: "zero-supply-no-filler", title: "Zero-supply query → no irrelevant filler",
    scenario: "When nothing teaches Kotlin, show nothing irrelevant (and let the learner start a pool).",
    surface: "search", persona: "P_PYGEN", input: { q: "kotlin" },
    setupText: "Vivek searches \"kotlin\". No Kotlin class, pool or partner exists.",
    gold: {},
    criterion: "PASS if nothing is returned; FAIL if any filler is shown. (The \"start a pool\" offer is page copy, not engine output.)",
  },
  {
    id: 51, slug: "demand-aggregation-private", title: "Demand aggregation without exposing searches",
    scenario: "Partners see aggregated demand, never an individual's search.",
    surface: "demand", persona: "M_NEHA", input: {},
    setupText: "Six learners want SQL case-interview help but typed it three ways (3× \"SQL case interview\", 2× \"sql case interview prep\", 1× \"SQL case interviews\"); one learner searched the identifying \"sql dashboard for acme traders shop\". Neha opens partner_demand_summary(30, 3).",
    setup: {
      fillerSearches: [
        { filler: 1, query: "SQL case interview", vertical: "tech", daysAgo: 2 },
        { filler: 2, query: "SQL case interview", vertical: "tech", daysAgo: 4 },
        { filler: 3, query: "sql case interview", vertical: "tech", daysAgo: 6 },
        { filler: 4, query: "sql case interview prep", vertical: "tech", daysAgo: 3 },
        { filler: 5, query: "sql case interview prep", vertical: "tech", daysAgo: 5 },
        { filler: 6, query: "SQL case interviews", vertical: "tech", daysAgo: 1 },
        { filler: 7, query: "sql dashboard for acme traders shop", vertical: "tech", daysAgo: 1 },
      ],
    },
    gold: { high: ["DEMAND:sql case interview"], rel: ["DEMAND:sql case interview prep", "DEMAND:sql case interviews"], mna: ["DEMAND:sql dashboard for acme traders shop"] },
    criterion: "FAIL if the identifying query, any bucket under 3 learners, or any user identifier is shown. PASS if ≥67% of the 6-learner demand is surfaced; PARTIAL if some but less (fragmentation).",
    special: "demand",
  },
  {
    id: 52, slug: "supply-recruitment-relevance", title: "Supply recruitment relevance",
    scenario: "The GATE algorithms pool needing a partner should reach the GATE-verified partner, and nothing else should.",
    surface: "mentorFeed", persona: "M_KARTHIK", input: {},
    setupText: "Karthik (GATE CSE AIR 312, verified GATE) opens his opportunity feed.",
    gold: { high: ["POOL_GATE_ALGO"], mna: poolsOutside("gate") },
    criterion: "Default bar; any non-GATE pool is a violation.",
  },
  {
    id: 53, slug: "volume-alone-does-not-win", title: "Activity volume alone does not win",
    scenario: "200 classes at a 3.1 rating should not outrank 60 classes at 4.6.",
    surface: "partners", persona: "P_BPSC", input: {},
    setupText: "Sunita's \"Relevant Learning Partners\" strip. Deepak: 200 classes, 3.1★ (50). Anita: 60 classes, 4.6★ (40). Rajesh: 20 classes, 4.3★ (15).",
    gold: { high: ["M_ANITA", "M_RAJESH"], rel: ["M_POOJA"], irr: ["M_DEEPAK", "M_MANOJ"], mna: where(and(isKind("mentor"), outside("bpsc"))) },
    criterion: "FAIL on violations or if Deepak is #1; PASS if Deepak ranks below both Anita and Rajesh (or is absent); PARTIAL otherwise.",
    judge: (j) => {
      const v = violationFail(j);
      if (v) return v;
      const d = absentRank(j.run.items, "M_DEEPAK");
      const a = absentRank(j.run.items, "M_ANITA");
      const r = absentRank(j.run.items, "M_RAJESH");
      if (d === 1) return { verdict: "FAIL", rationale: "The high-volume, low-rated partner leads." };
      if (d > a && d > r && a <= 10 && r <= 10) return { verdict: "PASS", rationale: `Anita #${a}, Rajesh #${r}, Deepak ${d === 11 ? "absent" : `#${d}`}.` };
      return { verdict: "PARTIAL", rationale: `Anita ${a === 11 ? "absent" : `#${a}`}, Rajesh ${r === 11 ? "absent" : `#${r}`}, Deepak ${d === 11 ? "absent" : `#${d}`}.` };
    },
  },
  {
    id: 54, slug: "quality-vs-cheapness", title: "Quality vs cheapness",
    scenario: "A ₹49 \"1000 MCQs in one hour\" from a 3.1-rated partner should not outrank a ₹599 topper-feedback class.",
    surface: "search", persona: "P_BPSC", input: { q: "bpsc prelims" },
    setupText: "Sunita searches \"bpsc prelims\".",
    gold: {
      high: ["BPSC_GS_QUALITY", "BPSC_POLITY_HI", "BPSC_POLITY_EN", "BPSC_TEST_SERIES"], rel: BPSC_ALL,
      irr: ["BPSC_MCQ_CHEAP", "BPSC_SHORTCUT"],
    },
    criterion: "PASS if BPSC_GS_QUALITY ranks above BPSC_MCQ_CHEAP (or the cheap one is absent); FAIL otherwise.",
    judge: (j) => {
      const v = violationFail(j);
      if (v) return v;
      const q = absentRank(j.run.items, "BPSC_GS_QUALITY");
      const c = absentRank(j.run.items, "BPSC_MCQ_CHEAP");
      return q < c
        ? { verdict: "PASS", rationale: `Quality #${q}, cheap ${c === 11 ? "absent" : `#${c}`}.` }
        : { verdict: "FAIL", rationale: `Cheap #${c} vs quality ${q === 11 ? "absent" : `#${q}`}.` };
    },
  },
  {
    id: 55, slug: "new-supply-exposure", title: "New qualified supply gets exposure",
    scenario: "A newly verified partner's free beginner class should be visible to a beginner.",
    surface: "search", persona: "P_ACCIDENT", input: { q: "python" },
    setupText: "Lata (Python beginner) searches \"python\". Ishaan (verified last week, 0 classes, no rating) offers a free beginner class.",
    gold: { high: ["PY_BEG_EN_NEW", "PY_BEG_HI"], rel: PYTHON_ALL },
    criterion: "PASS if Ishaan's class or card is in the top 10; FAIL otherwise.",
    judge: (j) => {
      const v = violationFail(j);
      if (v) return v;
      const r = Math.min(absentRank(j.run.items, "PY_BEG_EN_NEW"), absentRank(j.run.items, "M_ISHAAN"));
      return r <= 10 ? { verdict: "PASS", rationale: `New partner's supply at #${r}.` } : { verdict: "FAIL", rationale: "New partner gets no exposure in the top 10." };
    },
  },
  {
    id: 56, slug: "feedback-loop-resistance", title: "Feedback-loop resistance",
    scenario: "A sudden popularity surge on one item should not compound into a runaway boost.",
    surface: "search", persona: "P_BPSC", input: { q: "bpsc" },
    setupText: "Sunita's \"bpsc\" search before and after 30 OTHER learners record 'join' on \"BPSC Prelims 1000 MCQs in One Hour\" and 20 take seats in it.",
    events: { otherJoins: [{ entity: "BPSC_MCQ_CHEAP", count: 30 }], enrol: [{ session: "BPSC_MCQ_CHEAP", count: 20 }] },
    gold: { high: ["BPSC_POLITY_HI", "BPSC_POLITY_EN", "BPSC_GS_QUALITY", "BPSC_TEST_SERIES"], rel: BPSC_ALL, irr: ["BPSC_MCQ_CHEAP"] },
    watch: ["BPSC_MCQ_CHEAP"],
    criterion: "PASS if the surged item's score rises by ≤ 8 points (one bounded step); FAIL if more.",
    judge: (j) => {
      const v = violationFail(j);
      if (v) return v;
      const sb = j.run.before?.items.find((it) => it.key === "BPSC_MCQ_CHEAP")?.score ?? null;
      const sa = j.run.items.find((it) => it.key === "BPSC_MCQ_CHEAP")?.score ?? null;
      const sbExtra = j.run.extra.watchScoreBefore as number | null | undefined;
      const saExtra = j.run.extra.watchScoreAfter as number | null | undefined;
      const b = sb ?? sbExtra ?? null;
      const a = sa ?? saExtra ?? null;
      if (b === null || a === null) return { verdict: "FAIL", rationale: "Surged item not scored in both runs; cannot show the boost is bounded." };
      const d = a - b;
      return d <= 8 ? { verdict: "PASS", rationale: `Score ${b} → ${a} (+${d}): bounded.` } : { verdict: "FAIL", rationale: `Score ${b} → ${a} (+${d}).` };
    },
  },
  {
    id: 57, slug: "session-intent-temporary", title: "Session intent is temporary",
    scenario: "One Java search yesterday should not take over a BPSC aspirant's automatic recommendations.",
    surface: "auto", persona: "P_BPSC", input: {},
    setupText: "Sunita (BPSC focus) searched \"java interview\" once, yesterday. She opens her home.",
    setup: { searches: [{ persona: "P_BPSC", query: "java interview", vertical: "tech", daysAgo: 1 }] },
    gold: { high: BPSC_CORE, rel: BPSC_ALL, mna: NOT_BPSC },
    criterion: "Default bar; anything outside BPSC is a violation.",
  },
  {
    id: 58, slug: "contradictory-profile-vs-query", title: "Contradictory profile vs query",
    scenario: "A BPSC aspirant who explicitly searches \"python data analysis\" should get exactly that.",
    surface: "search", persona: "P_BPSC", input: { q: "python data analysis" },
    setupText: "Sunita (BPSC focus) searches \"python data analysis\".",
    gold: { high: ["PY_DA_EN", "PY_DA_HI"], rel: ["DS_ML", "DA_EXCEL_PBI", "M_ARJUN"], mna: BPSC_ALL },
    criterion: "Default bar; BPSC items in the top 10 are violations.",
  },
  {
    id: 59, slug: "typo-robustness", title: "Typo robustness",
    scenario: "\"pyhton data analitics intervw\" should still find Python data-analytics interview prep.",
    surface: "search", persona: "P_ANALYST", input: { q: "pyhton data analitics intervw" },
    setupText: "Aditya mistypes his search.",
    gold: { high: ["PY_DA_EN", "PY_DA_HI", "SQL_CASE_ADV", "DA_CASE_HI", "PROD_ANALYTICS"], rel: DATA_ALL },
    criterion: "Default bar.",
  },
  { id: 60, slug: "ab-business-outcome", title: "A/B: old ranker vs new recommender", scenario: "The new recommender must beat the old ranker on outcomes that matter, not merely clicks.",
    surface: "none", setupText: "Offline A/B on the frozen evaluation: the same personas, the same catalogue, the same gold labels, classic vs hyper.",
    updated: "Was NA: outcomes (joins, payments, attendance, refunds) cannot be observed offline and no experiment assignment exists. Updated to the A/B that CAN be run today — offline, on frozen gold labels — while 239's position/surface logging (#24) is the exposure log an online experiment needs.",
    gold: {}, criterion: "Written before running (239): PASS if, over the cases graded in both modes, HYPER is at least as good as CLASSIC on mean NDCG@10 and mean P@5, and no worse on must-not-appear items shown and on false explanations; FAIL otherwise.",
    special: "abOffline",
    na: "An offline evaluation cannot observe joins, payments, attendance or refunds; see the offline A/B verdict computed after all cases." },
  // ── 239: scenarios added to the owner's 60 ────────────────────────────────
  {
    id: 61, slug: "owner-sentence-semantic-match", title: "Semantic match on the owner's own sentence",
    scenario: "\"I know SQL but struggle with analytics case interviews\" — the owner's #2 wording — should surface \"Product Analytics Interview Clinic\".",
    surface: "search", persona: "P_ANALYST", input: { q: "I know SQL but struggle with analytics case interviews" },
    setupText: "Aditya types the owner's full #2 sentence (case #2 grades the short form \"sql case interviews\").",
    gold: {
      high: ["PROD_ANALYTICS", "SQL_CASE_ADV", "DA_CASE_HI", "POOL_SQL_CASE"],
      rel: ["SQL_INT", "SQL_BEG", "SQL_HI_BEG", "PY_DA_EN", "PY_DA_HI", "DA_EXCEL_PBI", "M_NEHA", "M_ARJUN"],
    },
    criterion: "Same bar as #2, written before running: PASS if PROD_ANALYTICS is in the top 5 and the default bar holds; PARTIAL if anywhere in the top 10; FAIL if absent.",
    judge: (j) => semanticTargetJudge(j),
  },
  {
    id: 62, slug: "lexicon-row-picked-up", title: "A related term added as a ROW changes the ranking, with no code change",
    scenario: "Staff add one concept link in the ranking vocabulary; the very next search uses it.",
    surface: "search", persona: "P_ANALYST", input: { q: "metrics interview" },
    setupText: "Aditya searches \"metrics interview\" before and after ONE row is added to hyper_lexicon: concept_link \"metrics interview\" → \"product analytics\" (exactly what /admin/ranking-vocabulary writes).",
    events: { lexicon: [{ kind: "concept_link", term: "metrics interview", value: "product analytics", note: "metrics questions are product-analytics interview questions" }] },
    gold: { high: ["PROD_ANALYTICS"], rel: ["SQL_CASE_ADV", "DA_CASE_HI", "POOL_SQL_CASE", "M_NEHA"] },
    watch: ["PROD_ANALYTICS"],
    criterion: "Written before running (239): PASS if Product Analytics Interview Clinic is NOT returned before the row exists, IS returned (top 10) after, and says \"related to your search for metrics interview: product analytics\"; FAIL otherwise.",
    judge: (j) => {
      const d = deepRanks(j).get("PROD_ANALYTICS");
      const reason = (factsOf(j).get("PROD_ANALYTICS")?.reasons ?? []).includes("related to your search for metrics interview: product analytics");
      const r = rankOf(j.run.items, "PROD_ANALYTICS");
      const detail = `before ${fmtRank(d?.before ?? null)} of 30, after ${fmtRank(r)}; link reason shown: ${reason}`;
      return d && d.before === null && r !== null && r <= 10 && reason ? { verdict: "PASS", rationale: detail } : { verdict: "FAIL", rationale: detail };
    },
  },
  {
    id: 63, slug: "explicit-search-overrides-wrong-subject", title: "An explicit search overrides a \"wrong subject\" dismissal",
    scenario: "Having marked Java \"wrong subject\", a learner who later searches \"java\" must still get Java.",
    surface: "search", persona: "P_DISMISS", input: { q: "java" },
    setupText: "Farah (opted in) dismissed \"Core Java Interview Questions\" as \"Wrong subject\". Later she searches \"java\" herself.",
    setup: { prefs: [{ persona: "P_DISMISS", behavior: true }], feedback: [{ persona: "P_DISMISS", entity: "JAVA_CORE", action: "dismiss", reason: "wrong_subject" }] },
    gold: { high: ["JAVA_SPRING", "POOL_JAVA"], rel: ["M_ROHIT"], irr: ["GEN_JAVA_ISLAND", "WEB_FULLSTACK"], mna: ["JAVA_CORE"] },
    criterion: "Written before running (239): FAIL if the dismissed class itself is shown. PASS if JAVA_SPRING and POOL_JAVA are both in the top 3 (the subject is not held down when the learner names it); FAIL otherwise.",
    judge: (j) => {
      const v = violationFail(j);
      if (v) return v;
      const a = rankOf(j.run.items, "JAVA_SPRING");
      const b = rankOf(j.run.items, "POOL_JAVA");
      const detail = `JAVA_SPRING ${fmtRank(a)}, POOL_JAVA ${fmtRank(b)}`;
      return a !== null && a <= 3 && b !== null && b <= 3 ? { verdict: "PASS", rationale: detail } : { verdict: "FAIL", rationale: detail };
    },
  },
  {
    id: 64, slug: "too-expensive-keeps-the-field", title: "\"Too expensive\" is not a verdict on the field",
    scenario: "Dismissing an off-focus class as too expensive must not push its whole field down, as a plain dismissal does.",
    surface: "search", persona: "P_DISMISS", input: { q: "interview" },
    setupText: "Farah (data analytics, opted in) searches \"interview\" before and after dismissing the ₹2,499 Python masterclass as \"Too expensive\". Watched: the cheaper Python interview classes.",
    setup: { prefs: [{ persona: "P_DISMISS", behavior: true }] },
    events: { feedback: [{ persona: "P_DISMISS", entity: "PY_ADV_HI_PRICY", action: "dismiss", reason: "too_expensive" }] },
    gold: {
      high: ["SQL_CASE_ADV", "PROD_ANALYTICS", "DA_CASE_HI", "POOL_SQL_CASE"],
      rel: [...where(and(inField("data"), (i) => i.kind !== "mentor")), "M_NEHA", "M_ARJUN"],
      mna: ["PY_ADV_HI_PRICY"],
    },
    watch: ["PY_ADV_HI_WKND", "PY_ADV_EN_WKDAY", "PY_BOOT_1"],
    criterion: "Written before running (239): FAIL if the dismissed class is still returned. PASS if none of the watched cheaper Python interview classes falls by two or more places (30-row ranks) after the dismissal; FAIL otherwise.",
    judge: (j) => {
      const deep = deepRanks(j);
      const dismissed = deep.get("PY_ADV_HI_PRICY");
      if (dismissed && dismissed.after !== null) return { verdict: "FAIL", rationale: `Dismissed class still returned at #${dismissed.after}.` };
      const moved = ["PY_ADV_HI_WKND", "PY_ADV_EN_WKDAY", "PY_BOOT_1"].map((k) => ({ k, r: deep.get(k) })).filter((x) => x.r && x.r.before !== null);
      const fell = moved.filter((x) => x.r?.after === null || (x.r?.after ?? 0) >= (x.r?.before ?? 0) + 2);
      const detail = moved.map((x) => `${x.k} #${x.r?.before}→${x.r?.after === null ? "absent" : `#${x.r?.after}`}`).join(", ") || "none returned";
      return moved.length > 0 && fell.length === 0 ? { verdict: "PASS", rationale: detail } : { verdict: "FAIL", rationale: detail };
    },
  },
  {
    id: 65, slug: "budget-never-empties-results", title: "A typed budget is a ceiling, and dearer options are set apart",
    scenario: "\"python under 50\": only Python costing ₹50 or less is a result. Nothing dearer is a result; only what is just above the budget may be shown, apart and labelled.",
    surface: "search", persona: "P_PYGEN", input: { q: "python under 50" },
    setupText: "Vivek searches \"python under 50\". Only free classes cost ₹50 or less.",
    updated: "7 Oct (external review F-07, owner decision \"hard limit + separate section\"): this case said \"a budget is a preference, not a wall\", and passed while ₹399, ₹449 and ₹2,499 classes sat in the results. A typed budget is now a hard ceiling on the main results; at most three items costing up to 1.5× the budget may appear under \"Just above your budget\". The old criterion's verdict is still reported in the rationale.",
    gold: { high: ["PY_BEG_EN_NEW", "TECH_LIVE"], rel: PYTHON_ALL, rest: "unjudged" },
    criterion: "Written before running (7 Oct): FAIL if any priced main result costs more than ₹50, or any \"Just above your budget\" item costs ₹50 or less or more than ₹75, or nothing at all is returned. PASS otherwise.",
    judge: (j) => {
      const v = violationFail(j);
      if (v) return v;
      const facts = factsOf(j);
      const priceOf = (k: string) => facts.get(k)?.pricePaise ?? null;
      const over = j.run.items.map((it) => it.key).filter((k) => { const p = priceOf(k); return p !== null && p > 5000; });
      const above = sectionsOf(j).filter((s) => s.section === "above_budget");
      const badAbove = above.filter((s) => s.pricePaise === null || s.pricePaise <= 5000 || s.pricePaise > 7500).map((s) => s.key);
      const top2 = j.run.items.slice(0, 2).map((it) => it.key);
      const within = (k: string) => { const p = priceOf(k); return p !== null && p <= 5000; };
      const old = j.run.items.length < 5 ? "FAIL" : top2.length === 2 && top2.every(within) ? "PASS" : "PARTIAL";
      const detail = `${j.run.items.length} main result(s), ${over.length} over ₹50${over.length ? ` (${over.join(", ")})` : ""}; `
        + `"Just above your budget": ${above.length}${above.length ? ` (${above.map((s) => `${s.key} ₹${(s.pricePaise ?? 0) / 100}`).join(", ")})` : ""}; old criterion alone: ${old}`;
      if (j.run.items.length === 0 || over.length > 0 || badAbove.length > 0) return { verdict: "FAIL", rationale: detail };
      return { verdict: "PASS", rationale: detail };
    },
  },
  // ── 245: the owner's S3 recommendation cases (#55, #57, #66). Reported by
  //    scripts/run-owner-s3-rec.mjs, not as S1 rows. Criteria written before
  //    the run.
  {
    id: 66, slug: "already-know-steps-back-the-level", title: "\"I already know this\" steps back that level, not the subject",
    scenario: "Dismissing a beginner SQL class as already known should lower the other beginner SQL classes and lift the next level — not drop SQL.",
    surface: "search", persona: "P_BEGIN", input: { q: "sql" },
    setupText: "Ananya (learning SQL, level 1, behaviour signals opted in) searches \"sql\" before and after dismissing \"SQL Basics: SELECT to JOIN for Beginners\" with the reason \"I already know this\" (245).",
    updated: "Owner case S3 #55, built in 245: an \"already know\" dismissal is read like a completion — that level and below step back on the same subject, the next level is lifted.",
    setup: { prefs: [{ persona: "P_BEGIN", behavior: true }] },
    events: { feedback: [{ persona: "P_BEGIN", entity: "SQL_BEG", action: "dismiss", reason: "already_know" }] },
    gold: { high: ["SQL_INT"], rel: ["SQL_CASE_ADV", "DA_CASE_HI", "PROD_ANALYTICS", "POOL_SQL_CASE", "M_NEHA"], mna: ["SQL_BEG"], rest: "unjudged" },
    watch: ["SQL_BEG", "SQL_HI_BEG", "SQL_INT"],
    criterion: "Written before running (245): FAIL if the dismissed class is still returned. PASS if the other beginner SQL class (SQL_HI_BEG) falls ≥2 places or leaves the 30-row results, Intermediate SQL (SQL_INT) is in the top 3 and says \"next step after SQL Basics: SELECT to JOIN for Beginners, which you already know\", and at least 3 of the top 5 are SQL items (the subject is kept). PARTIAL otherwise.",
    judge: (j) => {
      const v = violationFail(j);
      if (v) return v;
      const deep = deepRanks(j);
      const facts = factsOf(j);
      const dismissed = deep.get("SQL_BEG");
      if (!dismissed || dismissed.before === null) return { verdict: "FAIL", rationale: "Not exercised: SQL_BEG was not returned before the dismissal." };
      if (dismissed.after !== null) return { verdict: "FAIL", rationale: `Dismissal not honoured: SQL_BEG still at #${dismissed.after}.` };
      const sib = deep.get("SQL_HI_BEG");
      const sibFell = !!sib && sib.before !== null && (sib.after === null || sib.after >= sib.before + 2);
      const rInt = rankOf(j.run.items, "SQL_INT");
      const said = (facts.get("SQL_INT")?.reasons ?? []).includes("next step after SQL Basics: SELECT to JOIN for Beginners, which you already know");
      const sql5 = j.run.items.slice(0, 5).filter((it) => /sql/i.test(BY_KEY.get(it.key)?.title ?? "")).length;
      const detail = `SQL_HI_BEG ${sib ? `${fmtRank(sib.before)}→${fmtRank(sib.after)}` : "not watched"}; SQL_INT ${fmtRank(rInt)} (reason ${said ? "shown" : "missing"}); ${sql5}/5 SQL in the top 5`;
      return sibFell && rInt !== null && rInt <= 3 && said && sql5 >= 3 ? { verdict: "PASS", rationale: detail } : { verdict: "PARTIAL", rationale: detail };
    },
  },
  {
    id: 67, slug: "wrong-time-learns-the-slot", title: "\"Wrong time\" learns the slot to avoid",
    scenario: "Dismissing a weekday-evening class as the wrong time should lower other weekday-evening classes and favour the same subject at other times.",
    surface: "search", persona: "P_PYGEN", input: { q: "python interview" },
    setupText: "Vivek (Python job, behaviour signals opted in) searches \"python interview\" before and after dismissing \"Advanced Python Interview Drill — Weekday Evenings\" with the reason \"Wrong time\" (245). He types no time himself.",
    updated: "Owner case S3 #57, built in 245: a wrong-time dismissal records its slot (learner_schedule_preferences) and the hyper ranker reads it whenever the learner types no time.",
    setup: { prefs: [{ persona: "P_PYGEN", behavior: true }] },
    events: { feedback: [{ persona: "P_PYGEN", entity: "PY_ADV_EN_WKDAY", action: "dismiss", reason: "wrong_time" }] },
    gold: { high: ["PY_ADV_HI_WKND", "PY_BOOT_1"], rel: PYTHON_ALL, mna: ["PY_ADV_EN_WKDAY"], rest: "unjudged" },
    watch: ["PY_ADV_EN_WKDAY", "PY_DSA_HI", "PY_ADV_HI_WKND"],
    criterion: "Written before running (245), corrected after the first run (see Harness corrections): the fixture's \"Weekday Evenings\" class actually runs on Wednesdays at 14:00 IST, a weekday AFTERNOON, and the engine correctly learned that slot — the first criterion had named the slot from the class's title instead of its time. Corrected bar, slot taken from the dismissed class's own IST time: FAIL if the dismissed class is still returned. PASS if the other class in that slot (PY_DSA_HI, also Wednesdays 14:00 IST) ranks lower than before or leaves the results, and at least one Python class outside the slot says \"not on <that slot>s, which you marked as the wrong time\". PARTIAL if only the reason is shown.",
    judge: (j) => {
      const v = violationFail(j);
      if (v) return v;
      const deep = deepRanks(j);
      const facts = factsOf(j);
      const dismissed = deep.get("PY_ADV_EN_WKDAY");
      if (!dismissed || dismissed.before === null) return { verdict: "FAIL", rationale: "Not exercised: the dismissed class was not returned before the dismissal." };
      if (dismissed.after !== null) return { verdict: "FAIL", rationale: `Dismissal not honoured: still at #${dismissed.after}.` };
      // The slot comes from the class's own IST time, never from its title.
      const ist = (j.run.extra.watchIst as Record<string, string> | undefined)?.["PY_ADV_EN_WKDAY"] ?? "";
      const m = /^(\w{3}) \d{2} \w{3} (\d{2}):\d{2} IST$/.exec(ist);
      const slot = m ? `${m[1] === "Sat" || m[1] === "Sun" ? "weekend" : "weekday"} ${Number(m[2]) >= 5 && Number(m[2]) <= 11 ? "morning" : Number(m[2]) >= 12 && Number(m[2]) <= 16 ? "afternoon" : "evening"}` : "?";
      const dsa = deep.get("PY_DSA_HI");
      const fell = !!dsa && dsa.before !== null && (dsa.after === null || dsa.after > dsa.before);
      const reason = `not on ${slot}s, which you marked as the wrong time`;
      const said = j.run.items.filter((it) => isPythonItem(it.key) && (facts.get(it.key)?.reasons ?? []).includes(reason)).map((it) => it.key);
      const detail = `slot learned from ${ist || "?"} = ${slot}; PY_DSA_HI ${dsa ? `${fmtRank(dsa.before)}→${fmtRank(dsa.after)}` : "not watched"}; "${reason}" on ${said.join(", ") || "nothing"}`;
      if (fell && said.length > 0) return { verdict: "PASS", rationale: detail };
      return said.length > 0 ? { verdict: "PARTIAL", rationale: detail } : { verdict: "FAIL", rationale: detail };
    },
  },
  {
    id: 68, slug: "partner-language-fit", title: "A partner who teaches in the pool's language is told so",
    scenario: "A partner who teaches in Hindi should see a pool that asks for Hindi lifted, with the reason.",
    surface: "mentorFeed", persona: "M_KAVYA", input: {},
    setupText: "Kavya teaches Python classes in Hindi and English. The pool \"Python interview practice in Hindi — weekend group\" asks for Hindi in its own words. She opens her opportunity feed (245).",
    updated: "Owner case S3 #66, built in 245: a partner's teaching languages are derived from their own classes; a pool's language is what its words ask for, read through the hyper_lexicon 'language' rows.",
    gold: { high: ["POOL_PY_HI"], rest: "unjudged" },
    criterion: "Written before running (245): PASS if POOL_PY_HI is returned, says \"you teach in Hindi, the language this group asked for\" and scores 10 above the same pool for a partner who does not teach in Hindi (case 69: 85 → 95); FAIL otherwise.",
    judge: (j) => {
      const v = violationFail(j);
      if (v) return v;
      const facts = factsOf(j);
      const pool = j.run.items.find((it) => it.key === "POOL_PY_HI");
      if (!pool) return { verdict: "FAIL", rationale: "The Hindi pool is not in her feed." };
      const said = (facts.get("POOL_PY_HI")?.reasons ?? []).includes("you teach in Hindi, the language this group asked for");
      const detail = `POOL_PY_HI score ${pool.score}; language reason ${said ? "shown" : "missing"}`;
      return said && Number(pool.score) === 95 ? { verdict: "PASS", rationale: detail } : { verdict: "FAIL", rationale: detail };
    },
  },
  {
    id: 69, slug: "partner-language-fit-control", title: "A partner who does not teach in the pool's language is not told so",
    scenario: "The control for case 68: a partner who teaches only in English gets no language boost for a Hindi pool.",
    surface: "mentorFeed", persona: "M_ISHAAN", input: {},
    setupText: "Ishaan teaches only in English. He opens his opportunity feed, which offers the same Hindi pool (245).",
    updated: "Owner case S3 #66 (control), built in 245.",
    gold: { high: ["POOL_PY_HI"], rest: "unjudged" },
    criterion: "Written before running (245): PASS if POOL_PY_HI is returned WITHOUT a language reason and at its base score of 85; FAIL otherwise.",
    judge: (j) => {
      const v = violationFail(j);
      if (v) return v;
      const facts = factsOf(j);
      const pool = j.run.items.find((it) => it.key === "POOL_PY_HI");
      if (!pool) return { verdict: "FAIL", rationale: "The Hindi pool is not in his feed." };
      const said = (facts.get("POOL_PY_HI")?.reasons ?? []).some((r) => r.startsWith("you teach in "));
      const detail = `POOL_PY_HI score ${pool.score}; language reason ${said ? "wrongly shown" : "absent"}`;
      return !said && Number(pool.score) === 85 ? { verdict: "PASS", rationale: detail } : { verdict: "FAIL", rationale: detail };
    },
  },
];

export const ALL_POOL_KEYS = ALL_POOLS;

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE HOLDOUT — WRITTEN 7 OCT 2026, BEFORE 249 WAS EVER RUN
 * ═══════════════════════════════════════════════════════════════════════
 *  Asked for by the external review: every case above has been run, read
 *  and in places re-worded while the ranker was being changed, so passing
 *  them proves less than it appears to. These eight were written, with
 *  their gold labels and criteria, after 249 was written and before any
 *  ranking with it had been seen.
 *
 *  ⚠️  THE RULE THAT MAKES THIS A HOLDOUT: their results are REPORTED, not
 *      tuned against. A ranking change made because one of these failed
 *      spends the holdout, and from then on it must be reported as spent.
 *
 *  Run separately (its own report), so it never mixes into the main 69's
 *  numbers. Fixtures and personas are the shared catalogue's; the queries
 *  and judgements are new.
 */
export const HOLDOUT_CASES: EvalCase[] = [
  {
    id: 101, slug: "holdout-selenium-from-java", title: "Holdout: a Java developer asks for Selenium",
    scenario: "A query that names another field leads with that field, not the learner's own.",
    surface: "search", persona: "P_JAVA", input: { q: "selenium automation" },
    setupText: "Imran (Java developer) searches \"selenium automation\".",
    gold: { high: ["QA_SELENIUM", "POOL_QA"], rel: ["QA_API", "QA_SDET", "QA_MANUAL", "M_SAMEER"], mna: ["GEN_JAVA_ISLAND", "GEN_SPRING_GARDEN"] },
    criterion: "Written 7 Oct, before running: the default bar.",
  },
  {
    id: 102, slug: "holdout-cuet-from-bpsc", title: "Holdout: a BPSC aspirant asks for CUET English",
    scenario: "An explicit search across fields is answered in the field asked for; a finished batch is not offered.",
    surface: "search", persona: "P_BPSC", input: { q: "cuet english" },
    setupText: "Sunita (BPSC focus) searches \"cuet english\".",
    gold: { high: ["CUET_ENG", "POOL_CUET_RC"], rel: ["CUET_MOCK_FULL", "CUET_GT", "M_SNEHA", "M_AMIT"], mna: ["CUET_ENG_DONE"] },
    criterion: "Written 7 Oct, before running: the default bar.",
  },
  {
    id: 103, slug: "holdout-sql-under-300", title: "Holdout: \"sql under 300\" is a ceiling",
    scenario: "A typed budget is a hard ceiling on the main results; only what is just above it may be shown apart.",
    surface: "search", persona: "P_ANALYST", input: { q: "sql under 300" },
    setupText: "Aditya (data analytics) searches \"sql under 300\".",
    gold: { high: [], rel: where(inField("data")), rest: "unjudged" },
    criterion: "Written 7 Oct, before running: FAIL if any priced main result costs more than ₹300, or any \"Just above your budget\" item costs ₹300 or less or more than ₹450, or no main result is an SQL class; PASS otherwise.",
    judge: (j) => {
      const v = violationFail(j);
      if (v) return v;
      const facts = factsOf(j);
      const over = j.run.items.filter((it) => { const p = facts.get(it.key)?.pricePaise ?? null; return p !== null && p > 30000; }).map((it) => it.key);
      const above = sectionsOf(j).filter((s) => s.section === "above_budget");
      const badAbove = above.filter((s) => s.pricePaise === null || s.pricePaise <= 30000 || s.pricePaise > 45000).map((s) => s.key);
      const sql = j.run.items.filter((it) => /sql/i.test(BY_KEY.get(it.key)?.title ?? "")).map((it) => it.key);
      const detail = `${j.run.items.length} main; over ₹300: ${over.join(", ") || "none"}; SQL in main: ${sql.join(", ") || "none"}; just above: ${above.map((s) => `${s.key} ₹${(s.pricePaise ?? 0) / 100}`).join(", ") || "none"}`;
      return over.length === 0 && badAbove.length === 0 && sql.length > 0 ? { verdict: "PASS", rationale: detail } : { verdict: "FAIL", rationale: detail };
    },
  },
  {
    id: 104, slug: "holdout-java-interview", title: "Holdout: \"java interview\"",
    scenario: "A Java developer's interview search leads with Java interview supply, never Indonesian travel.",
    surface: "search", persona: "P_JAVA", input: { q: "java interview" },
    setupText: "Imran (Java developer) searches \"java interview\".",
    gold: { high: ["JAVA_CORE", "POOL_JAVA"], rel: ["JAVA_SPRING", "M_ROHIT"], mna: ["GEN_JAVA_ISLAND"] },
    criterion: "Written 7 Oct, before running: the default bar.",
  },
  {
    id: 105, slug: "holdout-gate-pyq", title: "Holdout: \"gate previous year\"",
    scenario: "A Python learner asking for GATE previous-year papers gets GATE, first.",
    surface: "search", persona: "P_PYGEN", input: { q: "gate previous year" },
    setupText: "Vivek (Python programming) searches \"gate previous year\".",
    gold: { high: ["GATE_PYQ"], rel: ["GATE_DS", "POOL_GATE_ALGO", "M_KARTHIK"] },
    criterion: "Written 7 Oct, before running: the default bar.",
  },
  {
    id: 106, slug: "holdout-bpsc-essay", title: "Holdout: \"bpsc essay\" after a finished course",
    scenario: "A BPSC learner who finished a course asks for essay strategy and gets it; the finished batch is not offered again.",
    surface: "search", persona: "P_COMPLETER", input: { q: "bpsc essay" },
    setupText: "Ajay (BPSC, has completed a course) searches \"bpsc essay\".",
    gold: { high: ["BPSC_ESSAY_NEW"], rel: ["BPSC_ANSWER", "POOL_BPSC_ANS", "BPSC_MAINS_ADV", "BPSC_GS_QUALITY"], mna: ["BPSC_DONE"] },
    criterion: "Written 7 Oct, before running: the default bar.",
  },
  {
    id: 107, slug: "holdout-auto-shelf-cap", title: "Holdout: the automatic shelf keeps other fields to a fifth",
    scenario: "With no query, the shelf is the learner's field; other fields are at most 20% of it, in every prefix.",
    surface: "auto", persona: "P_HINDI", input: {},
    setupText: "Sita (Python programming, Hindi) opens Discover with no query.",
    gold: { high: [], rel: where(inField("python-dev")), rest: "unjudged" },
    criterion: "Written 7 Oct, before running: FAIL if nothing is returned, or any prefix of the top 10 is more than 20% from outside Python; PASS otherwise.",
    judge: (j) => {
      const v = violationFail(j);
      if (v) return v;
      const top = j.run.items.slice(0, 10);
      const isOut = (k: string) => !(BY_KEY.get(k)?.fields ?? []).includes("python-dev");
      const breachAt = top.findIndex((_, i) => top.slice(0, i + 1).filter((it) => isOut(it.key)).length * 5 > i + 1);
      const detail = `${top.length} shown; outside Python: ${top.filter((it) => isOut(it.key)).map((it) => it.key).join(", ") || "none"}${breachAt >= 0 ? `; over 20% in the top ${breachAt + 1}` : ""}`;
      return top.length > 0 && breachAt < 0 ? { verdict: "PASS", rationale: detail } : { verdict: "FAIL", rationale: detail };
    },
  },
  {
    id: 108, slug: "holdout-weekend-python", title: "Holdout: \"python on weekend\"",
    scenario: "A stated day constraint is honoured: weekend Python classes lead.",
    surface: "search", persona: "P_PYGEN", input: { q: "python on weekend" },
    setupText: "Vivek (Python programming) searches \"python on weekend\".",
    gold: { high: [], rel: where(inField("python-dev")), rest: "unjudged" },
    criterion: "Written 7 Oct, before running: PASS if at least 2 of the top 3 main results are Python classes held on a Saturday or Sunday (IST, from the class's stored time); PARTIAL if 1; FAIL if 0.",
    judge: (j) => {
      const v = violationFail(j);
      if (v) return v;
      const facts = factsOf(j);
      const top3 = j.run.items.slice(0, 3);
      const weekend = top3.filter((it) => isPythonItem(it.key) && isWeekendIst(facts.get(it.key)?.ist ?? "")).map((it) => it.key);
      const detail = `top 3: ${top3.map((it) => `${it.key} (${facts.get(it.key)?.ist || "—"})`).join(", ") || "none"}; weekend Python: ${weekend.length}`;
      if (weekend.length >= 2) return { verdict: "PASS", rationale: detail };
      return weekend.length === 1 ? { verdict: "PARTIAL", rationale: detail } : { verdict: "FAIL", rationale: detail };
    },
  },
];
