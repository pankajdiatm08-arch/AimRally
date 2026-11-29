/**
 * 235 — text normalisation shared by the language detector, the matcher and
 * the privacy filter. Deterministic and free: no model, no network.
 *
 * ⚠️  THE SAME FUNCTION NORMALISES THE POST AND EVERY LEXICON TERM. A term
 *     is only ever compared with text that went through `normaliseForMatch`,
 *     so a spelling difference the normaliser removes (a Devanagari nukta,
 *     chandrabindu against anusvara, an Arabic yeh against an Urdu yeh, a
 *     zero-width joiner from a phone keyboard) can never decide a match.
 */

/** First code point of each script's digit block. Each block is ten consecutive code points. */
const NATIVE_DIGIT_ZEROS = [
  0x0660, // Arabic-Indic
  0x06f0, // Extended Arabic-Indic (Urdu)
  0x0966, // Devanagari
  0x09e6, // Bengali
  0x0a66, // Gurmukhi
  0x0ae6, // Gujarati
  0x0b66, // Odia
  0x0be6, // Tamil
  0x0c66, // Telugu
  0x0ce6, // Kannada
  0x0d66, // Malayalam
] as const;

/**
 * Native digits as ASCII, ONE CODE UNIT FOR ONE CODE UNIT. Every native digit
 * above is a single UTF-16 unit, so an index into the result is an index into
 * the input — the privacy filter finds a phone number written as
 * "९८७६५४३२१०" in the converted copy and removes it from the original.
 */
export function asciiDigits(text: string): string {
  let out = "";
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    let mapped: string | null = null;
    for (const zero of NATIVE_DIGIT_ZEROS) {
      if (code >= zero && code <= zero + 9) {
        mapped = String(code - zero);
        break;
      }
    }
    out += mapped ?? ch;
  }
  return out;
}

/**
 * Lower-case, NFC, native digits as ASCII, spelling variants folded, and every
 * run of characters that is not a letter, a combining mark, a digit, `+` or
 * `#` turned into ONE space. `+` and `#` survive for C++ and C#.
 *
 * Combining marks (`\p{M}`) must survive: in every Indic script the vowel
 * signs and the virama are marks, and stripping them turns "पाइथन" into
 * consonants that match nothing.
 */
export function normaliseForMatch(text: string): string {
  return asciiDigits(String(text ?? "").normalize("NFC"))
    .replace(/[​-‍⁠﻿]/g, "") // zero-width space / ZWNJ / ZWJ / word joiner / BOM
    .replace(/़/g, "") // Devanagari nukta: ज़रूरत = जरूरत
    .replace(/়/g, "") // Bengali nukta
    .replace(/ँ/g, "ं") // Devanagari chandrabindu → anusvara: हूँ = हूं
    .replace(/ঁ/g, "ং") // Bengali chandrabindu → anusvara
    .replace(/ي|ى/g, "ی") // Arabic yeh / alef maksura → Urdu yeh
    .replace(/ك/g, "ک") // Arabic kaf → Urdu keheh
    .replace(/ه/g, "ہ") // Arabic heh → Urdu heh goal
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}+#]+/gu, " ")
    .trim();
}

export function tokensOf(text: string): string[] {
  const n = normaliseForMatch(text);
  return n ? n.split(" ") : [];
}

/** True when the token's first letter is Latin. Digits-only tokens are not Latin. */
export function isLatinToken(token: string): boolean {
  const first = token.match(/\p{L}/u)?.[0];
  return Boolean(first && /\p{Script=Latin}/u.test(first));
}

/**
 * The virama (halant / pulli / chandrakkala) that ends many Indic words. A
 * lexicon term is matched as a PREFIX of a word in these scripts, because
 * Bengali, Tamil, Telugu, Kannada and Malayalam attach case endings to the
 * word: "পাইথনের" is "পাইথন" + -er, "பைதானுக்கு" is "பைதான்" with the final
 * pulli replaced by -ukku. Dropping a trailing virama from the TERM is what
 * lets the second one match.
 */
const TRAILING_VIRAMA = /[्্੍્୍்్್്]$/u;

export type IndexedTerm = {
  /** The term after normalisation, e.g. "spring boot" or "पाइथन". */
  norm: string;
  /** Latin terms match whole words; every other script matches a word prefix. */
  latin: boolean;
  /** For a prefix match: the normalised term without a trailing virama. */
  stem: string;
};

export function indexTerm(term: string): IndexedTerm | null {
  const norm = normaliseForMatch(term);
  if (!norm) return null;
  const latin = norm.split(" ").every((w) => isLatinToken(w) || /^[0-9+#]+$/.test(w));
  return { norm, latin, stem: latin ? norm : norm.replace(TRAILING_VIRAMA, "") };
}

/**
 * Does the normalised text contain the term?
 *
 * `spaced` is `" " + normalisedText + " "`, built once per text by the caller.
 * Latin: whole words, plus a plain plural ("mentors", "interviews").
 * Other scripts: the term must START a word, and may be followed by a suffix.
 */
export function containsTerm(spaced: string, term: IndexedTerm): boolean {
  if (term.latin) {
    return spaced.includes(` ${term.norm} `) || spaced.includes(` ${term.norm}s `) || spaced.includes(` ${term.norm}es `);
  }
  if (term.stem.length < 2) return spaced.includes(` ${term.norm} `);
  return spaced.includes(` ${term.stem}`);
}

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  ROMANISED HINDI: ONE KEY FOR EVERY WAY A WORD GETS SPELT
 * ═══════════════════════════════════════════════════════════════════════
 *  Hindi typed in Latin letters has no standard spelling: "chahiye",
 *  "chahie", "chaiye" and "chahiya" are one word. Listing every spelling
 *  would be endless, so the vocabulary stores ONE spelling per word and both
 *  sides are compared through this key. Rules, in this order:
 *
 *    1. lower-case, letters only
 *    2. ph → f, w → v, z → j, q → k           (one sound, two spellings)
 *    3. ee → i, oo → u                         (long vowels written double)
 *    4. collapse repeated letters              (aa → a, cch → ch)
 *    5. drop the aspiration h after b d g j k t r   (padhai ~ padai, theek ~ teek)
 *    6. drop an h between two vowels           (chahiye ~ chaiye, nahi ~ nai)
 *    7. a word-final i-y-e / i-e / i-y-a becomes i-y-e  (chahie, chahiya → chahiye)
 *    8. aiy → ay                               (taiyari ~ tayari)
 *    9. drop a y between two vowels            (bataiye ~ bataie ~ bataye)
 *   10. a word-final vowel + y drops the y     (mujhey ~ mujhe)
 *   11. collapse repeats again
 *
 *  "ch" and "sh" keep their h: they are different sounds, not an aspirate,
 *  and folding them would make "chai" (tea) the same word as "kai".
 *  `chai` and `chahiye` stay distinct — rule 7 needs a final e or a.
 *
 *  Applied ONLY to vocabulary rows marked as romanised Hindi (`hi-Latn`).
 *  English rows and acronyms are compared exactly: folding "neet" into
 *  "nit" would make every NIT college a NEET post.
 */
export function romanKey(word: string): string {
  let w = String(word ?? "").toLowerCase().replace(/[^a-z]/g, "");
  if (!w) return "";
  w = w.replace(/ph/g, "f").replace(/w/g, "v").replace(/z/g, "j").replace(/q/g, "k");
  w = w.replace(/ee/g, "i").replace(/oo/g, "u");
  w = w.replace(/(.)\1+/g, "$1");
  w = w.replace(/([bdgjktr])h/g, "$1");
  w = w.replace(/([aeiou])h(?=[aeiou])/g, "$1");
  w = w.replace(/i(?:y)?[ea]$/, "iye");
  w = w.replace(/aiy/g, "ay");
  w = w.replace(/([aeiou])y(?=[aeiou])/g, "$1");
  w = w.replace(/([aeiou])y$/, "$1");
  w = w.replace(/(.)\1+/g, "$1");
  return w;
}

/** A whole phrase through `romanKey`, word by word; non-Latin words pass through unchanged. */
export function romanPhrase(normalised: string): string {
  return normalised
    .split(" ")
    .filter(Boolean)
    .map((w) => (isLatinToken(w) && /^[a-z]+$/.test(w) ? romanKey(w) || w : w))
    .join(" ");
}

/** Damerau–Levenshtein (optimal string alignment), bounded: returns `limit + 1` as soon as it is exceeded. */
export function editDistance(a: string, b: string, limit = 2): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  const rows = a.length + 1;
  const cols = b.length + 1;
  const d: number[][] = Array.from({ length: rows }, () => new Array<number>(cols).fill(0));
  for (let i = 0; i < rows; i++) d[i]![0] = i;
  for (let j = 0; j < cols; j++) d[0]![j] = j;
  for (let i = 1; i < rows; i++) {
    let rowMin = Number.POSITIVE_INFINITY;
    for (let j = 1; j < cols; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        v = Math.min(v, d[i - 2]![j - 2]! + 1);
      }
      d[i]![j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > limit) return limit + 1;
  }
  return d[rows - 1]![cols - 1]!;
}
