/**
 * ═══════════════════════════════════════════════════════════════════════
 *  228 — PROMOTE. ADDRESSES: WHAT IS ACCEPTED, AND THE TRACKED POOL LINK.
 * ═══════════════════════════════════════════════════════════════════════
 *  Pure, client-safe. The https rule here is the SAME regular expression
 *  `public.promote_url_ok` uses in migration 228 — `urls.test.ts` runs both
 *  against one table of cases — so the boundary, the mock and the CHECK
 *  constraint refuse exactly the same addresses.
 *
 *  ⚠️  MESSAGING DOMAINS ARE ALLOWED HERE, ON PURPOSE. A mentor profile link
 *      refuses t.me and chat.whatsapp.com (`src/lib/mentors/links.ts`)
 *      because a profile must not route a learner off the platform. A
 *      Telegram group IS the public place an organiser asks to join, so the
 *      same refusal would make this feature useless. What stays refused is a
 *      SHORTENER: it hides where a click goes, and the organiser is shown the
 *      hostname precisely so they can see it before opening.
 */
import { PROMOTE_LIMITS } from "./vocabulary";

/**
 * A complete https address with a dotted hostname, an optional port and an
 * optional path. No userinfo (`user:pass@host`), no spaces. Mirrors 228.
 */
export const HTTPS_URL_PATTERN =
  /^https:\/\/[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(:[0-9]{1,5})?([/?#]\S*)?$/i;

export function isHttpsUrl(raw: string): boolean {
  return raw.length > 0 && raw.length <= PROMOTE_LIMITS.urlMax && HTTPS_URL_PATTERN.test(raw);
}

/** Shorteners hide the destination. Kept to the common ones; the list is a filter, not a proof. */
const SHORTENERS = new Set([
  "bit.ly", "tinyurl.com", "t.co", "goo.gl", "ow.ly", "is.gd", "buff.ly", "rebrand.ly",
  "cutt.ly", "shorturl.at", "rb.gy", "s.id", "tiny.cc", "lnkd.in", "git.io", "trib.al",
  "shorte.st", "adf.ly", "bitly.com", "tiny.one", "v.gd", "qr.ae",
]);

export type UrlProblem = {
  code: "INSECURE_URL" | "MALFORMED_URL" | "SHORTENER_NOT_ALLOWED";
  message: string;
};

/** Null when the address is acceptable; otherwise the reason, in words a person can act on. */
export function channelUrlProblem(raw: string): UrlProblem | null {
  const value = raw.trim();
  if (value.length === 0) {
    return { code: "MALFORMED_URL", message: "Paste the address of the public page." };
  }
  if (value.length > PROMOTE_LIMITS.urlMax) {
    return { code: "MALFORMED_URL", message: `Addresses are at most ${PROMOTE_LIMITS.urlMax} characters.` };
  }
  if (!/^https:\/\//i.test(value)) {
    return {
      code: "INSECURE_URL",
      message: "Only secure https:// addresses are accepted. Copy the address from the browser bar.",
    };
  }
  if (!HTTPS_URL_PATTERN.test(value)) {
    return {
      code: "MALFORMED_URL",
      message: "That is not a complete web address. Copy it from the browser bar, starting https://.",
    };
  }
  if (SHORTENERS.has(hostnameOf(value))) {
    return {
      code: "SHORTENER_NOT_ALLOWED",
      message: "Shortened links hide where they go. Paste the full address instead.",
    };
  }
  return null;
}

/** The hostname exactly as a browser will show it. Falls back to the input, never throws. */
export function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return url;
  }
}

/** `ch_<uuid>` for a listed place, `my_<uuid>` for an organiser's own channel. */
export const CHANNEL_REF_PATTERN =
  /^(ch|my)_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function channelRef(kind: "ch" | "my", id: string): string {
  return `${kind}_${id.toLowerCase()}`;
}

/** A valid reference, lower-cased, or null for anything else. */
export function parseChannelRef(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const ref = value.trim().toLowerCase();
  return CHANNEL_REF_PATTERN.test(ref) ? ref : null;
}

/**
 * The link an organiser copies. `?src=` names the place it was shared in, so
 * a visit can be attributed without touching the join flow at all.
 */
export function trackedPoolUrl(origin: string, campaignId: string, ref: string): string {
  const base = origin.replace(/\/+$/, "");
  return `${base}/campaigns/${encodeURIComponent(campaignId)}?src=${encodeURIComponent(ref)}`;
}
