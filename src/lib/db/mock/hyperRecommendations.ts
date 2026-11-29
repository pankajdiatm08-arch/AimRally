/**
 * Mock mirrors of migrations 230 and 231 — the HYPER recommendation path,
 * plus the two helpers 231's owner-approved CLASSIC fixes need in rpc.ts.
 *
 * Kept out of `rpc.ts` (as 227's `personalizationRpc.ts` was) so the big file
 * gains a few one-line, hyper-gated hooks and nothing else; the helpers this
 * needs from it are passed in rather than exported from it. Every hyper hook
 * in rpc.ts runs ONLY when `enableHyperPersonalRecommendations` resolves on.
 * The two classic exceptions (231 §1–§2: a partner verified only in dormant
 * tracks is absent; "verified" only when a live credential carries the words)
 * are the only classic behaviour these helpers change, exactly as in Postgres.
 *
 * Mock and Postgres must agree on the RULES (what is eligible, which reasons
 * are kept, what leads). The two base feeds were never score-identical, so
 * `src/lib/db/pglite/hyperRecommendations230.test.ts` and `…231.test.ts`
 * compare rule outcomes, and the vocabularies themselves, across both drivers.
 */
import type { MockStore, Row } from "./store";
import { capExploration } from "@/lib/recommendations/sections";

type RpcResult = { data: unknown; error: { message: string } | null };
const ok = (data: unknown): RpcResult => ({ data, error: null });

export type HyperHelpers = {
  /** The base feed (mock of 199's `recommend_learning_feed`). */
  base: (store: MockStore, params: Record<string, unknown>, uid: string | null) => RpcResult;
  /** A flag resolved for a user and audience, as feature_flags_for_current_user would. */
  flagOn: (store: MockStore, key: string, uid: string | null, role: string) => boolean;
};

/**
 * 230 §2 `hyper_learning_domain_terms()`, verbatim. The parity test reads the
 * SQL function back and compares it with this list, so the two cannot drift.
 */
export const HYPER_DOMAIN_TERMS: ReadonlyArray<{ term: string; domain_key: string; level: number }> = [
  { term: "python", domain_key: "python_programming", level: 1 },
  { term: "python programming", domain_key: "python_programming", level: 1 },
  { term: "core python", domain_key: "python_programming", level: 1 },
  { term: "python developer", domain_key: "python_programming", level: 2 },
  { term: "python backend", domain_key: "python_programming", level: 2 },
  { term: "django", domain_key: "python_programming", level: 2 },
  { term: "flask", domain_key: "python_programming", level: 2 },
  { term: "fastapi", domain_key: "python_programming", level: 2 },
  { term: "pandas", domain_key: "data_analytics", level: 2 },
  { term: "numpy", domain_key: "data_analytics", level: 2 },
  { term: "data analysis", domain_key: "data_analytics", level: 2 },
  { term: "product analyst", domain_key: "data_analytics", level: 2 },
  { term: "product analytics", domain_key: "data_analytics", level: 2 },
  { term: "business analyst", domain_key: "data_analytics", level: 2 },
  { term: "business analytics", domain_key: "data_analytics", level: 2 },
  { term: "data visualization", domain_key: "data_analytics", level: 2 },
  { term: "data visualisation", domain_key: "data_analytics", level: 2 },
  { term: "machine learning", domain_key: "data_analytics", level: 3 },
  { term: "ml", domain_key: "data_analytics", level: 3 },
  { term: "deep learning", domain_key: "data_analytics", level: 3 },
  { term: "artificial intelligence", domain_key: "data_analytics", level: 3 },
  { term: "node", domain_key: "software_development", level: 2 },
  { term: "typescript", domain_key: "software_development", level: 2 },
  { term: "html", domain_key: "software_development", level: 1 },
  { term: "css", domain_key: "software_development", level: 1 },
  { term: "web development", domain_key: "software_development", level: 2 },
  { term: "angular", domain_key: "software_development", level: 2 },
  { term: "vue", domain_key: "software_development", level: 2 },
  { term: "dsa", domain_key: "software_development", level: 2 },
  { term: "c++", domain_key: "software_development", level: 1 },
  { term: "c programming", domain_key: "software_development", level: 1 },
  { term: "android", domain_key: "software_development", level: 2 },
  { term: "kotlin", domain_key: "software_development", level: 2 },
  { term: "flutter", domain_key: "software_development", level: 2 },
  { term: "cloud computing", domain_key: "cloud_devops", level: 1 },
  { term: "linux", domain_key: "cloud_devops", level: 1 },
  { term: "aws", domain_key: "cloud_devops", level: 2 },
  { term: "azure", domain_key: "cloud_devops", level: 2 },
  { term: "gcp", domain_key: "cloud_devops", level: 2 },
  { term: "google cloud", domain_key: "cloud_devops", level: 2 },
  { term: "devops", domain_key: "cloud_devops", level: 2 },
  { term: "docker", domain_key: "cloud_devops", level: 2 },
  { term: "kubernetes", domain_key: "cloud_devops", level: 3 },
  { term: "terraform", domain_key: "cloud_devops", level: 3 },
];

/** 231 §3 `hyper_ambiguous_term_cues()`, verbatim (parity-tested). */
export const HYPER_AMBIGUOUS_CUES: ReadonlyArray<{ term: string; cue: string }> = [
  ...["island", "islands", "indonesia", "indonesian", "jakarta", "bali", "travel", "tour", "tours", "trip", "trips",
    "temple", "temples", "volcano", "volcanoes", "trek", "treks", "beach", "beaches", "coffee"].map((cue) => ({ term: "java", cue })),
  ...["snake", "snakes", "reptile", "reptiles", "zoo", "wildlife", "monty"].map((cue) => ({ term: "python", cue })),
];

/** 231 §4 `hyper_is_filler`, verbatim (parity-tested). */
export const HYPER_FILLERS: ReadonlySet<string> = new Set([
  "a", "an", "the", "and", "or", "for", "with", "from", "this", "that", "these", "those", "to", "of", "in", "on", "at", "by",
  "as", "is", "are", "be", "it", "its", "i", "im", "me", "my", "we", "our", "you", "your", "want", "need", "needs", "looking",
  "learn", "class", "classes", "course", "courses", "session", "sessions", "batch", "batches", "prep", "preparation",
  "practice", "practise", "help", "tips", "guide", "please", "some", "any", "under", "over", "about", "rupees", "rupee",
  "rs", "inr", "get", "find", "teach", "teacher", "tutor", "online", "near", "around", "also", "just", "only", "into",
  "using", "via",
]);

/** 231 §4 `hyper_spelling_words()`'s fixed learning words. */
const SPELLING_EXTRA_WORDS = ["interview", "advanced", "intermediate", "beginner", "basics", "foundation", "analytics", "analysis",
  "analyst", "developer", "development", "programming", "coding", "exam", "mock", "test", "revision", "weekend", "hindi", "english",
  "science", "learning", "prelims", "mains", "career", "placement", "resume", "aptitude"];

type Domain = { domain: string; level: number };

/** 230 `hyper_text_normalized`. */
export function hyperTextNormalized(value: unknown): string {
  return String(value ?? "").toLowerCase().replace(/[^a-z0-9+#.]+/g, " ").trim();
}
/** 077 `learning_text_normalized` (what the hyper SQL compares titles with). */
function learningTextNormalized(value: unknown): string {
  return String(value ?? "").toLowerCase().replace(/[^a-z0-9+#. -]+/g, " ").trim().slice(0, 160);
}
/** Postgres `round(numeric)`: halves away from zero. */
const sqlRound = (x: number): number => Math.sign(x) * Math.round(Math.abs(x));

type Term = { term: string; norm: string; domain: string; level: number; src: number };
function allTerms(store: MockStore): Term[] {
  return [
    ...store.rows("learning_domain_terms").filter((r) => r.active !== false)
      .map((r) => ({ term: String(r.term), norm: hyperTextNormalized(r.term), domain: String(r.domain_key), level: Number(r.level ?? 1), src: 0 })),
    ...HYPER_DOMAIN_TERMS.map((t) => ({ term: t.term, norm: hyperTextNormalized(t.term), domain: t.domain_key, level: t.level, src: 1 })),
  ];
}

/** 231 §3 `hyper_terms_in_text`: curated terms a text evidences, homonyms in their other sense excluded. */
export function hyperTermsInText(store: MockStore, value: unknown): Term[] {
  const text = ` ${hyperTextNormalized(value)} `;
  return allTerms(store).filter((t) => text.includes(` ${t.norm} `)
    && !HYPER_AMBIGUOUS_CUES.some((a) => a.term === t.norm && text.includes(` ${a.cue} `)));
}

/** 230/231 `learning_domain_from_text_hyper`: longest term, classic wins a tie, then level, then term. */
export function hyperDomainForText(store: MockStore, value: unknown): Domain | null {
  const hit = hyperTermsInText(store, value).sort((a, b) =>
    b.term.length - a.term.length || a.src - b.src || b.level - a.level || (a.term < b.term ? -1 : a.term > b.term ? 1 : 0))[0];
  return hit ? { domain: hit.domain, level: hit.level } : null;
}

/** 230/231 `learning_domains_in_text_hyper`: every field a text evidences. */
export function hyperDomainsInText(store: MockStore, value: unknown): Map<string, number> {
  const out = new Map<string, number>();
  for (const t of hyperTermsInText(store, value)) out.set(t.domain, Math.max(out.get(t.domain) ?? 0, t.level));
  return out;
}

/** 230 `hyper_content_level`. */
export function hyperContentLevel(title: unknown): number | null {
  const t = String(title ?? "").toLowerCase();
  if (/\b(advanced|masterclass|expert|deep dive|senior)\b/.test(t)) return 3;
  if (/\bintermediate\b/.test(t)) return 2;
  if (/\b(beginner|beginners|basics|basic|foundation|foundations|fundamentals|introduction|intro|starter|101|from zero|absolute)\b/.test(t)) return 1;
  return null;
}

// ── 231 §4: spelling and concepts ───────────────────────────────────────

/** 231 `hyper_osa_distance`: optimal-string-alignment distance. */
export function hyperOsaDistance(a: string, b: string): number {
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  if (a.length > 32 || b.length > 32) return Math.max(a.length, b.length);
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i += 1) {
    const row = d[i] as number[];
    const up = d[i - 1] as number[];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(up[j]! + 1, row[j - 1]! + 1, up[j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j]!, (d[i - 2] as number[])[j - 2]! + 1);
    }
  }
  return (d[a.length] as number[])[b.length]!;
}

/** pg_trgm `similarity` for a single lower-case word: shared trigrams of "  w " over all trigrams. */
export function trigramSimilarity(a: string, b: string): number {
  const grams = (w: string) => {
    const s = `  ${w} `;
    const out = new Set<string>();
    for (let i = 0; i + 3 <= s.length; i += 1) out.add(s.slice(i, i + 3));
    return out;
  };
  const ga = grams(a);
  const gb = grams(b);
  let shared = 0;
  for (const g of ga) if (gb.has(g)) shared += 1;
  const union = ga.size + gb.size - shared;
  return union === 0 ? 0 : shared / union;
}

/** 231 `hyper_spelling_words()`: what a misspelling may be corrected TO. */
export function hyperSpellingWords(store: MockStore): Set<string> {
  const words = [
    ...store.rows("learning_domain_terms").filter((r) => r.active !== false).flatMap((r) => hyperTextNormalized(r.term).split(" ")),
    ...HYPER_DOMAIN_TERMS.flatMap((t) => hyperTextNormalized(t.term).split(" ")),
    ...store.rows("topics").filter((t) => t.status === "active")
      .flatMap((t) => hyperTextNormalized(`${String(t.slug ?? "").replace(/-/g, " ")} ${t.label ?? ""}`).split(" ")),
    ...SPELLING_EXTRA_WORDS,
  ];
  return new Set(words.filter((w) => w.length >= 3));
}

/** 231 `hyper_word_in_catalogue`: a real title word or a partner's name is not a misspelling. */
export function hyperWordInCatalogue(store: MockStore, word: string): boolean {
  if (!/^[a-z]+$/.test(word)) return false;
  const re = new RegExp(`\\b${word}\\b`);
  const isPublic = (r: Row) => r.visibility == null || r.visibility === "" || r.visibility === "public";
  return store.rows("sessions").some((s) => isPublic(s) && re.test(String(s.title ?? "").toLowerCase()))
    || store.rows("campaigns").some((c) => isPublic(c) && re.test(String(c.title ?? "").toLowerCase()))
    || store.rows("mentor_profiles").some((m) => m.verified_title
      && re.test(`${String(store.rows("profiles").find((p) => p.id === m.user_id)?.full_name ?? "")} ${String(m.verified_title)}`.toLowerCase()));
}

export type QueryPlan = { hq: string; cq: string; corrected: boolean; concepts: string[] };

/** 231 `hyper_query_plan`: the query read word by word. */
export function hyperQueryPlan(store: MockStore, query: unknown): QueryPlan {
  const hq = hyperTextNormalized(query);
  const words = hq.split(" ").filter(Boolean);
  let dict: Set<string> | null = null;
  const dictionary = () => (dict ??= hyperSpellingWords(store));
  const commonPrefix = (a: string, b: string) => {
    let k = 0;
    while (k < Math.min(a.length, b.length) && a[k] === b[k]) k += 1;
    return k;
  };
  const fixed = words.map((w) => {
    if (w.length < 4 || !/^[a-z]+$/.test(w) || HYPER_FILLERS.has(w)) return w;
    const d = dictionary();
    if (d.has(w) || (w.endsWith("s") && d.has(w.slice(0, -1)))) return w;
    if (hyperWordInCatalogue(store, w) || (w.endsWith("s") && hyperWordInCatalogue(store, w.slice(0, -1)))) return w;
    const maxD = w.length <= 5 ? 1 : 2;
    const best = [...d]
      .filter((x) => x[0] === w[0] && Math.abs(x.length - w.length) <= 2)
      .map((x) => ({ x, dist: hyperOsaDistance(w, x), pre: commonPrefix(w, x), sim: trigramSimilarity(w, x) }))
      .filter((c) => c.dist <= maxD)
      .sort((a, b) => a.dist - b.dist || b.pre - a.pre || b.sim - a.sim
        || Math.abs(a.x.length - w.length) - Math.abs(b.x.length - w.length) || (a.x < b.x ? -1 : a.x > b.x ? 1 : 0))[0];
    return best ? best.x : w;
  });
  const concepts: string[] = [];
  for (const w of fixed) {
    if (HYPER_FILLERS.has(w) || /^[0-9]+$/.test(w) || w.length < 2 || concepts.includes(w)) continue;
    concepts.push(w);
  }
  return { hq, cq: fixed.join(" "), corrected: fixed.some((w, i) => w !== words[i]), concepts: concepts.slice(0, 8) };
}

/** 231 `hyper_concept_hits`: concepts a space-padded normalised text contains. */
export function hyperConceptHits(normText: string, concepts: string[]): string[] {
  return concepts.filter((c) => {
    if (c.length <= 2) return normText.includes(` ${c} `);
    const stem = c.length >= 5 && /s$/.test(c) && !/(ss|us|is|ics)$/.test(c) ? c.slice(0, -1) : c;
    return normText.includes(` ${stem}`);
  });
}

/** 231 `hyper_demand_canonical`: one need, however it was typed. */
export function hyperDemandCanonical(text: unknown): string {
  return hyperTextNormalized(text).split(" ").filter((w) => w !== "" && !HYPER_FILLERS.has(w))
    .map((w) => (w.length >= 5 && /s$/.test(w) && !/(ss|us|is|ics)$/.test(w) ? w.slice(0, -1) : w)).join(" ");
}

// ── the learner's field ────────────────────────────────────────────────

/** 231 `hyper_learning_focus`: 230's context, plus the curated terms of the text that resolved it. */
export function hyperLearningFocus(store: MockStore, uid: string | null): (Domain & { source: string; terms: string[] }) | null {
  if (!uid) return null;
  const lp = store.rows("learner_profiles").find((r) => r.user_id === uid);
  const current = lp?.current_level == null ? null : Number(lp.current_level);
  const sources: { text: string; source: string; profileLevel: boolean }[] = [];
  if (lp?.primary_vertical_key) {
    sources.push({ text: `${String(lp.primary_vertical_key).replace(/_/g, " ")} ${lp.area_of_study ?? ""} ${lp.goal ?? ""}`, source: "profile_focus", profileLevel: true });
  }
  const interests = store.rows("learner_interests").filter((r) => r.user_id === uid)
    .sort((a, b) => Number(a.priority ?? 0) - Number(b.priority ?? 0) || Number(a.id ?? 0) - Number(b.id ?? 0));
  for (const r of interests) sources.push({ text: `${r.vertical_key ?? ""} ${r.sub_vertical ?? ""}`.replace(/_/g, " "), source: "saved_interest", profileLevel: true });
  if (lp) sources.push({ text: `${lp.background ?? ""} ${lp.goal ?? ""}`, source: "learner_profile", profileLevel: true });
  const signals = store.rows("learner_search_signals")
    .filter((r) => r.user_id === uid && Date.parse(String(r.expires_at)) > Date.now())
    .sort((a, b) => Date.parse(String(b.last_searched_at)) - Date.parse(String(a.last_searched_at)));
  for (const s of signals) sources.push({ text: `${s.query_text ?? ""} ${s.vertical_key ?? ""}`, source: "recent_search", profileLevel: false });
  for (const s of sources) {
    const d = hyperDomainForText(store, s.text);
    if (!d) continue;
    const terms = [...new Set(hyperTermsInText(store, s.text).filter((t) => t.domain === d.domain).map((t) => t.norm))];
    return { domain: d.domain, level: s.profileLevel ? (current ?? d.level ?? 1) : d.level, source: s.source, terms };
  }
  return null;
}

/** 230 `hyper_learning_context_for_user` (231: a thin view of hyperLearningFocus). */
export function hyperLearningContext(store: MockStore, uid: string | null): (Domain & { source: string }) | null {
  const f = hyperLearningFocus(store, uid);
  return f ? { domain: f.domain, level: f.level, source: f.source } : null;
}

/** 230 `hyper_transition_allowed`. */
export function hyperTransitionAllowed(
  store: MockStore, sourceDomain: string | null, sourceLevel: number | null, targetDomain: string | null,
  targetMarker: number | null, targetTermLevel: number | null, exploreOk = true,
): boolean {
  if (!sourceDomain || !targetDomain) return false;
  const src = sourceLevel ?? 1;
  if (targetMarker !== null && targetMarker < src) return false;
  const ahead = targetMarker ?? targetTermLevel;
  if (ahead !== null && ahead > Math.min(5, src + 1)) return false;
  if (sourceDomain === targetDomain) return true;
  if (!exploreOk) return false;
  return store.rows("learning_domain_transitions").some((t) => t.active !== false && t.source_domain === sourceDomain
    && t.target_domain === targetDomain && src >= Number(t.min_source_level ?? 1)
    && (targetMarker ?? targetTermLevel ?? 1) <= Number(t.max_target_level ?? 5));
}

/** 230 `mentor_verified_domains`: LIVE credentials only (sense-aware since 231). */
export function mentorVerifiedDomains(store: MockStore, mentorId: string): Set<string> {
  const out = new Set<string>();
  for (const c of store.rows("mentor_credentials").filter((r) => r.user_id === mentorId && !r.revoked_at)) {
    for (const d of hyperDomainsInText(store, `${String(c.domain ?? "").replace(/_/g, " ")} ${c.verified_title ?? ""}`).keys()) out.add(d);
  }
  return out;
}

// ── 231 §1–§2: the two CLASSIC truth fixes (used by rpc.ts's base feed) ──

/**
 * 231 `partner_verified_only_in_dormant_tracks`: at least one live credential,
 * and every live credential in a vertical that exists and is not enabled.
 */
export function partnerVerifiedOnlyInDormantTracks(store: MockStore, mentorId: string): boolean {
  const live = store.rows("mentor_credentials").filter((r) => r.user_id === mentorId && !r.revoked_at);
  const disabled = (domain: unknown) => store.rows("verticals").some((v) => v.key === domain && v.enabled !== true);
  return live.length > 0 && live.every((c) => disabled(c.domain));
}

/**
 * 231 §2: the reason a partner card gets for matching the query. "Verified"
 * only when a LIVE credential carries the words; otherwise where they were found.
 */
export function partnerMatchReason(store: MockStore, mentor: Row, fullName: string, query: string): string {
  const credentialCarries = store.rows("mentor_credentials").some((c) => c.user_id === mentor.user_id && !c.revoked_at
    && `${String(c.domain ?? "")} ${String(c.verified_title ?? "")}`.toLowerCase().includes(query));
  if (credentialCarries) return "their verified profile matches your words";
  if (fullName.toLowerCase().includes(query)) return "matches the Learning Partner's name";
  if (String(mentor.bio ?? "").toLowerCase().includes(query)) return "matches the Learning Partner's description";
  return "matches the Learning Partner's profile";
}

// ── the hyper feed ─────────────────────────────────────────────────────

/** 093 `explicit_learning_tone`. */
function explicitTone(query: unknown): { urgent: boolean; beginner: boolean } {
  const t = String(query ?? "").toLowerCase();
  return {
    urgent: /(urgent|this week|next week|soon|interview|joining|exam)/.test(t),
    beginner: /(beginner|new to|basics|foundation)/.test(t),
  };
}

function exploreOkFor(store: MockStore, uid: string | null): boolean {
  return store.rows("recommendation_preferences").find((r) => r.user_id === uid)?.explore_outside_focus !== false;
}

const READINESS_REASONS = new Set(["already has enough learners to run", "has reached its learner floor"]);
const TRACK_MATCH = "verified in the track you selected";
const UNVERIFIED_PARTNER_MATCH = new Set(["matches the Learning Partner's description", "matches the Learning Partner's profile"]);
/** Reasons that claim the QUERY matched (SQL strings, and the mock base's wording of the same claims). */
const QUERY_REASONS = new Set([
  "matches your words in the title", "taught by the Learning Partner you named", "matches your search words",
  "matches your words in a learner-created pool", "the Learning Partner you named has taken this group",
  "shares topics with your searches or profile", "shares topics with your saved interests",
  "their verified profile matches your words", "matches the Learning Partner's name",
  "matches the Learning Partner's description", "matches the Learning Partner's profile",
]);
const LITERAL_REASONS = new Set([...QUERY_REASONS].filter((r) => !r.startsWith("shares topics")));

type Enriched = Row & {
  _score: number; _reasons: string[]; _domain: Domain | null; _marker: number | null; _lowRated: boolean;
  _soldOut: boolean; _partner: string | null; _startsAt: number; _seatsLeft: number | null; _collapseKey: string | null;
};

/** 230/231 §4/§6 — `recommend_learning_feed_hyper` (called only with the hyper flag on). */
export function hyperFeedMock(store: MockStore, params: Record<string, unknown>, uid: string | null, h: HyperHelpers): RpcResult {
  const query = String(params.p_query ?? "");
  const plan = hyperQueryPlan(store, query);
  const qnTyped = learningTextNormalized(query);
  const qn = plan.corrected ? plan.cq : qnTyped;
  const useTone = params.p_use_tone === true;
  const useBehavior = params.p_use_behavior === true;
  const pages = qnTyped.trim() === "" ? [0, 30, 60, 90] : [0, 30];

  // 231 (#59): the literal reading, and — only when something was corrected —
  // one reading per corrected word. The literal row wins; otherwise the
  // strongest trustworthy single-word row.
  const picked = new Map<string, Row & { _via: number; _rank: number }>();
  const consider = (row: Row, via: number) => {
    const key = `${String(row.kind)}:${String(row.entity_id)}`;
    const reasons = Array.isArray(row.rank_reasons) ? row.rank_reasons.map(String) : [];
    const rank = Number(row.score ?? 0) - (row.kind === "mentor" && reasons.some((r) => UNVERIFIED_PARTNER_MATCH.has(r)) ? 50 : 0);
    const prev = picked.get(key);
    if (!prev || via < prev._via || (via === prev._via && rank > prev._rank)) picked.set(key, { ...row, _via: via, _rank: rank });
  };
  for (const offset of pages) {
    const r = h.base(store, { ...params, p_limit: 30, p_offset: offset }, uid);
    if (r.error) return r;
    if (Array.isArray(r.data)) for (const row of r.data as Row[]) consider(row, 0);
  }
  if (plan.corrected) {
    for (const concept of plan.concepts) {
      const r = h.base(store, { ...params, p_query: concept, p_limit: 30, p_offset: 0 }, uid);
      if (r.error) return r;
      if (Array.isArray(r.data)) for (const row of r.data as Row[]) consider(row, 1);
    }
  }
  const qDomain = hyperDomainForText(store, plan.cq)?.domain ?? null;
  // 231 (#28): an ambiguous query word in its curated sense, and that sense's field.
  const cqPadded = ` ${plan.cq} `;
  const ambiguousInQuery = [...new Set(HYPER_AMBIGUOUS_CUES.map((a) => a.term))]
    .filter((t) => cqPadded.includes(` ${t} `) && !HYPER_AMBIGUOUS_CUES.some((a) => a.term === t && cqPadded.includes(` ${a.cue} `)))
    .map((t) => ({ term: t, domain: allTerms(store).filter((x) => x.norm === t).sort((a, b) => a.src - b.src)[0]?.domain ?? null }));

  const tone = useTone ? explicitTone(plan.corrected ? plan.cq : query) : { urgent: false, beginner: false };
  const lp = uid ? store.rows("learner_profiles").find((r) => r.user_id === uid) : undefined;
  const levelOne = Number(lp?.current_level ?? 0) === 1;
  const prefLang = uid ? String(store.rows("profiles").find((p) => p.id === uid)?.preferred_language ?? "en") : "en";
  const focus = hyperLearningContext(store, uid);
  const affinity = store.rows("learning_affinity_edges").filter((e) => e.active !== false && qn !== ""
    && ` ${hyperTextNormalized(qn)} `.includes(` ${hyperTextNormalized(e.source_term)} `));
  const feedback = useBehavior && uid
    ? store.rows("recommendation_feedback").filter((f) => f.user_id === uid && Date.parse(String(f.created_at ?? new Date().toISOString())) > Date.now() - 180 * 86_400_000)
    : [];
  const dismissedKeys = new Set(feedback.filter((f) => f.action === "dismiss").map((f) => `${f.entity_kind}:${f.entity_id}`));
  const dismissed = [...dismissedKeys].map((key) => {
    const [kind, id] = key.split(":") as [string, string];
    const s = kind === "session" ? store.rows("sessions").find((r) => String(r.id) === id) : undefined;
    const c = kind === "campaign" ? store.rows("campaigns").find((r) => String(r.id) === id) : undefined;
    const m = kind === "mentor" ? store.rows("mentor_profiles").find((r) => String(r.user_id) === id) : undefined;
    return {
      normTitle: learningTextNormalized(s?.title ?? c?.title ?? ""),
      domain: hyperDomainForText(store, `${s?.vertical_key ?? c?.vertical_key ?? m?.domain ?? ""} ${s?.title ?? c?.title ?? m?.verified_title ?? ""}`)?.domain ?? null,
    };
  });
  const positive = (kind: unknown, id: unknown) => feedback.filter((f) => f.entity_kind === kind && f.entity_id === id
    && ["join", "complete", "save"].includes(String(f.action))).length;

  const rows: Enriched[] = [];
  for (const row of picked.values()) {
    const kind = String(row.kind);
    const id = String(row.entity_id);
    const via = row._via;
    if (dismissedKeys.has(`${kind}:${id}`)) continue;
    const s = kind === "session" ? store.rows("sessions").find((r) => String(r.id) === id) : undefined;
    const c = kind === "campaign" ? store.rows("campaigns").find((r) => String(r.id) === id) : undefined;
    const partner = kind === "session" ? String(s?.mentor_id ?? "") || null : kind === "mentor" ? id : null;
    const qPartner = kind === "session" ? partner : kind === "campaign" ? (c?.mentor_id == null ? null : String(c.mentor_id)) : null;
    // P0-1: finished classes, expired pools, and the caller's own things.
    if (kind === "session" && s?.status === "completed") continue;
    if (kind === "campaign" && c?.status === "expired") continue;
    if (uid && ((kind === "session" && partner === uid) || (kind === "campaign" && c?.mentor_id === uid) || (kind === "mentor" && id === uid))) continue;
    if (kind === "mentor" && partner && partnerVerifiedOnlyInDormantTracks(store, partner)) continue;
    const creds = partner ? store.rows("mentor_credentials").filter((r) => r.user_id === partner && !r.revoked_at) : [];

    const mp = partner ? store.rows("mentor_profiles").find((r) => r.user_id === partner) : undefined;
    const qm = qPartner ? store.rows("mentor_profiles").find((r) => r.user_id === qPartner) : undefined;
    const lowRated = Number(mp?.rating_count ?? 0) >= 3 && Number(mp?.rating_avg ?? 5) < 3.0;
    const seats = s ? store.rows("session_participants").filter((p) => p.session_id === s.id && p.seat_status !== "released").length : 0;
    const capacity = s?.capacity == null ? null : Number(s.capacity);
    const soldOut = kind === "session" && capacity !== null && seats >= capacity;
    const startsAt = Date.parse(String(s?.scheduled_at ?? ""));
    const timingOk = kind === "session" && (s?.status === "live"
      || (["scheduled", "confirmed"].includes(String(s?.status)) && startsAt < Date.now() + 14 * 86_400_000));
    const vertical = s?.vertical_key ?? c?.vertical_key ?? (kind === "mentor" ? mp?.domain : "") ?? "";
    const normText = ` ${hyperTextNormalized(`${vertical} ${row.title ?? ""} ${row.subtitle ?? ""}`)} `;
    const domain = hyperDomainForText(store, normText);
    const marker = kind === "session" || kind === "campaign" ? hyperContentLevel(row.title) : null;
    // 231 (#28): the query meant the curated sense; this item is the other one.
    if (ambiguousInQuery.some((a) => normText.includes(` ${a.term} `)
      && HYPER_AMBIGUOUS_CUES.some((x) => x.term === a.term && normText.includes(` ${x.cue} `)) && (domain?.domain ?? null) !== a.domain)) continue;

    const reasons = Array.isArray(row.rank_reasons) ? row.rank_reasons.map(String) : [];
    const credText = hyperTextNormalized(creds.map((r) => `${r.domain ?? ""} ${r.verified_title ?? ""}`).join(" "));
    const descr = String(s?.description ?? c?.description ?? "");
    const topicsText = s ? store.rows("session_topics").filter((t) => t.session_id === s.id).map((t) => String(t.topic_slug).replace(/-/g, " ")).join(" ") : "";
    const covText = kind === "mentor"
      ? ` ${hyperTextNormalized(`${row.title ?? ""} ${row.subtitle ?? ""}`)} ${credText} `
      : ` ${hyperTextNormalized(`${row.title ?? ""} ${row.subtitle ?? ""} ${descr} ${topicsText}`)} `;
    const hits = hyperConceptHits(covText, plan.concepts);
    const n = plan.concepts.length;
    const literalHit = via === 0 && qnTyped !== "" && (reasons.some((r) => LITERAL_REASONS.has(r)) || descr.toLowerCase().includes(qnTyped));
    // 231 (#59): a row found through ONE corrected word must cover half the query, or sit in the field it names.
    if (via === 1 && !(hits.length * 2 >= n || (hits.length > 0 && (domain?.domain ?? null) === qDomain))) continue;
    const coverageBonus = n >= 2 && !literalHit && hits.length > 0 ? sqlRound(60 * (hits.length / n) ** 2) : 0;
    const bioOnly = kind === "mentor" && reasons.some((r) => UNVERIFIED_PARTNER_MATCH.has(r));
    const trackUnverified = kind === "mentor" && reasons.includes(TRACK_MATCH)
      && !creds.some((r) => r.domain === params.p_vertical);
    const likeDismissed = dismissed.some((d) => ((kind === "session" || kind === "campaign") && d.normTitle !== "" && d.normTitle === learningTextNormalized(row.title))
      || (d.domain !== null && d.domain === domain?.domain && d.domain !== (focus?.domain ?? null)));
    const nextStepOk = !(tone.beginner || (levelOne && focus !== null && domain?.domain === focus.domain));
    const edge = nextStepOk
      ? affinity.filter((a) => `${row.title ?? ""} ${row.subtitle ?? ""}`.toLowerCase().includes(String(a.target_term).toLowerCase()))
        .sort((a, b) => Number(b.weight) - Number(a.weight) || String(a.target_term).localeCompare(String(b.target_term)))[0]
      : undefined;
    // 231 (#54): a rating backed by 5+ learners, and classes not abandoned. Never volume, never price.
    const quality = kind === "session" || kind === "campaign"
      ? (Number(qm?.rating_count ?? 0) >= 5 ? Math.max(-10, Math.min(8, sqlRound((Number(qm?.rating_avg ?? 4) - 4) * 10))) : 0)
        - Math.min(9, 3 * Number(qm?.abandonment_flags ?? 0))
      : 0;
    // 231 (trust): an open-track class on a curated subject its partner holds no live credential for.
    const offCredential = kind === "session" && s?.vertical_key === "general" && domain !== null && qPartner !== null
      && !mentorVerifiedDomains(store, qPartner).has(domain.domain);
    // 231 (#10): a non-default profile language, with no medium filter chosen.
    const langBonus = params.p_language == null && (prefLang === "hi" || prefLang === "bn") && kind === "session" && s?.language === prefLang ? 8 : 0;

    let score = Number(row.score ?? 0);
    if (edge) score += Number(edge.weight ?? 0);
    if (timingOk && tone.urgent) score += 8;
    score += Math.min(12, positive(kind, id) * 3);
    if (soldOut) score -= 8;
    if (bioOnly) score -= 50;
    if (trackUnverified) score -= 25;
    if (likeDismissed) score -= 25;
    score += coverageBonus + langBonus + quality;
    if (offCredential) score -= 50;

    const kept = reasons.filter((r) => !(READINESS_REASONS.has(r) && soldOut) && !(r === TRACK_MATCH && trackUnverified)
      && !(via === 1 && QUERY_REASONS.has(r)));
    if (hits.length > 0 && (coverageBonus > 0 || via === 1)) kept.push(`matches your search words: ${hits.join(", ")}`);
    if (langBonus > 0) kept.push("runs in your preferred language");
    if (edge) kept.push(`Related next step: ${String(edge.reason)}`);
    if (timingOk && tone.urgent) kept.push("Matches your explicit timing words");

    const plain = Object.fromEntries(Object.entries(row).filter(([k]) => !k.startsWith("_")));
    rows.push({
      ...plain, _score: score, _reasons: kept, _domain: domain, _marker: marker, _lowRated: lowRated, _soldOut: soldOut,
      _partner: partner, _startsAt: Number.isFinite(startsAt) ? startsAt : 0, _seatsLeft: capacity === null ? null : Math.max(0, capacity - seats),
      _collapseKey: kind === "session" ? `${partner}|${learningTextNormalized(row.title)}` : null,
    });
  }

  // P2 (#47): identical runs collapse into the best-scored, earliest one.
  const groups = new Map<string, Enriched[]>();
  for (const r of rows) if (r._collapseKey) groups.set(r._collapseKey, [...(groups.get(r._collapseKey) ?? []), r]);
  const kept: (Enriched & { _more: number })[] = [];
  for (const r of rows) {
    if (!r._collapseKey) { kept.push({ ...r, _more: 0 }); continue; }
    const group = (groups.get(r._collapseKey) ?? [r]).slice().sort((a, b) => b._score - a._score || a._startsAt - b._startsAt || String(a.entity_id).localeCompare(String(b.entity_id)));
    if (group[0] === r) kept.push({ ...r, _more: group.length - 1 });
  }
  kept.sort((a, b) => Number(a._lowRated) - Number(b._lowRated) || b._score - a._score
    || String(a.title).localeCompare(String(b.title)) || String(a.entity_id).localeCompare(String(b.entity_id)));

  const limit = Math.max(1, Math.min(Number(params.p_limit ?? 12), 120));
  const offset = Math.max(0, Number(params.p_offset ?? 0));
  const out = kept.map((r) => {
    const reasons = [...r._reasons];
    if (r._more === 1) reasons.push("1 more upcoming date of this class");
    if (r._more > 1) reasons.push(`${r._more} more upcoming dates of this class`);
    const meta = { ...((r.metadata && typeof r.metadata === "object") ? r.metadata as Record<string, unknown> : {}) };
    if (r._domain) { meta.learningDomain = r._domain.domain; meta.domainLevel = r._domain.level; }
    if (r._marker !== null) meta.contentLevel = r._marker;
    if (r._seatsLeft !== null) meta.seatsLeft = r._seatsLeft;
    if (r._soldOut) meta.soldOut = true;
    if (r._lowRated) meta.lowRated = true;
    if (r._more > 0) meta.moreDates = r._more;
    if (plan.corrected) meta.correctedQuery = plan.cq;
    const plain = Object.fromEntries(Object.entries(r).filter(([k]) => !k.startsWith("_")));
    return { ...plain, score: r._score, rank_reasons: reasons, metadata: meta, total_count: kept.length };
  });
  return ok(out.slice(offset, offset + limit));
}

/** 230/231 §5/§7 — `recommend_learning_feed_strict` with the hyper flag on. */
export function strictFeedHyperMock(store: MockStore, params: Record<string, unknown>, uid: string | null, h: HyperHelpers): RpcResult {
  if (!uid || !h.flagOn(store, "enableStrictDomainRecommendations", uid, "learner")) return ok([]);
  const explicitText = `${params.p_query ?? ""} ${String(params.p_vertical ?? "").replace(/_/g, " ")}`;
  const explicit = hyperDomainForText(store, explicitText);
  const ctx = explicit
    ? { ...explicit, source: "explicit_search", terms: [...new Set(hyperTermsInText(store, explicitText).filter((t) => t.domain === explicit.domain).map((t) => t.norm))] }
    : hyperLearningFocus(store, uid);
  if (!ctx) return ok([]);
  const exploreOk = exploreOkFor(store, uid);
  const base = hyperFeedMock(store, { ...params, p_limit: 120, p_offset: 0 }, uid, h);
  if (base.error || !Array.isArray(base.data)) return base;
  const joinedSessions = new Set(store.rows("session_participants").filter((p) => p.user_id === uid && p.seat_status !== "released").map((p) => String(p.session_id)));
  const myPools = new Set([
    ...store.rows("campaign_members").filter((m) => m.user_id === uid).map((m) => String(m.campaign_id)),
    ...store.rows("campaigns").filter((c) => c.originator_id === uid).map((c) => String(c.id)),
  ]);
  const verticalOf = (row: Row): string => {
    const id = String(row.entity_id);
    if (row.kind === "session") return String(store.rows("sessions").find((s) => String(s.id) === id)?.vertical_key ?? "");
    if (row.kind === "campaign") return String(store.rows("campaigns").find((c) => String(c.id) === id)?.vertical_key ?? "");
    if (row.kind === "mentor") return String(store.rows("mentor_profiles").find((m) => String(m.user_id) === id)?.domain ?? "");
    return "";
  };
  const rows = (base.data as Row[]).filter((row) => {
    const meta = (row.metadata ?? {}) as Record<string, unknown>;
    const domain = typeof meta.learningDomain === "string" ? meta.learningDomain : null;
    const marker = typeof meta.contentLevel === "number" ? meta.contentLevel : null;
    const termLevel = typeof meta.domainLevel === "number" ? meta.domainLevel : null;
    if (!hyperTransitionAllowed(store, ctx.domain, ctx.level, domain, marker, termLevel, exploreOk)) return false;
    if (meta.soldOut === true) return false;
    if (row.kind === "session" && joinedSessions.has(String(row.entity_id))) return false;
    if (row.kind === "campaign" && myPools.has(String(row.entity_id))) return false;
    return true;
  }).map((row) => {
    const meta = (row.metadata ?? {}) as Record<string, unknown>;
    const domain = String(meta.learningDomain);
    const edge = store.rows("learning_domain_transitions").find((t) => t.active !== false && t.source_domain === ctx.domain && t.target_domain === domain);
    const itemNorm = ` ${hyperTextNormalized(`${verticalOf(row)} ${row.title ?? ""} ${row.subtitle ?? ""}`)} `;
    // 231 (#5): "Same learning field" only for the subject that put the learner in it.
    const sameSubject = ctx.terms.some((t) => itemNorm.includes(` ${t} `));
    const reason = domain === ctx.domain
      ? (sameSubject ? (typeof meta.contentLevel === "number" ? "Same learning field · same or next level" : "Same learning field") : "Related to your learning field")
      : String(edge?.reason ?? "Curated next step");
    return {
      ...row,
      rank_reasons: [...(Array.isArray(row.rank_reasons) ? row.rank_reasons.map(String) : []), reason],
      metadata: { ...meta, learningLevel: meta.contentLevel ?? meta.domainLevel, contextSource: ctx.source },
    };
  });
  const limit = Math.max(1, Math.min(Number(params.p_limit ?? 12), 30));
  const offset = Math.max(0, Number(params.p_offset ?? 0));
  // 249 (#26): the automatic shelf follows the search rule.
  const pct = Number(store.rows("search_exploration_settings").find((r) => r.id === 1)?.exploration_pct ?? 20);
  const inField = (r: Row) => ((r.metadata ?? {}) as Record<string, unknown>).learningDomain === ctx.domain;
  const { main, extras } = capExploration(rows, inField, pct, limit);
  return ok(withExtras(main, exploreOk ? extras : [], offset, limit));
}

/** 230/231 §6/§8 — `recommend_learning_feed_explore_hyper` (explicit search, hyper flag on). */
export function exploreHyperMock(store: MockStore, params: Record<string, unknown>, uid: string | null, h: HyperHelpers): RpcResult {
  const focus = hyperLearningContext(store, uid);
  const exploreOk = exploreOkFor(store, uid);
  // 231 (#58): an explicit query that names a field leads — unless the learner opted out of exploring.
  const queryField = hyperDomainForText(store, hyperQueryPlan(store, params.p_query).cq)?.domain ?? null;
  const field = !focus ? null : exploreOk && queryField ? queryField : focus.domain;
  const pct = Number(store.rows("search_exploration_settings").find((r) => r.id === 1)?.exploration_pct ?? 20);
  const limit = Math.max(1, Math.min(Number(params.p_limit ?? 12), 30));
  const offset = Math.max(0, Number(params.p_offset ?? 0));
  const pool = hyperFeedMock(store, { ...params, p_limit: 120, p_offset: 0 }, uid, h);
  if (pool.error || !Array.isArray(pool.data)) return pool;
  const ordered = pool.data as Row[]; // already in (lowRated, score desc, title, id) order
  const inField = (r: Row) => ((r.metadata ?? {}) as Record<string, unknown>).learningDomain === (field ?? undefined);
  let main: Row[];
  let extras: Row[] = [];
  if (field && !exploreOk) {
    // P0-3: opted out of exploring — the field only.
    main = ordered.filter(inField);
  } else if (field && !ordered.some(inField)) {
    // 269: nothing in the field answers this query, so there is no field to
    // explore OUT of — the matches are the results, as with no field at all.
    main = ordered;
  } else if (field) {
    // 249 (#26): a cap, not an interleave — see `capExploration`.
    ({ main, extras } = capExploration(ordered, inField, pct, limit));
  } else {
    main = ordered;
  }
  return ok(withExtras(main, extras, offset, limit));
}

/** 249: page `offset/limit` of `main`, then — beside page 1 only — the labelled extras. */
function withExtras(main: Row[], extras: Row[], offset: number, limit: number): Row[] {
  const page = main.slice(offset, offset + limit).map((row) => ({ ...row, total_count: main.length }));
  if (offset > 0) return page;
  return [...page, ...extras.map((row) => ({
    ...row,
    metadata: { ...((row.metadata ?? {}) as Record<string, unknown>), section: "also_worth_a_look" },
    total_count: main.length,
  }))];
}

/** 230 §7 — `recommended_mentors_for_learner_hyper`. */
export function recommendedPartnersHyperMock(store: MockStore, params: Record<string, unknown>, uid: string | null, h: HyperHelpers): RpcResult {
  if (!uid || !h.flagOn(store, "enableTrustWeightedPartnerRanking", uid, "learner") || !h.flagOn(store, "enableStrictDomainRecommendations", uid, "learner")) return ok([]);
  const ctx = hyperLearningContext(store, uid);
  if (!ctx) return ok([]);
  const exploreOk = exploreOkFor(store, uid);
  const rows = store.rows("mentor_profiles").filter((m) => m.verified_title && m.user_id !== uid
    && store.rows("role_memberships").some((r) => r.user_id === m.user_id && r.role === "mentor" && r.status === "active")
    && !store.rows("user_blocks").some((b) => (b.blocker_id === uid && b.blocked_id === m.user_id) || (b.blocker_id === m.user_id && b.blocked_id === uid)))
    .map((m) => {
      const verified = mentorVerifiedDomains(store, String(m.user_id));
      if (![...verified].some((d) => hyperTransitionAllowed(store, ctx.domain, ctx.level, d, null, null, exploreOk))) return null;
      const credentials = store.rows("mentor_credentials").filter((c) => c.user_id === m.user_id && !c.revoked_at).length;
      const links = store.rows("mentor_profile_links").filter((l) => l.user_id === m.user_id && l.status === "approved").length;
      const endorsements = store.rows("mentor_skill_endorsements").filter((e) => e.mentor_id === m.user_id && e.visible === true).length;
      const ratingCount = Number(m.rating_count ?? 0);
      const sessions = Number(m.sessions_completed ?? 0);
      const score = Math.min(100, 55 + Math.min(15, sessions) + Math.min(8, credentials * 3) + Math.min(5, links * 2) + Math.min(7, endorsements * 2)
        + (ratingCount >= 3 ? Math.min(10, Math.round(Number(m.rating_avg ?? 0) * 2)) : 0));
      const name = store.rows("profiles").find((p) => p.id === m.user_id)?.full_name ?? "Verified partner";
      return {
        mentor_id: m.user_id, mentor_name: name, verified_title: m.verified_title, domain: m.domain ?? null, bio: m.bio ?? null,
        rating_avg: m.rating_avg ?? null, rating_count: ratingCount, sessions_completed: sessions, learners_taught: Number(m.learners_taught ?? 0),
        match_score: score,
        rank_reasons: [
          verified.has(ctx.domain) ? "Verified in your current learning field" : "Verified in a curated next-step field",
          ...(credentials ? [`${credentials} reviewed domain credential${credentials === 1 ? "" : "s"}`] : []),
          ...(endorsements ? [`${endorsements} attendance-backed skill endorsement${endorsements === 1 ? "" : "s"}`] : []),
          ...(links ? [`${links} reviewed professional profile link${links === 1 ? "" : "s"}`] : []),
          ...(sessions > 0 ? [`${sessions} completed class${sessions === 1 ? "" : "es"}`] : []),
          ...(ratingCount >= 3 ? [`Learner rating ${String(m.rating_avg)} from ${ratingCount} reviews`] : []),
        ],
        credential_count: credentials, approved_link_count: links, endorsement_count: endorsements,
        _lowRated: ratingCount >= 3 && Number(m.rating_avg ?? 5) < 3.0,
      };
    }).filter((r): r is NonNullable<typeof r> => r !== null);
  rows.sort((a, b) => Number(a._lowRated) - Number(b._lowRated) || b.match_score - a.match_score || b.rating_count - a.rating_count
    || b.sessions_completed - a.sessions_completed || String(a.mentor_name).localeCompare(String(b.mentor_name)));
  return ok(rows.slice(0, Math.max(1, Math.min(Number(params.p_limit ?? 6), 12)))
    .map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => k !== "_lowRated"))));
}

/** 230 §8 — `mentor_opportunity_feed_hyper`: fields from live credentials only. */
export function mentorOpportunityFeedHyperMock(store: MockStore, params: Record<string, unknown>, uid: string | null, h: HyperHelpers): RpcResult {
  if (!uid || !h.flagOn(store, "enablePersonalizedPartnerHome", uid, "mentor")) return ok([]);
  const domains = mentorVerifiedDomains(store, uid);
  const out: Row[] = [];
  for (const c of store.rows("campaigns").filter((r) => ["gathering_learners", "open_to_mentors"].includes(String(r.status))
    && Date.parse(String(r.expires_at)) > Date.now() && (r.visibility == null || r.visibility === "" || r.visibility === "public")
    // 270: a pool in a switched-off track is not offered (dormant tracks are absent).
    && store.rows("verticals").some((v) => v.key === r.vertical_key && v.enabled === true))) {
    const d = hyperDomainForText(store, `${c.vertical_key ?? ""} ${c.title ?? ""} ${c.description ?? ""}`);
    if (!d || !domains.has(d.domain)) continue;
    const n = store.rows("campaign_members").filter((m) => m.campaign_id === c.id).length;
    out.push({
      kind: "campaign", entity_id: String(c.id), title: c.title, subtitle: `${n} learners gathering`, href: `/campaigns/${String(c.id)}`,
      match_score: Math.min(100, 55 + Math.min(25, n * 5) + (c.status === "open_to_mentors" ? 15 : 5)),
      rank_reasons: ["matches your verified field", ...(c.status === "open_to_mentors" ? ["the group is ready for a Learning Partner"] : [])],
      metadata: { verticalKey: c.vertical_key, status: c.status, learnerCount: n },
    });
  }
  if (h.flagOn(store, "enablePartnerLearnerDiscovery", uid, "mentor")) {
    for (const s of store.rows("learner_search_signals").filter((r) => Date.parse(String(r.expires_at)) > Date.now() && r.user_id !== uid)) {
      const pref = store.rows("learner_partner_discovery_preferences").find((r) => r.user_id === s.user_id);
      if (pref?.discoverable_to_partners !== true) continue;
      const d = hyperDomainForText(store, `${s.vertical_key ?? ""} ${s.query_text ?? ""}`);
      if (!d || !domains.has(d.domain)) continue;
      const recent = Date.parse(String(s.last_searched_at)) > Date.now() - 7 * 86_400_000;
      out.push({
        kind: "learner", entity_id: String(s.id), title: "Opted-in learner", subtitle: String(s.query_text ?? "").slice(0, 120), href: "/mentor/demand",
        match_score: Math.min(100, 60 + (recent ? 20 : 8) + (pref.allow_session_invites === true ? 10 : 0)),
        rank_reasons: ["their current need matches your verified field", ...(recent ? ["recent learning intent"] : []),
          ...(pref.allow_session_invites === true ? ["open to relevant class invitations"] : [])],
        metadata: { searchSignalId: s.id, allowInvites: pref.allow_session_invites === true, query: s.query_text, verticalKey: s.vertical_key },
      });
    }
  }
  out.sort((a, b) => Number(b.match_score) - Number(a.match_score) || String(a.title).localeCompare(String(b.title)) || String(a.entity_id).localeCompare(String(b.entity_id)));
  const limit = Math.max(1, Math.min(Number(params.p_limit ?? 20), 50));
  const offset = Math.max(0, Number(params.p_offset ?? 0));
  return ok(out.slice(offset, offset + limit).map((r) => ({ ...r, total_count: out.length })));
}

/**
 * 231 §9 — `partner_demand_summary_hyper`: one bucket per need however it was
 * typed; the floor of three learners and the no-identity rule are unchanged.
 */
export function partnerDemandSummaryHyperMock(store: MockStore, params: Record<string, unknown>, uid: string | null): RpcResult {
  if (!uid) return ok([]);
  const domains = mentorVerifiedDomains(store, uid);
  const days = Math.max(1, Math.min(Number(params.p_days ?? 30), 180));
  const floor = Math.max(3, Number(params.p_min_learners ?? 3));
  const since = Date.now() - days * 86_400_000;
  type Bucket = { vertical: string | null; users: Set<string>; invites: Set<string>; terms: Map<string, number>; recent: number };
  const buckets = new Map<string, Bucket>();
  for (const s of store.rows("learner_search_signals")) {
    const at = Date.parse(String(s.last_searched_at ?? ""));
    if (!(at > since) || s.user_id === uid) continue;
    const d = hyperDomainForText(store, `${s.vertical_key ?? ""} ${s.query_text ?? ""}`);
    if (!d || !domains.has(d.domain)) continue;
    const term = hyperDemandCanonical(s.query_text);
    if (term === "") continue;
    const bucketWords = [...new Set(term.split(" "))].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).join(" ");
    const vertical = s.vertical_key == null ? null : String(s.vertical_key);
    const key = `${bucketWords}|${vertical ?? ""}`;
    const b = buckets.get(key) ?? { vertical, users: new Set<string>(), invites: new Set<string>(), terms: new Map<string, number>(), recent: 0 };
    b.users.add(String(s.user_id));
    if (store.rows("learner_partner_discovery_preferences").some((p) => p.user_id === s.user_id && p.allow_session_invites === true)) b.invites.add(String(s.user_id));
    b.terms.set(term, (b.terms.get(term) ?? 0) + 1);
    b.recent = Math.max(b.recent, at);
    buckets.set(key, b);
  }
  const rows = [...buckets.values()].filter((b) => b.users.size >= floor).map((b) => {
    // Postgres mode(): the most frequent canonical form; equal counts → the first in sort order.
    const shown = [...b.terms.entries()].sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0))[0]?.[0] ?? "";
    return { query_term: shown.slice(0, 80), vertical_key: b.vertical, learner_count: b.users.size, open_to_invites: b.invites.size, most_recent: new Date(b.recent).toISOString() };
  });
  rows.sort((a, b) => b.learner_count - a.learner_count || Date.parse(b.most_recent) - Date.parse(a.most_recent));
  return ok(rows.slice(0, 40));
}
