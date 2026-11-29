/**
 * ═══════════════════════════════════════════════════════════════════════
 *  MEDIUM OF INSTRUCTION — the language a class, test or consultation is
 *  actually taught in.
 * ═══════════════════════════════════════════════════════════════════════
 *  ⚠️  "MEDIUM", NOT "MODE". This app already uses `mode` for how a class is
 *      delivered — video, audio or text — and "learning mode" in Learning
 *      Circles for online versus in-person. A session line literally reads
 *      "60 minutes · video · English", so calling the language a "mode"
 *      would put two different meanings of the same word side by side.
 *      "Medium of instruction" is also the term Indian boards and colleges
 *      already use, so it needs no explaining to the people this is for.
 *
 *  ⚠️  NOT EVERY "LANGUAGE" IN THIS APP IS THIS ONE. The languages a person
 *      SPEAKS (Learning Circles), the language of a code note (a
 *      programming language) and a learner's own interface preference are
 *      different things and keep their own wording. Only the language
 *      teaching happens in is a medium of instruction.
 *
 *  One list, one label. The three copies that existed before drifted — the
 *      home page said "हिन्दी (Hindi)", search said "हिन्दी", and the
 *      assessment builder hardcoded "Hindi" in English only.
 * ═══════════════════════════════════════════════════════════════════════
 */

/** The field label, wherever this concept is asked for or displayed. */
export const INSTRUCTION_LABEL = "Medium of instruction";

/**
 * Endonym first, English in brackets: a Hindi speaker scanning a list finds
 * "हिन्दी" faster than "Hindi", and an English-only reader is not stranded.
 */
export const INSTRUCTION_LANGUAGES = [
  { code: "en", label: "English" },
  { code: "hi", label: "हिन्दी (Hindi)" },
  { code: "bn", label: "বাংলা (Bengali)" },
] as const;

export type InstructionLanguageCode = (typeof INSTRUCTION_LANGUAGES)[number]["code"];

/**
 * A readable name for a stored code.
 *
 * ⚠️  NEVER SHOW THE RAW CODE. "EN" is a database value; the session page was
 *     rendering it straight into a line a learner reads. An unknown code
 *     falls back to itself uppercased rather than throwing — a class taught
 *     in a language added later must still render.
 */
export function languageLabel(code: string): string {
  return INSTRUCTION_LANGUAGES.find((l) => l.code === code)?.label ?? code.toUpperCase();
}
