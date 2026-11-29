/**
 * ═══════════════════════════════════════════════════════════════════════
 *  235 — WHAT A PIECE OF TEXT SAYS: TOPIC, INTENT, LANGUAGE, SCHEDULE
 * ═══════════════════════════════════════════════════════════════════════
 *  The same reader for a pool's own words (its title, description and
 *  outline) and for a stranger's post, so "बीपीएससी" in a post and "BPSC" in
 *  a title land on the same concept and can be compared at all.
 *
 *  Deterministic and free. Every word it knows comes from the vocabulary
 *  tables (see `vocabularyModel.ts`); this file holds the RULES — how a typo
 *  is corrected, how an ambiguous word is settled, how "not for beginners"
 *  is read — and no word lists.
 *
 *  What it extracts (owner's #1–#18):
 *    concepts     exam / subject / skill / topic / stage, with the exact word
 *                 that carried each one
 *    intent       asking to learn, offering to teach, or unclear
 *    schedule     weekend, weekday, evening, morning, night
 *    level        beginner / intermediate / advanced, and any level EXCLUDED
 *                 ("advanced, not beginner")
 *    languages    the language someone asks to be TAUGHT in, kept apart from
 *                 the language the post is WRITTEN in (#14); and for a pool,
 *                 "Hindi only" (a rule) against "Hindi preferred" (a wish)
 *    price        integer paise, never a float (rule 1)
 *    opt-out      the writer's own "do not contact"
 *    corrections  typos fixed, and what they were fixed to
 *    ambiguity    a word that could mean two things and was NOT guessed
 */
import { detectLanguage, isEverydayWord, type LanguageGuess } from "./language";
import { asciiDigits, editDistance, normaliseForMatch } from "./text";
import { TEACHING_LANGUAGES, type Intent, type TeachingLanguage } from "./vocabulary";
import {
  DOMAIN_KINDS,
  lexiconEntries,
  lexiconHits,
  prepareText,
  textHas,
  tokenIn,
  type CompiledLexiconEntry,
  type ConceptKind,
  type LexiconKind,
  type PreparedText,
  type Vocabulary,
} from "./vocabularyModel";

/**
 * The concept row that means "a mentor or teacher". A stable KEY, like a
 * vertical key — the words for it are rows staff edit.
 */
export const MENTOR_CONCEPT = "mentor";

export type FoundConcept = {
  key: string;
  label: string;
  kind: ConceptKind;
  families: string[];
  /** The word in the text that carried it, as normalised; for an implication, the concept that implied it. */
  term: string;
  via: "text" | "typo" | "implied" | "track" | "context" | "ai";
  /** For a typo: what was actually typed. */
  typed?: string;
};

export type LanguageRule = { code: TeachingLanguage; strength: "only" | "preferred" };

export type Understanding = {
  language: LanguageGuess;
  concepts: FoundConcept[];
  intent: Intent;
  /** The cue words the intent rests on. */
  intentEvidence: string[];
  wantsMentor: boolean;
  urgency: boolean;
  schedule: string[];
  mode: string | null;
  levels: string[];
  excludedLevels: string[];
  /** The language somebody asks to be taught in — "Hindi me explanation chahiye" → hi. */
  requestedLanguage: TeachingLanguage | null;
  /** The same, with its strength — what a pool's "Hindi only" / "Hindi preferred" means. */
  languageRule: LanguageRule | null;
  /** Every language named at all ("Hindi/English"). */
  mentionedLanguages: TeachingLanguage[];
  /** Integer paise (rule 1). */
  pricePaise: number | null;
  optOut: boolean;
  corrections: Array<{ from: string; to: string }>;
  synonymsApplied: Array<{ from: string; to: string }>;
  /** Words that could mean two things and were NOT guessed. */
  ambiguous: string[];
  resolved: Array<{ word: string; as: string; because: string }>;
};

export type Synonym = { term: string; canonical: string };

export type AnalyseOptions = {
  /** `search_synonyms` (111): the same phrase rewrites the search box applies. */
  synonyms?: ReadonlyArray<Synonym>;
  /** Families of the pool being matched against — settles an ambiguous word ("spring" in a software pool). */
  contextFamilies?: Iterable<string>;
};

const isTeachingLanguage = (v: unknown): v is TeachingLanguage =>
  typeof v === "string" && (TEACHING_LANGUAGES as readonly string[]).includes(v);

/* ── typo correction ─────────────────────────────────────────────────── */

/**
 * A Latin word the vocabulary does not know, close to one word it does, is
 * read as that word: "pyhton intervw mentor wekend" → Python interview
 * mentor weekend (owner's #5). Conservative on purpose — a wrong correction
 * invents a match the organiser then trusts:
 *   · five letters or more, same first letter
 *   · one edit away, or two for a long target (seven letters or more)
 *   · ONE best candidate; a tie corrects nothing
 *   · never an everyday English or Hinglish word ("teaches" is not "teacher")
 */
function correctTypos(tokens: string[], vocab: Vocabulary): { tokens: string[]; corrections: Array<{ from: string; to: string }> } {
  const corrections: Array<{ from: string; to: string }> = [];
  const out = tokens.map((token) => {
    if (token.length < 5 || !/^[a-z]+$/.test(token)) return token;
    if (vocab.correctionTargets.has(token) || isEverydayWord(vocab, token)) return token;
    // A word that is itself in a word list (a cue, a marker) is not a typo.
    for (const kind of vocab.singleWords.keys()) if (tokenIn(vocab, kind, token)) return token;

    let best: string | null = null;
    let bestDistance = 3;
    let tie = false;
    for (const target of vocab.correctionTargets.keys()) {
      if (target[0] !== token[0] || Math.abs(target.length - token.length) > 2) continue;
      const d = editDistance(token, target, 2);
      const allowed = d === 1 || (d === 2 && target.length >= 7 && token.length >= 6);
      if (!allowed) continue;
      if (d < bestDistance) {
        best = target;
        bestDistance = d;
        tie = false;
      } else if (d === bestDistance && target !== best) {
        tie = true;
      }
    }
    if (!best || tie) return token;
    corrections.push({ from: token, to: best });
    return best;
  });
  return { tokens: out, corrections };
}

/* ── search_synonyms (111), reused ───────────────────────────────────── */

function applySynonyms(text: string, synonyms: ReadonlyArray<Synonym>): { text: string; applied: Array<{ from: string; to: string }> } {
  const applied: Array<{ from: string; to: string }> = [];
  let spaced = ` ${text} `;
  const ordered = [...synonyms]
    .map((s) => ({ term: normaliseForMatch(s.term), canonical: normaliseForMatch(s.canonical) }))
    .filter((s) => s.term && s.canonical && s.term !== s.canonical)
    .sort((a, b) => b.term.length - a.term.length);
  for (const s of ordered) {
    const needle = ` ${s.term} `;
    if (!spaced.includes(needle)) continue;
    spaced = spaced.split(needle).join(` ${s.canonical} `);
    applied.push({ from: s.term, to: s.canonical });
  }
  return { text: spaced.trim(), applied };
}

/* ── helpers over prepared text ──────────────────────────────────────── */

function entryMatchesToken(entry: CompiledLexiconEntry, token: string | undefined, prepared: PreparedText, index: number): boolean {
  if (token === undefined) return false;
  if (entry.norm.includes(" ")) return false;
  const roman = prepared.romanTokens[index];
  return entry.roman ? roman === entry.norm : token === entry.norm || (!entry.latin && token.startsWith(entry.stem));
}

function hasWordAt(vocab: Vocabulary, kind: LexiconKind, prepared: PreparedText, index: number, value?: string): boolean {
  const token = prepared.tokens[index];
  if (token === undefined) return false;
  return lexiconEntries(vocab, kind).some(
    (e) => (value === undefined || e.value === value) && entryMatchesToken(e, token, prepared, index),
  );
}

/* ── the reader ──────────────────────────────────────────────────────── */

export function analyseText(text: string, vocab: Vocabulary, opts: AnalyseOptions = {}): Understanding {
  const language = detectLanguage(text, vocab);
  const first = prepareText(text);
  const typo = correctTypos(first.tokens, vocab);
  const synonyms = applySynonyms(typo.tokens.join(" "), opts.synonyms ?? []);
  const prepared = prepareText(synonyms.text);
  const contextFamilies = new Set(opts.contextFamilies ?? []);

  /* concepts — the longest spelling first, one entry per concept */
  const concepts: FoundConcept[] = [];
  const found = new Set<string>();
  for (const { concept, term } of vocab.conceptTerms) {
    if (found.has(concept.key) || !textHas(prepared, term)) continue;
    const typoFix = typo.corrections.find((c) => term.norm.split(" ").includes(c.to));
    found.add(concept.key);
    concepts.push({
      key: concept.key,
      label: concept.label,
      kind: concept.kind,
      families: [...concept.families],
      term: term.raw,
      via: typoFix ? "typo" : "text",
      ...(typoFix ? { typed: typoFix.from } : {}),
    });
  }

  /* ambiguous words — settled by the text, by capitals, by the pool, or left alone */
  const ambiguous: string[] = [];
  const resolved: Understanding["resolved"] = [];
  for (const entry of lexiconEntries(vocab, "ambiguous")) {
    const conceptKey = entry.value;
    const concept = conceptKey ? vocab.conceptByKey.get(conceptKey) : undefined;
    if (!concept || found.has(concept.key) || !textHas(prepared, entry)) continue;
    const word = entry.raw;
    const against = lexiconHits(vocab, "ambiguous_against", prepared).find((e) => e.value === concept.key);
    if (against) {
      resolved.push({ word, as: `not ${concept.label}`, because: `"${against.raw}" is in the same text` });
      continue;
    }
    const needs = lexiconHits(vocab, "ambiguous_needs", prepared).find((e) => e.value === concept.key);
    const acronym = lexiconEntries(vocab, "ambiguous_acronym").some(
      (e) => e.value === concept.key && new RegExp(`(^|[^A-Za-z])${e.raw.toUpperCase()}([^A-Za-z]|$)`).test(text),
    );
    const byPool = concept.families.some((f) => contextFamilies.has(f));
    if (needs || acronym || byPool) {
      found.add(concept.key);
      concepts.push({
        key: concept.key,
        label: concept.label,
        kind: concept.kind,
        families: [...concept.families],
        term: word,
        via: "context",
      });
      resolved.push({
        word,
        as: concept.label,
        because: needs ? `"${needs.raw}" is in the same text` : acronym ? "written in capitals" : "the pool's track",
      });
    } else {
      ambiguous.push(word);
    }
  }

  addImplications(concepts, vocab);

  /* intent */
  const seeking = lexiconHits(vocab, "seeking", prepared);
  const offering = lexiconHits(vocab, "offering", prepared);
  const seekWeight = seeking.reduce((s, e) => s + e.weight, 0);
  const offerWeight = offering.reduce((s, e) => s + e.weight, 0);
  const intent: Intent = offerWeight > seekWeight ? "offering" : seekWeight > offerWeight ? "seeking" : "unclear";
  const intentEvidence = (intent === "offering" ? offering : intent === "seeking" ? seeking : []).map((e) => e.raw);

  /* schedule, mode, level */
  const schedule = [...new Set(lexiconHits(vocab, "schedule", prepared).map((e) => e.value).filter((v): v is string => Boolean(v)))];
  const mode = lexiconHits(vocab, "mode", prepared).map((e) => e.value).find(Boolean) ?? null;

  const levels = new Set<string>();
  const excludedLevels = new Set<string>();
  for (const entry of lexiconHits(vocab, "level", prepared)) if (entry.value) levels.add(entry.value);
  prepared.tokens.forEach((token, i) => {
    const level = lexiconEntries(vocab, "level").find((e) => entryMatchesToken(e, token, prepared, i) || entryMatchesToken(e, token.replace(/s$/, ""), prepared, i));
    if (!level?.value) return;
    const negated =
      hasWordAt(vocab, "negation", prepared, i - 1) ||
      hasWordAt(vocab, "negation", prepared, i - 2) ||
      hasWordAt(vocab, "negation", prepared, i + 1);
    if (negated) excludedLevels.add(level.value);
  });
  for (const x of excludedLevels) levels.delete(x);

  /* languages — written-in is `language`; asked-for is this */
  const rules: LanguageRule[] = [];
  const mentioned = new Set<TeachingLanguage>();
  prepared.tokens.forEach((token, i) => {
    const locative = lexiconEntries(vocab, "lang_locative").find((e) => entryMatchesToken(e, token, prepared, i));
    if (locative && isTeachingLanguage(locative.value)) {
      mentioned.add(locative.value);
      rules.push({ code: locative.value, strength: "preferred" });
      return;
    }
    const name = lexiconEntries(vocab, "language_name").find((e) => entryMatchesToken(e, token, prepared, i));
    if (!name || !isTeachingLanguage(name.value)) return;
    mentioned.add(name.value);
    if (hasWordAt(vocab, "lang_only", prepared, i - 1, "before") || hasWordAt(vocab, "lang_only", prepared, i + 1, "after")) {
      rules.push({ code: name.value, strength: "only" });
    } else if (
      hasWordAt(vocab, "lang_preferred", prepared, i - 1, "before") ||
      hasWordAt(vocab, "lang_preferred", prepared, i + 1, "after")
    ) {
      rules.push({ code: name.value, strength: "preferred" });
    }
  });
  const languageRule = rules.find((r) => r.strength === "only") ?? rules[0] ?? null;

  const conceptKeys = new Set(concepts.map((c) => c.key));
  return {
    language,
    concepts,
    intent,
    intentEvidence,
    wantsMentor: intent === "seeking" && conceptKeys.has(MENTOR_CONCEPT),
    urgency: lexiconHits(vocab, "urgency", prepared).length > 0,
    schedule,
    mode,
    levels: [...levels],
    excludedLevels: [...excludedLevels],
    requestedLanguage: languageRule?.code ?? null,
    languageRule,
    mentionedLanguages: [...mentioned],
    pricePaise: priceIn(text, vocab),
    optOut: lexiconHits(vocab, "opt_out", prepared).length > 0,
    corrections: typo.corrections,
    synonymsApplied: synonyms.applied,
    ambiguous,
    resolved,
  };
}

/** Saying "rotational motion" is saying "physics"; saying "Django" is saying "Python". */
function addImplications(concepts: FoundConcept[], vocab: Vocabulary): void {
  for (let i = 0; i < concepts.length; i++) {
    const parent = vocab.conceptByKey.get(concepts[i]!.key);
    for (const key of parent?.implies ?? []) {
      if (concepts.some((c) => c.key === key)) continue;
      const implied = vocab.conceptByKey.get(key);
      if (!implied) continue;
      concepts.push({
        key: implied.key,
        label: implied.label,
        kind: implied.kind,
        families: [...implied.families],
        term: concepts[i]!.term,
        via: "implied",
      });
    }
  }
}

/**
 * A price next to a currency word or sign: "₹500", "Rs 1,200", "500 रुपये".
 * Integer paise, parsed as digits — never through a float (rule 1).
 */
function priceIn(text: string, vocab: Vocabulary): number | null {
  const currency = lexiconEntries(vocab, "currency");
  if (currency.length === 0) return null;
  const source = asciiDigits(String(text ?? "")).toLowerCase();
  const number = /([0-9]{1,3}(?:,[0-9]{2,3})+|[0-9]+)(?:\.([0-9]{1,2}))?/g;
  for (const m of source.matchAll(number)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    const before = source.slice(Math.max(0, start - 10), start);
    const after = source.slice(end, end + 12);
    const beforeNorm = ` ${normaliseForMatch(before)}`;
    const afterNorm = `${normaliseForMatch(after)} `;
    const hit = currency.some((c) =>
      c.norm
        ? beforeNorm.endsWith(` ${c.norm}`) || afterNorm.startsWith(`${c.norm} `)
        : before.trimEnd().endsWith(c.raw) || after.trimStart().startsWith(c.raw),
    );
    if (!hit) continue;
    const rupees = Number(m[1]!.replace(/,/g, ""));
    if (!Number.isSafeInteger(rupees) || rupees <= 0 || rupees > 10_000_000) continue;
    const fraction = m[2] ? Number(m[2].padEnd(2, "0")) : 0;
    return rupees * 100 + fraction;
  }
  return null;
}

/* ── a pool ──────────────────────────────────────────────────────────── */

export type CampaignInput = {
  title: string;
  description?: string | null;
  mentorOutline?: string | null;
  verticalKey: string;
  verticalLabel?: string | null;
  status?: string | null;
  mentorId?: string | null;
};

export type CampaignUnderstanding = Understanding & {
  verticalKey: string;
  /** Who the pool wants: learners, or — "Need a Python mentor" — a teacher (#2). */
  targetPersona: "learner" | "mentor";
  /** Still looking for a partner, so a post OFFERING to teach is useful too. */
  needsPartner: boolean;
  /** Families of the pool's domain concepts: what makes another exam "related" rather than off-topic. */
  domainFamilies: string[];
};

export function understandCampaign(
  input: CampaignInput,
  vocab: Vocabulary,
  opts: { synonyms?: ReadonlyArray<Synonym> } = {},
): CampaignUnderstanding {
  const track = vocab.concepts.filter((c) => c.verticals.includes(input.verticalKey));
  const contextFamilies = new Set(track.flatMap((c) => c.families));
  const text = [input.title, input.description, input.mentorOutline, input.verticalLabel].filter(Boolean).join(" . ");
  const u = analyseText(text, vocab, { synonyms: opts.synonyms, contextFamilies });

  for (const c of track) {
    if (u.concepts.some((f) => f.key === c.key)) continue;
    u.concepts.push({
      key: c.key,
      label: c.label,
      kind: c.kind,
      families: [...c.families],
      term: input.verticalLabel || c.label,
      via: "track",
    });
  }
  addImplications(u.concepts, vocab);

  const targetPersona = u.intent === "seeking" && u.concepts.some((c) => c.key === MENTOR_CONCEPT) ? "mentor" : "learner";
  const open = ["gathering_learners", "open_to_mentors"].includes(String(input.status ?? ""));
  return {
    ...u,
    verticalKey: input.verticalKey,
    targetPersona,
    needsPartner: (open && !input.mentorId) || targetPersona === "mentor",
    domainFamilies: [...new Set(u.concepts.filter((c) => DOMAIN_KINDS.has(c.kind)).flatMap((c) => c.families))],
  };
}

/** The contextFamilies a POST is read with, when it is being matched to this pool. */
export function postOptionsFor(campaign: CampaignUnderstanding, synonyms?: ReadonlyArray<Synonym>): AnalyseOptions {
  return { synonyms, contextFamilies: campaign.domainFamilies };
}


