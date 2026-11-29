/**
 * ═══════════════════════════════════════════════════════════════════════
 *  235 — THE VOCABULARY IS DATA. THIS FILE HOLDS NO WORDS.
 * ═══════════════════════════════════════════════════════════════════════
 *  Every word the matcher knows — exam names in every script, the romanised
 *  Hindi markers, the English function words, the cues for "I need" and "I
 *  teach", the concept → track mapping — lives in three Postgres tables
 *  (migration 235) that staff edit at runtime in /admin/demand-signals:
 *
 *    demand_topic_concepts   what a pool can be about, its kind, families,
 *                            implications and tracks
 *    demand_topic_terms      every way of writing a concept, per language
 *    demand_lexicon_terms    word lists that are not topics: language
 *                            markers, intent cues, schedule words …
 *
 *  A new exam, a new language or a new spelling is a row, not a deploy. The
 *  server loads the rows through the repository (`vocabularyStore.ts`, 60s
 *  cache) and compiles them here into lookup structures. What stays in CODE
 *  is only what is algorithm rather than vocabulary: Unicode script ranges,
 *  normalisation, the romanised-Hindi key, edit distance.
 *
 *  Pure: no I/O. Compiling an empty snapshot is valid and gives script-only
 *  language detection and no matches — the fail-safe when the database is
 *  unreachable.
 */
import { containsTerm, indexTerm, isLatinToken, normaliseForMatch, romanKey, romanPhrase, type IndexedTerm } from "./text";

/* ── the rows, as the repository hands them over ─────────────────────── */

export const CONCEPT_KINDS = ["exam", "subject", "skill", "topic", "stage", "generic"] as const;
export type ConceptKind = (typeof CONCEPT_KINDS)[number];

/**
 * The word lists that are not topics. Each row is (kind, term, value,
 * weight, language). `value` qualifies a row where the kind needs it — the
 * language code a language NAME stands for, the time of day a schedule word
 * means, the concept an ambiguous word may resolve to.
 */
export const LEXICON_KINDS = [
  "hinglish", //          romanised Hindi; weight 1 = only Hindi uses it, 0.5 = Indian English too
  "english", //           weight 1 = function word, 0.5 = common content word
  "hindi_marker", //      Devanagari words Hindi uses and Marathi does not
  "marathi_marker", //    and the reverse
  "seeking", //           "I need", "chahiye", "চাই" — weight is how explicit
  "offering", //          "I teach", "नया बैच" — weight is how explicit
  "urgency",
  "opt_out", //           "do not contact" — the poster's own words
  "schedule", //          value: weekend | weekday | evening | morning | night
  "mode", //              value: online | offline
  "level", //             value: beginner | intermediate | advanced
  "negation", //          "not", "nahi", "नहीं" — for "not for beginners"
  "language_name", //     value: the two-letter code the name stands for
  "lang_only", //         value: before | after — "only Hindi", "Hindi only"
  "lang_preferred", //    value: before | after — "in Hindi", "Hindi me", "हिंदी में"
  "lang_locative", //     value: the code — a name already inflected "in X" (তামিলে, తెలుగులో)
  "currency", //          "rs", "rupees", "रुपये", "₹"
  "name_intro", //        "my name is", "मेरा नाम" — the next word is a name and is removed;
  //                      value `capitalised`: only when that word starts with a capital ("I am")
  "contact_cue", //       "call", "whatsapp", "नंबर" — makes a non-standard digit run a phone number
  "ambiguous", //         value: concept key — a bare word with two meanings ("spring")
  "ambiguous_needs", //   value: concept key — a word that settles it AS the concept
  "ambiguous_against", // value: concept key — a word that settles it as something else
  "ambiguous_acronym", // value: concept key — written in capitals, it is the concept ("GATE")
] as const;
export type LexiconKind = (typeof LEXICON_KINDS)[number];

/** Languages a vocabulary row may be tagged with. `hi-Latn` rows are compared through `romanKey`. */
export const VOCAB_LANGUAGES = ["en", "hi-Latn", "hi", "mr", "bn", "ta", "te", "gu", "pa", "kn", "ml", "or", "ur", "any"] as const;
export type VocabLanguage = (typeof VOCAB_LANGUAGES)[number];

export type RawConcept = {
  key: string;
  label: string;
  kind: ConceptKind;
  families: string[];
  implies: string[];
  verticals: string[];
};
export type RawTopicTerm = { conceptKey: string; term: string; languageCode: string };
export type RawLexiconTerm = { kind: string; term: string; value: string | null; weight: number; languageCode: string };
export type RawVocabulary = {
  concepts: RawConcept[];
  terms: RawTopicTerm[];
  lexicon: RawLexiconTerm[];
  /** When the snapshot was read; part of the evidence a card can show. */
  loadedAt?: string;
};

/* ── compiled ───────────────────────────────────────────────────────── */

export type CompiledTerm = IndexedTerm & {
  /** Romanised Hindi: compared through `romanKey`, word by word. */
  roman: boolean;
  /** The row as written, for display. */
  raw: string;
};

export type CompiledConcept = RawConcept & { terms: CompiledTerm[] };

export type CompiledLexiconEntry = CompiledTerm & { value: string | null; weight: number };

export type Vocabulary = {
  concepts: CompiledConcept[];
  conceptByKey: ReadonlyMap<string, CompiledConcept>;
  /** Every concept term, longest first, so the most specific spelling is the one shown. */
  conceptTerms: Array<{ concept: CompiledConcept; term: CompiledTerm }>;
  lexicon: ReadonlyMap<LexiconKind, CompiledLexiconEntry[]>;
  /** One-word entries per kind, keyed for O(1) lookup: exact form, and omanKey form for romanised Hindi. */
  singleWords: ReadonlyMap<LexiconKind, { exact: Map<string, CompiledLexiconEntry>; roman: Map<string, CompiledLexiconEntry> }>;
  /** Single Latin words of every concept term: the targets a typo may be corrected to. */
  correctionTargets: ReadonlyMap<string, string>;
  /** Counts, for the admin console and for "is the vocabulary loaded at all". */
  size: { concepts: number; terms: number; lexicon: number };
  loadedAt: string | null;
  /** True when this is the empty fallback because the database could not be read. */
  degraded: boolean;
};

export const DOMAIN_KINDS: ReadonlySet<ConceptKind> = new Set<ConceptKind>(["exam", "subject", "skill"]);

/** How much one matched concept of each kind adds to relevance. Weights, not words. */
export const CONCEPT_WEIGHT: Record<ConceptKind, number> = {
  exam: 35,
  subject: 35,
  skill: 35,
  topic: 20,
  stage: 15,
  generic: 0,
};

function compileTerm(raw: string, languageCode: string): CompiledTerm | null {
  const indexed = indexTerm(raw);
  if (!indexed) return null;
  const roman = languageCode === "hi-Latn" && indexed.latin;
  return {
    ...indexed,
    norm: roman ? romanPhrase(indexed.norm) : indexed.norm,
    stem: roman ? romanPhrase(indexed.stem) : indexed.stem,
    roman,
    raw,
  };
}

export function compileVocabulary(raw: RawVocabulary, opts: { degraded?: boolean } = {}): Vocabulary {
  const concepts: CompiledConcept[] = [];
  const byKey = new Map<string, CompiledConcept>();
  for (const c of raw.concepts) {
    if (!(CONCEPT_KINDS as readonly string[]).includes(c.kind)) continue;
    const compiled: CompiledConcept = { ...c, terms: [] };
    concepts.push(compiled);
    byKey.set(c.key, compiled);
  }

  const conceptTerms: Vocabulary["conceptTerms"] = [];
  const correctionTargets = new Map<string, string>();
  const ambiguousWords = new Set(
    raw.lexicon.filter((l) => l.kind === "ambiguous").map((l) => normaliseForMatch(l.term)),
  );
  for (const t of raw.terms) {
    const concept = byKey.get(t.conceptKey);
    if (!concept) continue;
    const term = compileTerm(t.term, t.languageCode);
    if (!term) continue;
    concept.terms.push(term);
    conceptTerms.push({ concept, term });
    // Typos are corrected towards real Latin vocabulary only, never towards
    // a word that is itself ambiguous ("string" must not become "spring").
    if (term.latin && !term.roman) {
      for (const word of term.norm.split(" ")) {
        if (word.length >= 4 && /^[a-z]+$/.test(word) && !ambiguousWords.has(word)) correctionTargets.set(word, word);
      }
    }
  }
  conceptTerms.sort((a, b) => b.term.norm.length - a.term.norm.length || a.concept.key.localeCompare(b.concept.key));

  const lexicon = new Map<LexiconKind, CompiledLexiconEntry[]>();
  let lexiconCount = 0;
  for (const l of raw.lexicon) {
    if (!(LEXICON_KINDS as readonly string[]).includes(l.kind)) continue;
    const kind = l.kind as LexiconKind;
    // A currency SIGN ("₹", "/-") normalises to nothing; it is compared as written.
    const term =
      compileTerm(l.term, l.languageCode) ??
      (kind === "currency" && l.term.trim()
        ? { norm: "", latin: false, stem: "", roman: false, raw: l.term.trim() }
        : null);
    if (!term) continue;
    const list = lexicon.get(kind) ?? [];
    list.push({ ...term, value: l.value ?? null, weight: Number.isFinite(l.weight) ? l.weight : 1 });
    lexicon.set(kind, list);
    lexiconCount += 1;
    if (kind === "schedule" && term.latin && !term.roman) {
      for (const word of term.norm.split(" ")) if (word.length >= 5 && /^[a-z]+$/.test(word)) correctionTargets.set(word, word);
    }
  }
  for (const list of lexicon.values()) list.sort((a, b) => b.norm.length - a.norm.length);

  const singleWords = new Map<LexiconKind, { exact: Map<string, CompiledLexiconEntry>; roman: Map<string, CompiledLexiconEntry> }>();
  for (const [kind, list] of lexicon) {
    const maps = { exact: new Map<string, CompiledLexiconEntry>(), roman: new Map<string, CompiledLexiconEntry>() };
    for (const entry of list) {
      if (entry.norm.includes(" ")) continue;
      const target = entry.roman ? maps.roman : maps.exact;
      if (!target.has(entry.norm)) target.set(entry.norm, entry);
    }
    singleWords.set(kind, maps);
  }

  return {
    concepts,
    conceptByKey: byKey,
    conceptTerms,
    lexicon,
    singleWords,
    correctionTargets,
    size: { concepts: concepts.length, terms: conceptTerms.length, lexicon: lexiconCount },
    loadedAt: raw.loadedAt ?? null,
    degraded: opts.degraded === true,
  };
}

export const EMPTY_RAW_VOCABULARY: RawVocabulary = { concepts: [], terms: [], lexicon: [] };

/* ── a text, prepared once for every lookup ─────────────────────────── */

export type PreparedText = {
  /** The text as given. */
  original: string;
  norm: string;
  spaced: string;
  tokens: string[];
  /** The same, with every Latin word through `romanKey`. */
  romanSpaced: string;
  romanTokens: string[];
};

export function prepareText(text: string): PreparedText {
  const norm = normaliseForMatch(text);
  const tokens = norm ? norm.split(" ") : [];
  const romanTokens = tokens.map((t) => (isLatinToken(t) && /^[a-z]+$/.test(t) ? romanKey(t) || t : t));
  return {
    original: text,
    norm,
    spaced: ` ${norm} `,
    tokens,
    romanSpaced: ` ${romanTokens.join(" ")} `,
    romanTokens,
  };
}

/** Does the prepared text contain this compiled term (exact, prefix or romanised, as the term requires)? */
export function textHas(text: PreparedText, term: CompiledTerm): boolean {
  return containsTerm(term.roman ? text.romanSpaced : text.spaced, term);
}

/** Every entry of one lexicon kind the text contains. */
export function lexiconHits(vocab: Vocabulary, kind: LexiconKind, text: PreparedText): CompiledLexiconEntry[] {
  return (vocab.lexicon.get(kind) ?? []).filter((entry) => textHas(text, entry));
}

/** Is this single token an entry of the kind? Exact for English and scripts, through `romanKey` for romanised Hindi. */
export function tokenIn(vocab: Vocabulary, kind: LexiconKind, token: string): CompiledLexiconEntry | null {
  const maps = vocab.singleWords.get(kind);
  if (!maps) return null;
  const exact = maps.exact.get(token);
  if (exact) return exact;
  if (isLatinToken(token) && /^[a-z]+$/.test(token)) return maps.roman.get(romanKey(token)) ?? null;
  return null;
}

export function lexiconEntries(vocab: Vocabulary, kind: LexiconKind): CompiledLexiconEntry[] {
  return vocab.lexicon.get(kind) ?? [];
}
