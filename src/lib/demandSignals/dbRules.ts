/**
 * 235 — the TypeScript twins of migration 235's validators.
 *
 * The mock driver uses these where Postgres uses the CHECK constraints, and
 * `pglite/demandSignals.test.ts` runs one table of cases through both, so the
 * two cannot drift into disagreeing about what may be stored.
 */
import { DEMAND_PLATFORMS, type DemandPlatform } from "./vocabulary";

export function hostOf(url: string | null): string | null {
  if (!url) return null;
  const m = /^https:\/\/([^/?#:]+)/.exec(url);
  return m ? m[1]!.toLowerCase() : null;
}

/** Twin of `demand_signal_platform_of`. */
export function platformOfUrl(url: string | null): DemandPlatform | null {
  const h = hostOf(url);
  if (!h) return null;
  const is = (d: string) => h === d || h.endsWith(`.${d}`);
  if (is("reddit.com")) return "reddit";
  if (is("facebook.com")) return "facebook";
  if (is("t.me") || is("telegram.me")) return "telegram";
  if (is("x.com") || is("twitter.com")) return "x";
  if (is("youtube.com")) return "youtube";
  if (is("instagram.com")) return "instagram";
  if (is("quora.com")) return "quora";
  if (is("linkedin.com")) return "linkedin";
  if (is("whatsapp.com") || h === "wa.me") return "whatsapp";
  return "web";
}

/** Twin of `demand_signal_url_ok`. */
export function signalUrlOk(url: string | null | undefined): boolean {
  if (!url) return false;
  const u = String(url);
  if (u.length < 12 || u.length > 500) return false;
  if (!/^https:\/\/[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(\/\S*)?$/.test(u)) return false;
  if (u.includes("@") || /%40/i.test(u)) return false;
  if (/^https:\/\/([a-z0-9-]+\.)*(wa\.me|bit\.ly|tinyurl\.com|t\.co|goo\.gl|ow\.ly|buff\.ly|is\.gd|cutt\.ly|rebrand\.ly|shorturl\.at|rb\.gy|tiny\.cc|lnkd\.in|fb\.me|fb\.watch|youtu\.be|redd\.it|amzn\.to)(\/|$)/i.test(u)) return false;
  if (/^https:\/\/([a-z0-9-]+\.)*reddit\.com\/(u|user)\//i.test(u)) return false;
  if (/^https:\/\/([a-z0-9-]+\.)*linkedin\.com\/(in|pub|posts)\//i.test(u)) return false;
  if (/^https:\/\/([a-z0-9-]+\.)*youtube\.com\/(channel\/|c\/|user\/)/i.test(u)) return false;
  if (/^https:\/\/([a-z0-9-]+\.)*quora\.com\/(profile\/|[^/]+\/answer\/)/i.test(u)) return false;
  if (/^https:\/\/([a-z0-9-]+\.)*(x|twitter)\.com\//i.test(u) && !/^https:\/\/x\.com\/i\/status\/[0-9]{1,25}$/.test(u)) return false;
  if (
    /^https:\/\/([a-z0-9-]+\.)*facebook\.com\//i.test(u) &&
    !/^https:\/\/www\.facebook\.com\/groups\/[A-Za-z0-9._-]{1,80}\/posts\/[0-9]{1,25}\/(\?comment_id=[0-9]{1,25})?$/.test(u)
  ) return false;
  if (
    /^https:\/\/([a-z0-9-]+\.)*instagram\.com\//i.test(u) &&
    !/^https:\/\/www\.instagram\.com\/(p|reel)\/[A-Za-z0-9_-]{5,40}\/$/.test(u)
  ) return false;
  return true;
}

/** Twin of `demand_signal_text_clean`. */
export function excerptClean(text: string | null | undefined): boolean {
  if (text == null) return false;
  const t = String(text);
  if (/[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)+/i.test(t)) return false;
  if (/https?:\/\//i.test(t)) return false;
  if (/(^|[^a-z0-9])(www\.|wa\.me\/|t\.me\/)/i.test(t)) return false;
  if (/(^|[^0-9])(\+?91[ -]?)?[6-9][0-9]{9}($|[^0-9])/.test(t)) return false;
  if (/(^|[^0-9])[6-9][0-9]{4}[ -][0-9]{5}($|[^0-9])/.test(t)) return false;
  if (/(^|[^0-9])[6-9][0-9]{2}[ -][0-9]{3}[ -][0-9]{4}($|[^0-9])/.test(t)) return false;
  if (/(^|[^a-z0-9_.@/])@[a-z0-9_]/i.test(t)) return false;
  return true;
}

/** Twin of `demand_signal_terms_ok`. */
export function matchedTermsOk(terms: unknown): boolean {
  if (!Array.isArray(terms) || terms.length < 1 || terms.length > 20) return false;
  return terms.every((t) => {
    if (!t || typeof t !== "object" || Array.isArray(t)) return false;
    const r = t as Record<string, unknown>;
    return (
      typeof r.term === "string" && r.term.length >= 1 && r.term.length <= 80 &&
      typeof r.concept === "string" && /^[a-z][a-z0-9_]{1,59}$/.test(r.concept) &&
      typeof r.label === "string" && r.label.length >= 1 && r.label.length <= 80 &&
      (r.relation === undefined || r.relation === "same" || r.relation === "related" || r.relation === "implied")
    );
  });
}

export function isPlatform(v: unknown): v is DemandPlatform {
  return typeof v === "string" && (DEMAND_PLATFORMS as readonly string[]).includes(v);
}

/** Twin of `demand_vocab_term_ok`. */
export function vocabTermOk(term: unknown): boolean {
  return typeof term === "string" && term.trim().length >= 1 && term.trim().length <= 80 && term === term.trim() && !/[\u0000-\u001f\u007f]/.test(term);
}

/** Twin of `demand_vocab_keys_ok`. */
export function vocabKeysOk(keys: unknown): boolean {
  return Array.isArray(keys) && keys.length <= 12 && keys.every((k) => typeof k === "string" && /^[a-z0-9_]{1,60}$/.test(k)) && new Set(keys).size === keys.length;
}

export const VOCAB_LANGUAGE_CODES = ["en", "hi-Latn", "hi", "mr", "bn", "ta", "te", "gu", "pa", "kn", "ml", "or", "ur", "any"] as const;
export const DETECTED_CODES = ["hi", "hi-Latn", "mr", "bn", "ta", "te", "gu", "pa", "kn", "ml", "or", "ur", "en", "und"] as const;
export const SCRIPT_CODES = ["Deva", "Beng", "Taml", "Telu", "Gujr", "Guru", "Knda", "Mlym", "Orya", "Arab", "Latn", "none"] as const;
export const REQUESTED_CODES = ["hi", "en", "bn", "ta", "te", "mr", "ur", "gu", "pa", "kn", "ml", "or"] as const;
