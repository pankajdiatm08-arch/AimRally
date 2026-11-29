/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE PRIVACY SCRUB — STRIP WHAT IS PERSONAL, REFUSE WHAT STILL LOOKS IT
 * ═══════════════════════════════════════════════════════════════════════
 *  Free tiers may keep prompts, so every call is treated as published
 *  (contract.ts). Before any provider sees a word:
 *
 *    1. STRIP the shapes we can recognise with confidence — every link,
 *       email address, phone-length number and @handle — and put a
 *       placeholder in its place, so "call me on 98765 43210" still reads as
 *       someone asking to be called.
 *    2. REFUSE (the caller gets null) when what is left STILL looks
 *       personal: a shorter or longer run of digits (a roll number, a card),
 *       an address written with a space around the @, a UPI id, an email
 *       spelled out in words, a PAN or an IFSC. Our patterns did not
 *       understand that text, and "not understood" is not "safe".
 *
 *  ⚠️  EVERY LINK GOES, NOT ONLY ONES WITH A QUERY STRING. A path can name a
 *      person (`/in/<name>`, `/u/<name>`, `wa.me/<number>`), and no task needs
 *      an address to understand the words around it.
 *
 *  ⚠️  DIGITS IN EVERY SCRIPT. `\d` is ASCII-only in JavaScript even with the
 *      `u` flag, and a Hindi post writes a phone number as ९८७६५४३२१०. Every
 *      digit test here is `\p{Nd}`. Full-width digits are folded by NFKC
 *      first.
 *
 *  ⚠️  ZWJ AND ZWNJ ARE KEPT. They change how Devanagari, Bengali and
 *      Malayalam render, so deleting them would alter the words; inside a
 *      number they count as a separator instead. The other invisible
 *      characters carry no meaning and are only good for hiding a number
 *      between two digits, so they are removed.
 *
 *  ⚠️  A BARE `host/path` IS A LINK ONLY FOR A REAL TOP-LEVEL DOMAIN.
 *      "B.Tech/BCA" and "M.Sc/M.Tech" are qualifications, not addresses, and
 *      a generic `\w+\.\w+/` pattern turned them into "[link]".
 */

export const MAX_SCRUBBED_CHARS = 4000;

export type ScrubRemoved = { links: number; emails: number; phones: number; handles: number };

export type ScrubResult =
  | { ok: true; text: string; removed: ScrubRemoved; truncated: boolean }
  | { ok: false; reason: "looks_personal" | "empty"; detail: string };

const INVISIBLE = /[​⁠﻿­]/g;

const BARE_TLDS =
  "com|in|org|net|me|io|co|ly|gg|app|dev|edu|gov|info|xyz|ai|so|to|tv|link|page|site|online|live|us|uk|ac|ws|cc|biz|club|store|shop|blog|be|gl|it";

/** `https://…`, `www.…`, and a bare `host.tld/path` such as `wa.me/91…` or `t.me/…`. */
const LINK = new RegExp(
  String.raw`\b(?:https?:\/\/|www\.)[^\s<>"'` + "`" + String.raw`]+` +
    String.raw`|\b[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.(?:` + BARE_TLDS + String.raw`)\/[^\s<>"'` + "`" + String.raw`]*`,
  "giu",
);

/**
 * "B.Com/BBA", "M.Com/MBA", "B.Sc.IT/BCA": a degree abbreviation that
 * happens to end in a real TLD. A SHAPE, not a word list: every label starts
 * with a capital and the first is one or two letters, and every path segment
 * is itself an abbreviation (BBA, MBA, M.Tech). `x.com/name` and
 * `X.com/name` stay links — the TLD is lower case — and so does
 * `X.Com/Priya`, whose path is a word, not an abbreviation.
 */
const QUALIFICATION_HOST = /^[A-Z][A-Za-z]?(?:\.[A-Z][A-Za-z]{0,6})+$/u;
const QUALIFICATION_SEGMENT = /^(?:[A-Z]{2,6}|[A-Z][A-Za-z]?(?:\.[A-Z][A-Za-z]{0,6})+)$/u;

function looksLikeQualification(match: string): boolean {
  if (/^(?:https?:\/\/|www\.)/iu.test(match)) return false;
  const slash = match.indexOf("/");
  if (slash < 0 || !QUALIFICATION_HOST.test(match.slice(0, slash))) return false;
  const path = match.slice(slash + 1).replace(/[.,;:!?)\]]+$/u, "");
  return path.split("/").filter(Boolean).every((segment) => QUALIFICATION_SEGMENT.test(segment));
}

const EMAIL_SOURCE = String.raw`[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}`;
const EMAIL = new RegExp(EMAIL_SOURCE, "gu");

/**
 * An address written with a space around the @ — `priya @gmail.com`,
 * `priya@ gmail.com`. Checked BEFORE handles are stripped: the handle pass
 * would otherwise take `@gmail.com` for a handle and send the local part.
 */
const SPACED_ADDRESS = new RegExp(
  String.raw`[\p{L}\p{N}._-](?:\s+@\s*|\s*@\s+)[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.(?:` + BARE_TLDS + String.raw`)(?![\p{L}\p{N}])`,
  "iu",
);

/** `@name` not glued to a word on its left (an email is already gone), and Reddit's `u/name`. */
const HANDLE = /(^|[^\p{L}\p{N}_@])@[\p{L}\p{N}_.]{2,30}|\bu\/[A-Za-z0-9_-]{3,24}/gu;

/** A run of digits joined by short separators. ZWJ/ZWNJ separate too — see the header. */
const DIGIT_RUN = /\+?\s?\p{Nd}+(?:[\s.()\-‌‍]{1,2}\p{Nd}+)*/gu;

/** A date or year range — 12-10-2025, 2025.10.12, 2025-26. Not personal, never refused. */
const DATE_LIKE =
  /^(?:\p{Nd}{1,2}[.\-]\p{Nd}{1,2}[.\-]\p{Nd}{2,4}|\p{Nd}{4}[.\-]\p{Nd}{1,2}[.\-]\p{Nd}{1,2}|\p{Nd}{4}\s?-\s?\p{Nd}{2,4})$/u;

const digitCount = (s: string): number => (s.match(/\p{Nd}/gu) ?? []).length;

/** Things the strip pass does not remove and must not be sent. Checked AFTER stripping. */
const RESIDUAL: ReadonlyArray<{ re: RegExp; detail: string }> = [
  // A word glued to an @ that the strip pass did not recognise as an email:
  // a UPI id (`name@okaxis`), `name@ gmail.com`, `name @gmail.com`.
  {
    re: /[\p{L}\p{N}._-]@[\p{L}\p{N}]|[\p{L}\p{N}._-]@\s+[\p{L}\p{N}-]+\.\p{L}{2,}|[\p{L}\p{N}._-]\s+@\s*[\p{L}\p{N}-]+\.\p{L}{2,}/u,
    detail: "an address or payment id written around an @",
  },
  // "name at gmail dot com", "name [at] gmail [dot] com"
  {
    re: /[\p{L}\p{N}._-]+\s*[([{]?\s*\bat\b\s*[)\]}]?\s*[\p{L}\p{N}-]+\s*[([{]?\s*\bdot\b\s*[)\]}]?\s*(?:com|in|org|net|co|io)\b/iu,
    detail: "an email address spelled out in words",
  },
  { re: /\b[A-Z]{5}\p{Nd}{4}[A-Z]\b/u, detail: "a PAN" },
  { re: /\b[A-Z]{4}0[A-Z0-9]{6}\b/u, detail: "an IFSC" },
];

/** Replace phone-length runs; report the first other long run that is not a date. */
function stripDigits(text: string, removed: ScrubRemoved): { text: string; residual: string | null } {
  let residual: string | null = null;
  const out = text.replace(DIGIT_RUN, (run) => {
    const trimmed = run.trim();
    const n = digitCount(trimmed);
    if (n >= 10 && n <= 15) {
      removed.phones++;
      // Keep the whitespace the run swallowed on its left, so words do not weld.
      return `${/^\s/.test(run) ? " " : ""}[phone]`;
    }
    if (n >= 8 && !DATE_LIKE.test(trimmed)) residual ??= `a run of ${n} digits`;
    return run;
  });
  return { text: out, residual };
}

const clean = (input: string): string => String(input ?? "").normalize("NFKC").replace(INVISIBLE, "");

/**
 * Strip, then refuse. Pure: the same input always gives the same answer,
 * which is what lets the cache key be computed from the scrubbed text.
 */
export function scrubForProvider(input: string, maxChars = MAX_SCRUBBED_CHARS): ScrubResult {
  const removed: ScrubRemoved = { links: 0, emails: 0, phones: 0, handles: 0 };
  let text = clean(input);

  text = text.replace(LINK, (match: string) => {
    if (looksLikeQualification(match)) return match;
    removed.links++;
    return "[link]";
  });
  text = text.replace(EMAIL, () => { removed.emails++; return "[email]"; });
  if (SPACED_ADDRESS.test(text)) {
    return { ok: false, reason: "looks_personal", detail: "an address or payment id written around an @" };
  }
  text = text.replace(HANDLE, (_match: string, before: string | undefined) => {
    removed.handles++;
    return `${before ?? ""}[handle]`;
  });

  const digits = stripDigits(text, removed);
  if (digits.residual) return { ok: false, reason: "looks_personal", detail: digits.residual };
  text = digits.text;

  for (const { re, detail } of RESIDUAL) {
    if (re.test(text)) return { ok: false, reason: "looks_personal", detail };
  }

  text = text.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  const meaningful = text.replace(/\[(?:link|email|phone|handle)\]/g, "").replace(/[\s\p{P}\p{S}]/gu, "");
  if (meaningful.length === 0) {
    return { ok: false, reason: "empty", detail: "nothing is left to understand once links, contacts and handles are removed" };
  }

  let truncated = false;
  if (text.length > maxChars) {
    const cut = text.slice(0, maxChars);
    const space = cut.lastIndexOf(" ");
    text = (space > maxChars * 0.8 ? cut.slice(0, space) : cut).trimEnd();
    truncated = true;
  }
  return { ok: true, text, removed, truncated };
}

/**
 * For text we wrote ourselves (a system prompt): nothing is stripped, but
 * anything personal-looking still refuses the call. A prompt is
 * instructions; if it carries a phone number, something upstream is wrong.
 */
export function looksPersonal(text: string): string | null {
  const t = clean(text);
  if (new RegExp(EMAIL_SOURCE, "u").test(t)) return "an email address";
  const removed: ScrubRemoved = { links: 0, emails: 0, phones: 0, handles: 0 };
  const digits = stripDigits(t, removed);
  if (removed.phones > 0) return "a phone-length number";
  if (digits.residual) return digits.residual;
  for (const { re, detail } of RESIDUAL) if (re.test(t)) return detail;
  return null;
}

/** The cache key's view of a text: case, width and spacing do not change the question. */
export function normalizeForKey(text: string): string {
  return String(text ?? "").normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}
