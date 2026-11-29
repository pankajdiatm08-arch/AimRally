/**
 * ═══════════════════════════════════════════════════════════════════════
 *  NORMALISATION, DEDUPLICATION KEYS AND TOPIC DETECTION
 * ═══════════════════════════════════════════════════════════════════════
 *  Pure functions, no I/O, so every rule in here is unit-testable without
 *  a database. The database holds the authoritative copy of the dedupe
 *  rule (`leadops_dedupe_key` in 215) — this is the same rule in
 *  TypeScript so a connector can reason about a signal before writing,
 *  and `normalise.test.ts` asserts the two agree on the cases that matter.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { createHash } from "node:crypto";
import type { ContactKind, ContactPoint, LeadInterest, LeadPlatform } from "./types";

export function cleanText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/**
 * Idempotency key for one observation.
 *
 * Platform plus the platform's own id. UNIQUE in the database, so
 * re-reading the same comment thread tomorrow inserts nothing and the
 * caller does not have to remember a cursor perfectly.
 */
export function signalKey(platform: LeadPlatform, externalId: string): string {
  return createHash("sha256").update(`${platform}\n${externalId}`).digest("hex");
}

/**
 * Key for one PLATFORM ACCOUNT — not for a person.
 *
 * ⚠️  THE DISTINCTION IS THE WHOLE POINT. This identifies "@rahul on
 *     Reddit", which is a row in `lead_identities`. Two accounts become
 *     one human only via `strongIdentifier` below, and only on a shared
 *     email or phone. See the 215 header for why a matching handle is
 *     deliberately not enough.
 */
export function accountIdentityKey(platform: LeadPlatform, accountId: string): string {
  return createHash("sha256")
    .update(`${platform}\n${accountId.toLowerCase().trim()}`)
    .digest("hex");
}

/**
 * The only thing allowed to decide two accounts are one person.
 *
 * Mirrors `public.leadops_dedupe_key` exactly:
 *   email  -> `email:<lowercased, trimmed>`
 *   phone  -> `phone:<last 10 digits>`, and only with 10+ digits
 *   anything else -> null
 *
 * Last-ten-digits matches the convention 034's identifier resolution
 * already uses for people, so a growth staffer and a flag override agree
 * about what "the same number" means.
 */
export function strongIdentifier(kind: ContactKind, value: string): string | null {
  const raw = (value ?? "").trim();
  if (!raw) return null;

  if (kind === "email") return `email:${raw.toLowerCase()}`;

  if (kind === "phone" || kind === "whatsapp") {
    const digits = raw.replace(/[^0-9]/g, "");
    if (digits.length < 10) return null;
    return `phone:${digits.slice(-10)}`;
  }

  // A profile URL identifies an ACCOUNT, which lead_identities already
  // covers. A website can be shared by a whole company. Neither is a
  // person, so neither may merge two records.
  return null;
}

/**
 * Drop any contact route that does not state where it came from.
 *
 * ⚠️  THE FILTER IS HERE *AND* IN THE DATABASE, DELIBERATELY. The
 *     reference implementation had it only in TypeScript, which means one
 *     forgotten `.filter()` stores a harvested phone number. 215 drops an
 *     unaccounted route inside the ingestion RPC and a CHECK refuses an
 *     unknown basis outright. This copy exists so a connector's mistake
 *     is visible in a unit test rather than only at the boundary.
 */
export function keepOnlyAccountedContacts(
  contacts: ReadonlyArray<Partial<ContactPoint>> | undefined
): ContactPoint[] {
  if (!contacts?.length) return [];
  const out: ContactPoint[] = [];
  const seen = new Set<string>();

  for (const c of contacts) {
    if (!c) continue;
    const kind = c.kind;
    const value = (c.value ?? "").trim();
    const basis = c.consentBasis;
    if (!kind || !value || !basis) continue;

    const dedupe = `${kind}:${value.toLowerCase()}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);

    out.push({ kind, value, consentBasis: basis, ...(c.sourceUrl ? { sourceUrl: c.sourceUrl } : {}) });
  }
  return out;
}

/**
 * Topic detection by term match.
 *
 * ⚠️  DELIBERATELY DUMB. A classifier would be a second thing to
 *     calibrate with no data to calibrate it against, and it would put
 *     an unexplainable number into a screen whose whole design premise
 *     is that a human can disagree with the arithmetic. A term list is
 *     auditable: the console shows which words matched.
 */
const DOMAIN_RULES: ReadonlyArray<{ domain: string; terms: readonly string[] }> = [
  {
    domain: "government-exams",
    terms: ["upsc", "bpsc", "ssc", "bank po", "railway exam", "government exam", "prelims", "mains"],
  },
  {
    domain: "school-exams",
    terms: ["jee", "neet", "cuet", "cbse", "icse", "class 10", "class 12", "board exam"],
  },
  {
    domain: "software-development",
    terms: ["javascript", "typescript", "react", "node", "python", "java", "dsa", "coding", "developer"],
  },
  {
    domain: "data-ai",
    terms: ["machine learning", "generative ai", "data science", "analytics", "llm"],
  },
  {
    domain: "career",
    terms: ["resume", "interview", "placement", "mock interview", "career change"],
  },
  {
    domain: "language",
    terms: ["ielts", "toefl", "spoken english", "english speaking", "language learning"],
  },
];

export function detectInterests(text: string): LeadInterest[] {
  const lower = cleanText(text).toLowerCase();
  const out: LeadInterest[] = [];

  for (const rule of DOMAIN_RULES) {
    const hits = rule.terms.filter((t) => lower.includes(t));
    if (!hits.length) continue;
    out.push({
      domain: rule.domain,
      // Capped below 1: a term match is evidence, never certainty, and a
      // 1.0 would read on screen as "we know", which we do not.
      confidence: Math.min(0.95, 0.45 + hits.length * 0.12),
      evidence: hits.slice(0, 5),
    });
  }
  return out.sort((a, b) => b.confidence - a.confidence);
}

/**
 * How strongly the text says what the person wants.
 *
 * Both directions count: "looking for a mentor" and "available to teach"
 * are equally explicit, and a marketplace that only scored demand would
 * miss half its supply.
 */
const STRONG_INTENT = [
  "looking for a mentor",
  "need a mentor",
  "looking for a tutor",
  "looking for a teacher",
  "want to learn",
  "need coaching",
  "need help with",
  "can teach",
  "available to teach",
  "looking for students",
  "hiring",
  "we are hiring",
  "seeking guidance",
  "interested in learning",
  "want to join",
] as const;

const MEDIUM_INTENT = [
  "how do i learn",
  "how to prepare",
  "recommend a course",
  "study plan",
  "interview prep",
  "any suggestions",
  "doubt",
  "training",
  "syllabus",
] as const;

export function explicitIntent(text: string): number {
  const t = cleanText(text).toLowerCase();
  if (!t) return 0;
  if (STRONG_INTENT.some((x) => t.includes(x))) return 1;
  if (MEDIUM_INTENT.some((x) => t.includes(x))) return 0.6;
  return 0.2;
}

/** Days between an observation and now, floored at 0. */
export function daysSince(iso: string, now: number = Date.now()): number {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return Number.POSITIVE_INFINITY;
  return Math.max(0, (now - t) / 86_400_000);
}

/**
 * How much a source's authorisation mode is worth to the score.
 *
 * An authorised export and an OAuth integration both mean somebody
 * consented to something; a public API read means the material was public
 * but nobody agreed to anything.
 */
export function sourceConfidence(authMode: string): number {
  return authMode === "authorized_export" || authMode === "oauth" ? 0.9 : 0.75;
}

/**
 * How reachable they are, as a 0..1.
 *
 * A route they gave us is worth more than a public profile, and a lead
 * with neither scores near zero — which is correct: an unreachable lead
 * is not a work item however interesting it looks.
 */
export function contactRouteStrength(contacts: ReadonlyArray<ContactPoint>): number {
  if (contacts.some((c) => c.consentBasis === "they_told_us" || c.consentBasis === "they_messaged_us")) {
    return 1;
  }
  if (contacts.some((c) => c.consentBasis === "authorised_export")) return 0.85;
  if (contacts.some((c) => c.kind === "profile" || c.kind === "website")) return 0.55;
  return 0.1;
}
