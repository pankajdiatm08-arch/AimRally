/**
 * ═══════════════════════════════════════════════════════════════════════
 *  235 — WHICH LANGUAGE A POST IS WRITTEN IN. FREE AND DETERMINISTIC.
 * ═══════════════════════════════════════════════════════════════════════
 *  No paid API and no model: the product is free to operate until revenue
 *  exists. Three rules, in order.
 *
 *   1. SCRIPT (code — Unicode ranges are an algorithm, not vocabulary).
 *      Any Indic or Arabic script with at least one word decides the
 *      language, because in an Indian post the English words are loans
 *      ("আমি Python interview preparation-এর জন্য mentor খুঁজছি" is Bengali
 *      with English nouns):
 *        Devanagari → Hindi, or Marathi when Marathi markers outnumber Hindi
 *        Bengali → bn · Tamil → ta · Telugu → te · Gujarati → gu
 *        Gurmukhi → pa · Kannada → kn · Malayalam → ml · Odia → or
 *        Arabic script → Urdu
 *   2. HINGLISH (data). Latin letters only: the `hinglish` vocabulary rows,
 *      compared through `romanKey` so "chahie" counts as "chahiye", mark
 *      Hindi written in Latin letters, `hi-Latn`.
 *   3. ENGLISH (data), when the `english` rows find ordinary English words.
 *      Otherwise the language is `und` and the confidence LOW — a very short
 *      post is called uncertain, never silently treated as certain (#18).
 *
 *  The Marathi/Hindi markers, the Hinglish words and the English words are
 *  all rows staff can edit. With the vocabulary unavailable the detector
 *  still names every script; it just cannot tell Hinglish from English.
 */
import type { DetectedLanguage, ScriptCode } from "./vocabulary";
import { tokensOf } from "./text";
import { tokenIn, type Vocabulary } from "./vocabularyModel";

export type LanguageGuess = {
  language: DetectedLanguage;
  script: ScriptCode;
  confidence: "high" | "low";
  /** An Indian-script post that also carries Latin words — the normal code-mixed case. */
  mixedWithEnglish: boolean;
  /** What the guess rested on, in words a person can check. */
  evidence: string[];
};

const SCRIPT_TESTS: ReadonlyArray<[ScriptCode, RegExp]> = [
  ["Deva", /\p{Script=Devanagari}/u],
  ["Beng", /\p{Script=Bengali}/u],
  ["Taml", /\p{Script=Tamil}/u],
  ["Telu", /\p{Script=Telugu}/u],
  ["Gujr", /\p{Script=Gujarati}/u],
  ["Guru", /\p{Script=Gurmukhi}/u],
  ["Knda", /\p{Script=Kannada}/u],
  ["Mlym", /\p{Script=Malayalam}/u],
  ["Orya", /\p{Script=Oriya}/u],
  ["Arab", /\p{Script=Arabic}/u],
  ["Latn", /\p{Script=Latin}/u],
];

const SCRIPT_LANGUAGE: Partial<Record<ScriptCode, DetectedLanguage>> = {
  Deva: "hi",
  Beng: "bn",
  Taml: "ta",
  Telu: "te",
  Gujr: "gu",
  Guru: "pa",
  Knda: "kn",
  Mlym: "ml",
  Orya: "or",
  Arab: "ur",
};

const SCRIPT_NAMES: Record<ScriptCode, string> = {
  Deva: "Devanagari",
  Beng: "Bengali",
  Taml: "Tamil",
  Telu: "Telugu",
  Gujr: "Gujarati",
  Guru: "Gurmukhi",
  Knda: "Kannada",
  Mlym: "Malayalam",
  Orya: "Odia",
  Arab: "Arabic-script",
  Latn: "Latin",
  none: "no",
};

/** The script of a token: the script of its first letter. Digits and symbols have none. */
export function scriptOfToken(token: string): ScriptCode | null {
  const letter = token.match(/\p{L}/u)?.[0];
  if (!letter) return null;
  for (const [code, re] of SCRIPT_TESTS) if (re.test(letter)) return code;
  return null;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function detectLanguage(text: string, vocab: Vocabulary): LanguageGuess {
  const tokens = tokensOf(text);
  const byScript = new Map<ScriptCode, string[]>();
  for (const token of tokens) {
    const script = scriptOfToken(token);
    if (!script) continue;
    const list = byScript.get(script) ?? [];
    list.push(token);
    byScript.set(script, list);
  }

  const latin = byScript.get("Latn") ?? [];
  const native = [...byScript.entries()]
    .filter(([script]) => script !== "Latn")
    .sort((a, b) => b[1].length - a[1].length || b[1].join("").length - a[1].join("").length);

  if (native.length > 0) {
    const [script, words] = native[0]!;
    const second = native[1];
    let language = SCRIPT_LANGUAGE[script] ?? "und";
    const evidence = [plural(words.length, `${SCRIPT_NAMES[script]} word`, `${SCRIPT_NAMES[script]} words`)];

    if (script === "Deva") {
      const marathi = words.filter((w) => tokenIn(vocab, "marathi_marker", w));
      const hindi = words.filter((w) => tokenIn(vocab, "hindi_marker", w));
      if (marathi.length > hindi.length) {
        language = "mr";
        evidence.push(`Marathi words: ${[...new Set(marathi)].slice(0, 4).join(", ")}`);
      } else if (hindi.length > 0) {
        evidence.push(`Hindi words: ${[...new Set(hindi)].slice(0, 4).join(", ")}`);
      }
    }
    if (latin.length > 0) evidence.push(`${plural(latin.length, "English word", "English words")} mixed in`);
    if (second) evidence.push(`also ${plural(second[1].length, `${SCRIPT_NAMES[second[0]]} word`, `${SCRIPT_NAMES[second[0]]} words`)}`);

    const clearLead = !second || words.length >= 2 * second[1].length;
    const confidence = words.length >= 2 && clearLead ? "high" : "low";
    return { language, script, confidence, mixedWithEnglish: latin.length > 0, evidence };
  }

  if (latin.length === 0) {
    return { language: "und", script: "none", confidence: "low", mixedWithEnglish: false, evidence: ["no letters"] };
  }

  let strong = 0;
  let hinglishScore = 0;
  let english = 0;
  const hinglishWords: string[] = [];
  for (const word of latin) {
    // A word in BOTH lists ("main") counts for neither — it decides nothing.
    const h = tokenIn(vocab, "hinglish", word);
    const e = tokenIn(vocab, "english", word);
    if (h && e) continue;
    if (h) {
      hinglishScore += h.weight;
      if (h.weight >= 1) {
        strong += 1;
        hinglishWords.push(word);
      }
    } else if (e) {
      english += e.weight;
    }
  }

  const hinglish =
    strong >= 2 || (strong >= 1 && hinglishScore >= english) || (strong >= 1 && strong / latin.length >= 0.2);
  if (hinglish) {
    return {
      language: "hi-Latn",
      script: "Latn",
      confidence: strong >= 2 && latin.length >= 4 ? "high" : "low",
      mixedWithEnglish: english > 0,
      evidence: [`Hindi in Latin letters: ${[...new Set(hinglishWords)].slice(0, 5).join(", ")}`],
    };
  }

  if (english >= 1 && latin.length >= 2) {
    return {
      language: "en",
      script: "Latn",
      confidence: english >= 2 ? "high" : "low",
      mixedWithEnglish: false,
      evidence: [english >= 2 ? "ordinary English words" : "only one ordinary English word"],
    };
  }

  return {
    language: "und",
    script: "Latn",
    confidence: "low",
    mixedWithEnglish: false,
    evidence: [`too little text to tell (${plural(latin.length, "word", "words")})`],
  };
}

/** An everyday word the typo corrector must leave alone: "teaches" is not a misspelt "teacher". */
export function isEverydayWord(vocab: Vocabulary, token: string): boolean {
  return Boolean(tokenIn(vocab, "english", token) || tokenIn(vocab, "hinglish", token));
}
