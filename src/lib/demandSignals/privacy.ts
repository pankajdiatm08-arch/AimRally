/**
 * ═══════════════════════════════════════════════════════════════════════
 *  235 — NOTHING THAT IDENTIFIES THE POSTER IS EVER STORED (DPDP ACT)
 * ═══════════════════════════════════════════════════════════════════════
 *  A demand signal keeps the WORDS of a public post — at most 500
 *  characters — and the link to it. Never the poster's name, handle, phone
 *  number or email address: there is no column for any of them, and this
 *  file makes sure none arrives inside the excerpt either.
 *
 *  STRIP FIRST, THEN REFUSE WHAT COULD NOT BE STRIPPED.
 *
 *    1. Remove what can be removed precisely: links, email addresses, UPI
 *       ids, @handles, "insta: ravi_123"-style hand-overs, phone numbers in
 *       the shapes people write them (ASCII or Devanagari/Bengali/… digits),
 *       and the name after a self-introduction ("my name is …", "मेरा नाम …"
 *       — those phrases are vocabulary rows, `name_intro`).
 *    2. Run what is left through the product's EXISTING off-platform scan
 *       (`scanFaqForOffPlatformContact`, the FAQ surface: phones, UPI, email
 *       — including spelled-out "ravi at gmail dot com" and digits written as
 *       words). Anything it still finds is REFUSED with a sentence saying
 *       what to take out, rather than stored.
 *
 *  Migration 235 repeats the canonical phone/email/link shapes in a CHECK
 *  constraint, so a caller that skipped this file still cannot store one.
 *
 *  What it cannot do, said plainly: a bare name written without an
 *  introduction ("Rahul here, need BPSC help") is not detectable without a
 *  name list, and a name list would be its own privacy problem. The add
 *  form asks for the post's words only, and the excerpt is capped at 500
 *  characters.
 */
import { scanFaqForOffPlatformContact, type ContentFinding } from "@/lib/sessions/contentScan";
import { isEverydayWord } from "./language";
import { asciiDigits } from "./text";
import { DEMAND_LIMITS } from "./vocabulary";
import { lexiconEntries, tokenIn, type Vocabulary } from "./vocabularyModel";

export type RemovedKind = "link" | "email" | "phone" | "handle" | "upi" | "name";

export const REMOVED_LABELS: Record<RemovedKind, string> = {
  link: "a link",
  email: "an email address",
  phone: "a phone number",
  handle: "a social media handle",
  upi: "a payment id",
  name: "a name",
};

export type SanitisedExcerpt =
  | { ok: true; excerpt: string; removed: RemovedKind[]; truncated: boolean }
  | { ok: false; code: "CONTACT_DETAILS_NOT_ALLOWED" | "VALIDATION_FAILED"; message: string; findings: ContentFinding["kind"][] };

const MARK: Record<RemovedKind, string> = {
  link: "[link removed]",
  email: "[email removed]",
  phone: "[number removed]",
  handle: "[handle removed]",
  upi: "[payment id removed]",
  name: "[name removed]",
};

/* Shapes, not words: these stay in code, like the scan they feed. */
const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"]+/gi;
const BARE_LINK_RE = /\b(?:[a-z0-9-]+\.)+(?:com|in|org|net|me|io|co|ly|gg|app|link|to|tv)\/[^\s<>"]*/gi;
const EMAIL_RE = /\b[a-z0-9][a-z0-9._%+-]{0,62}@(?:[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?\.)+[a-z]{2,24}\b/gi;
const UPI_RE = /\b[a-z0-9][a-z0-9._-]{1,}@[a-z][a-z0-9]{1,}\b/gi;
const HANDLE_RE = /(^|[^\p{L}\p{N}_.@/])@[a-z0-9_](?:[a-z0-9._]{0,28}[a-z0-9_])?/giu;
const HANDOVER_RE =
  /\b(?:insta(?:gram)?|ig|snap(?:chat)?|fb|facebook|telegram|tg|whats\s?app|wa|discord|x|twitter)\s*(?:id|handle|username|user\s*name)?\s*[:=]\s*@?[a-z0-9._]{3,30}/gi;
/** A run that could be a phone number: digits with at most two separator characters between them. */
const DIGIT_RUN_RE = /\+?\d(?:[ \t.\-()]{0,2}\d){7,14}/g;

/**
 * Is this run of digits a phone number? Canonical Indian shapes stand on their
 * own; any other ten-digit mobile needs a contact cue in the clause before it
 * (vocabulary rows, `contact_cue`) — "cutoffs were 95 92 88 85 80" is ten
 * digits starting with a 9 and is not a phone number.
 */
function isPhoneRun(run: string, before: string, vocab: Vocabulary): boolean {
  let groups = run.split(/\D+/).filter(Boolean);
  if (groups.length > 1 && (groups[0] === "91" || groups[0] === "0")) groups = groups.slice(1);
  let digits = groups.join("");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  const lengths = groups.map((g) => g.length).join("-");
  const mobile = /^[6-9]\d{9}$/.test(digits);
  const landline = /^0?\d{10}$/.test(digits) && /^0/.test(run.replace(/^\+?91[\s-]*/, ""));
  if (!mobile && !landline) return false;
  if (["10", "5-5", "3-3-4", "4-3-3", "2-4-4", "4-6", "3-7"].includes(lengths)) return true;
  if (/^\+/.test(run)) return true;
  const cueWindow = ` ${before.slice(-40).toLowerCase()} `;
  return lexiconEntries(vocab, "contact_cue").some((c) => cueWindow.includes(` ${c.norm} `) || cueWindow.includes(` ${c.raw.toLowerCase()} `));
}

function removePhones(text: string, vocab: Vocabulary, removed: Set<RemovedKind>): string {
  // `asciiDigits` keeps one code unit per code unit, so indexes line up.
  const ascii = asciiDigits(text);
  const spans: Array<[number, number]> = [];
  for (const m of ascii.matchAll(DIGIT_RUN_RE)) {
    const start = m.index ?? 0;
    if (isPhoneRun(m[0], ascii.slice(0, start), vocab)) spans.push([start, start + m[0].length]);
  }
  if (spans.length === 0) return text;
  removed.add("phone");
  let out = "";
  let cursor = 0;
  for (const [s, e] of spans) {
    out += text.slice(cursor, s) + MARK.phone;
    cursor = e;
  }
  return out + text.slice(cursor);
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The name after a self-introduction. Up to three words are taken, stopping
 * at the first word the vocabulary knows (a verb, a function word, a topic),
 * so "मेरा नाम राहुल शर्मा है" loses "राहुल शर्मा" and keeps "है". An intro
 * marked `capitalised` ("I am") only counts when the next word is written
 * with a capital — "I am preparing" introduces nobody.
 */
function removeNames(text: string, vocab: Vocabulary, removed: Set<RemovedKind>): string {
  let out = text;
  for (const intro of lexiconEntries(vocab, "name_intro")) {
    const phrase = intro.raw.trim().split(/\s+/).map(escapeRe).join("\\s+");
    const re = new RegExp(`(^|[^\\p{L}\\p{M}])(${phrase})((?:\\s+[\\p{L}\\p{M}][\\p{L}\\p{M}'’-]*){1,3})`, "giu");
    out = out.replace(re, (whole: string, lead: string, said: string, following: string) => {
      const words = following.trim().split(/\s+/);
      const name: string[] = [];
      for (const word of words) {
        const token = word.toLowerCase().normalize("NFC").replace(/[^\p{L}\p{M}]/gu, "");
        const known =
          isEverydayWord(vocab, token) ||
          tokenIn(vocab, "hindi_marker", token) ||
          tokenIn(vocab, "marathi_marker", token) ||
          vocab.conceptTerms.some(({ term }) => term.norm === token);
        if (known) break;
        if (intro.value === "capitalised" && name.length === 0 && !/^\p{Lu}/u.test(word)) break;
        name.push(word);
      }
      if (name.length === 0) return whole;
      removed.add("name");
      const rest = words.slice(name.length).join(" ");
      return `${lead}${said} ${MARK.name}${rest ? ` ${rest}` : ""}`;
    });
  }
  return out;
}

function cutAtWord(text: string, max: number): { text: string; truncated: boolean } {
  if (text.length <= max) return { text, truncated: false };
  const room = max - 1; // for the ellipsis
  const slice = text.slice(0, room);
  const space = slice.lastIndexOf(" ");
  const cut = space > room * 0.6 ? slice.slice(0, space) : slice;
  return { text: `${cut.trimEnd()}…`, truncated: true };
}

/** Which scan findings mean a contact detail is still in the text. */
function stillIdentifying(finding: ContentFinding): boolean {
  if (finding.kind === "phone_number" || finding.kind === "email_address" || finding.kind === "upi_handle") return true;
  // "my insta" names a network; "insta: ravi_123" hands over an identity.
  return finding.kind === "social_handle" && /[:=@/]/.test(finding.excerpt);
}

export function sanitiseExcerpt(raw: string, vocab: Vocabulary): SanitisedExcerpt {
  const removed = new Set<RemovedKind>();
  let text = String(raw ?? "").normalize("NFC").replace(/\r\n?/g, "\n");

  const swap = (re: RegExp, kind: RemovedKind) => {
    text = text.replace(re, (...args: unknown[]) => {
      removed.add(kind);
      const match = String(args[0]);
      // HANDLE_RE keeps the character before the @.
      const lead = kind === "handle" && typeof args[1] === "string" && match.startsWith(args[1]) ? args[1] : "";
      return `${lead}${MARK[kind]}`;
    });
  };
  swap(URL_RE, "link");
  swap(BARE_LINK_RE, "link");
  swap(EMAIL_RE, "email");
  swap(UPI_RE, "upi");
  swap(HANDOVER_RE, "handle");
  swap(HANDLE_RE, "handle");
  text = removePhones(text, vocab, removed);
  text = removeNames(text, vocab, removed);

  text = text.replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  const { text: excerpt, truncated } = cutAtWord(text, DEMAND_LIMITS.excerptMax);

  const letters = excerpt.replace(/\[[a-z ]+ removed\]/g, "").replace(/[^\p{L}\p{M}\p{N}]/gu, "");
  if (letters.length < DEMAND_LIMITS.excerptMin) {
    return {
      ok: false,
      code: "VALIDATION_FAILED",
      message: "Paste the words of the post — there is too little left to match once contact details are taken out.",
      findings: [],
    };
  }

  const findings = scanFaqForOffPlatformContact(excerpt).filter(stillIdentifying);
  if (findings.length > 0) {
    return {
      ok: false,
      code: "CONTACT_DETAILS_NOT_ALLOWED",
      message:
        "This post still contains contact details we could not take out automatically — a phone number or email " +
        "written in words, for example. Delete them and paste the rest. The poster's contact details are never stored; " +
        "you reach them through “View original” on their own platform.",
      findings: [...new Set(findings.map((f) => f.kind))],
    };
  }

  return { ok: true, excerpt, removed: [...removed], truncated };
}

/** "We removed a phone number and a link before saving." — for the notice under the form. */
export function describeRemoved(kinds: readonly RemovedKind[]): string {
  if (kinds.length === 0) return "";
  const named = kinds.map((k) => REMOVED_LABELS[k]);
  const list = named.length === 1 ? named[0] : `${named.slice(0, -1).join(", ")} and ${named.at(-1)}`;
  return `We removed ${list} before saving. The poster's details are never stored.`;
}
