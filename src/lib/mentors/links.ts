/**
 * ═══════════════════════════════════════════════════════════════════════
 *  MENTOR PROFILE LINK VALIDATION
 * ═══════════════════════════════════════════════════════════════════════
 *  A profile link is user-generated content pointing off the platform.
 *  The guardrails ARE the feature; the link field is incidental.
 *
 *  Two risks, in order of severity:
 *
 *  1. DISINTERMEDIATION. A mentor who links their own payment page or
 *     WhatsApp number moves the transaction off-platform. We lose the
 *     revenue, and — the part that matters more — the learner loses
 *     escrow, refunds and dispute protection. This is the most common way
 *     a marketplace dies, and it nearly always starts as an
 *     innocuous-looking link field.
 *
 *  2. PHISHING. Shorteners hide the destination. Anything off an allowlist
 *     can point anywhere, and can be repointed after review.
 *
 *  ⚠️  TWO TIERS, NOT ONE ALLOWLIST. `linkedin`/`youtube`/`github`/`x`/
 *      `kaggle`/`credly`/`researchgate` are exact-hostname-allowlisted AND
 *      require a profile-shaped path — `github.com/someone/repo/issues/1`
 *      is not a credential. A `website` link (a personal site, a PhD
 *      thesis PDF, a degree certificate host) is inherently open-ended —
 *      there is no fixed set of "personal website" hostnames to allowlist
 *      — so it gets the SAME shortener/payment/messaging safety checks
 *      without a fixed host or path shape. This is not a relaxation of
 *      the security model: the actual risks (disintermediation, hidden
 *      destinations) are still fully blocked either way. What is new is
 *      refusing to also block content that poses neither risk merely for
 *      not matching a specific brand's URL shape.
 *
 *  ⚠️  A HOST THAT LOOKS LIKE IT'S IMPERSONATING A NAMED PLATFORM
 *      (`notlinkedin.com`, `github.com.evil.tld`) is refused outright
 *      rather than silently downgraded to a generic "website" — the
 *      two-tier model must not become the allowlist bypass it exists to
 *      prevent.
 *
 *  Hence: exact-hostname allowlist for known platforms, https only, no
 *  shorteners, no payment or messaging domains, and a profile-shaped path
 *  where a fixed shape exists at all.
 *
 *  Pure functions, no database, no network — so the whole ruleset is
 *  unit-tested without infrastructure. Check ORDER is load-bearing: a
 *  shortener must report SHORTENER_NOT_ALLOWED rather than the generic
 *  PLATFORM_NOT_ALLOWED, because the message a mentor sees has to explain
 *  the actual objection.
 * ═══════════════════════════════════════════════════════════════════════
 */

export type LinkPlatform =
  | "linkedin" | "youtube" | "github" | "x"
  | "kaggle" | "credly" | "researchgate" | "digilocker" | "website";

/** Named, brand-specific platforms — used for messaging and the UI's platform label. `website` is the generic fallback, not a brand. */
export const LINK_PLATFORMS: LinkPlatform[] = [
  "linkedin", "youtube", "github", "x", "kaggle", "credly", "researchgate", "digilocker",
];

/** One slot per platform kind (7) plus one spare for a second website link. */
export const MAX_PROFILE_LINKS = 8;

const MAX_URL_LENGTH = 300;

export type LinkRejection =
  | "MALFORMED_URL"
  | "INSECURE_URL"
  | "SHORTENER_NOT_ALLOWED"
  | "OFFPLATFORM_CONTACT_NOT_ALLOWED"
  | "PLATFORM_NOT_ALLOWED"
  | "INVALID_PROFILE_PATH";

export type LinkValidation =
  | { ok: true; platform: LinkPlatform; url: string; hostname: string }
  | { ok: false; code: LinkRejection; message: string };

/**
 * URL shorteners, including the ones the allowlisted platforms run
 * themselves — `lnkd.in` is LinkedIn's, and it hides the destination just
 * as effectively as `bit.ly`. Being first-party does not make it readable.
 */
const SHORTENERS = new Set([
  "bit.ly", "tinyurl.com", "t.co", "goo.gl", "ow.ly", "is.gd", "buff.ly",
  "rebrand.ly", "cutt.ly", "shorturl.at", "rb.gy", "s.id", "tiny.cc",
  "lnkd.in", "youtu.be", "git.io", "trib.al", "shorte.st", "adf.ly",
]);

/** Payment, wallet and direct-messaging destinations. */
const OFFPLATFORM_HOSTS = new Set([
  // messaging — takes the conversation off-platform
  "wa.me", "api.whatsapp.com", "chat.whatsapp.com", "web.whatsapp.com",
  "t.me", "telegram.me", "telegram.dog", "m.me", "signal.me",
  // payments and tipping
  "paypal.me", "paypal.com", "razorpay.com", "rzp.io", "instamojo.com",
  "cashfree.com", "phonepe.com", "paytm.com", "pay.google.com",
  "buymeacoffee.com", "patreon.com", "ko-fi.com", "cash.app",
  "venmo.com", "stripe.com", "gumroad.com", "topmate.io", "superprofile.bio",
]);

/**
 * Hostname LABELS that signal payment or contact intent on a domain we do
 * not otherwise know — this is what catches `pay.example.com`. Checked per
 * label rather than by substring, so `paytm`-like false positives on
 * ordinary words are avoided.
 */
const OFFPLATFORM_LABELS = new Set([
  "pay", "pays", "payment", "payments", "checkout", "billing", "invoice",
  "donate", "donations", "tip", "tips", "upi", "wallet", "wa", "whatsapp",
]);

/**
 * Brand names checked as a LABEL SUBSTRING (unlike `OFFPLATFORM_LABELS`,
 * which is an exact-label match) — an impersonation attempt puts the
 * brand name INSIDE a label (`notlinkedin`, `github` as a label of
 * `github.com.evil.tld`) rather than as the whole label, so substring
 * matching is what actually catches it. `x` is deliberately excluded: at
 * one character it would match almost any hostname containing the letter.
 */
const BRAND_LOOKALIKE_NAMES = [
  "linkedin", "youtube", "github", "twitter", "kaggle", "credly", "researchgate",
  // 306: a government document host is the most valuable thing to imitate.
  "digilocker",
];

export type UnsafeHostCheck =
  | { blocked: true; code: "SHORTENER_NOT_ALLOWED" | "OFFPLATFORM_CONTACT_NOT_ALLOWED"; message: string }
  | { blocked: false };

/**
 * The shortener/payment/messaging checks, exported standalone so any other
 * off-platform-link surface (today: the learner profile-links validator)
 * gets the same protection instead of re-deriving its own weaker version.
 */
export function checkUnsafeHost(hostname: string): UnsafeHostCheck {
  if (SHORTENERS.has(hostname)) {
    return {
      blocked: true,
      code: "SHORTENER_NOT_ALLOWED",
      message: "Shortened links are not accepted because they hide where they actually go. " +
        "Paste the full destination URL so it is visible before anyone clicks.",
    };
  }

  const labels = hostname.split(".");
  const looksOffplatform =
    OFFPLATFORM_HOSTS.has(hostname) || labels.some((l) => OFFPLATFORM_LABELS.has(l));

  if (looksOffplatform) {
    return {
      blocked: true,
      code: "OFFPLATFORM_CONTACT_NOT_ALLOWED",
      message: "Payment pages, UPI handles and messaging links are not accepted. " +
        // 284: "escrow" named a neutral holder, which the seller model is not.
        "Payment and contact stay on the platform so learners keep payment protection, " +
        "refunds and dispute protection — and so you are paid reliably.",
    };
  }

  return { blocked: false };
}

/**
 * Exact hostnames only. A suffix match (`endsWith(".linkedin.com")`) would
 * accept `linkedin.com.evil.tld`, which is the classic way an allowlist is
 * defeated.
 */
const PLATFORM_HOSTS: Record<string, LinkPlatform> = {
  "linkedin.com": "linkedin",
  "www.linkedin.com": "linkedin",
  "in.linkedin.com": "linkedin",
  "youtube.com": "youtube",
  "www.youtube.com": "youtube",
  "m.youtube.com": "youtube",
  "github.com": "github",
  "www.github.com": "github",
  "x.com": "x",
  "www.x.com": "x",
  "twitter.com": "x",
  "www.twitter.com": "x",
  "kaggle.com": "kaggle",
  "www.kaggle.com": "kaggle",
  "credly.com": "credly",
  "www.credly.com": "credly",
  "researchgate.net": "researchgate",
  "www.researchgate.net": "researchgate",
  // 306: DigiLocker's own hosts only (its share links live on these).
  "digilocker.gov.in": "digilocker",
  "www.digilocker.gov.in": "digilocker",
  "digilocker.meripehchaan.gov.in": "digilocker",
};

/**
 * A profile link must point at a PROFILE (or, for kaggle/credly, a specific
 * dataset/badge), not at arbitrary content on an allowlisted host.
 * `website` has no entry here deliberately — an arbitrary personal site,
 * thesis PDF or certificate host has no fixed path shape to check.
 */
const PROFILE_PATHS: Partial<Record<LinkPlatform, RegExp>> = {
  // /in/handle or /company/name — LinkedIn's own profile shapes
  linkedin: /^\/(in|company|school)\/[A-Za-z0-9\-_%.]{1,100}\/?$/,
  // /@handle, /c/name, /channel/id, /user/name
  youtube: /^\/(@[A-Za-z0-9\-_.]{1,100}|(c|channel|user)\/[A-Za-z0-9\-_.]{1,100})\/?$/,
  github: /^\/[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/?$/,
  x: /^\/[A-Za-z0-9_]{1,15}\/?$/,
  // /username, or /datasets/username/slug (also accepts the bare
  // /username/slug shape some Kaggle dataset links use)
  kaggle: /^\/(?:datasets\/)?[A-Za-z0-9_-]{1,60}(?:\/[A-Za-z0-9_.-]{1,100})?\/?$/,
  // /badges/{id-or-slug} or /users/{username}
  credly: /^\/(?:badges|users)\/[A-Za-z0-9_-]{1,100}\/?$/,
  // /profile/{Name-Id} or /publication/{id}_{slug}
  researchgate: /^\/(?:profile|publication)\/[A-Za-z0-9_.-]{1,150}\/?$/,
};

const reject = (code: LinkRejection, message: string): LinkValidation => ({
  ok: false, code, message,
});

export function validateProfileLink(raw: string): LinkValidation {
  const input = (raw ?? "").trim();

  if (input.length === 0 || input.length > MAX_URL_LENGTH) {
    return reject("MALFORMED_URL", `Enter a URL of up to ${MAX_URL_LENGTH} characters.`);
  }

  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return reject("MALFORMED_URL", "That is not a valid URL. Include https:// at the start.");
  }

  // ── https only. http is downgradeable in transit, and a link we vouch
  //    for on a public profile must not be interceptable.
  if (url.protocol !== "https:") {
    return reject(
      "INSECURE_URL",
      "Links must start with https:// — an http link can be tampered with in transit."
    );
  }

  // Credentials, explicit ports and IP literals are all signals of
  // something other than a public profile page.
  if (url.username || url.password) {
    return reject("MALFORMED_URL", "Remove the username and password from the URL.");
  }
  if (url.port) {
    return reject("MALFORMED_URL", "Remove the port number from the URL.");
  }

  const hostname = url.hostname.toLowerCase().replace(/\.$/, "");

  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) || hostname.includes(":")) {
    return reject("PLATFORM_NOT_ALLOWED", "Link to a profile page, not to an IP address.");
  }

  // ── Shorteners and payment/messaging, before the allowlist: the
  //    objection is specific, and that is what the mentor must be told.
  const unsafe = checkUnsafeHost(hostname);
  if (unsafe.blocked) return reject(unsafe.code, unsafe.message);

  // ── Allowlist, by exact hostname.
  const platform = PLATFORM_HOSTS[hostname];

  if (!platform) {
    // A hostname that puts a known brand's name INSIDE a label
    // (`notlinkedin.com`, `github.com.evil.tld`) is the classic allowlist
    // bypass shape — refuse it outright rather than accepting it as a
    // generic website, which would make the two-tier model the bypass.
    const labels = hostname.split(".");
    const looksLikeImpersonation = BRAND_LOOKALIKE_NAMES.some(
      (brand) => labels.some((label) => label.includes(brand))
    );
    if (looksLikeImpersonation) {
      return reject(
        "PLATFORM_NOT_ALLOWED",
        "That domain resembles a known platform's name but is not the real one. " +
        "Link to the platform directly, or use a personal website link instead."
      );
    }

    // ── Generic website: no fixed host or path shape, but every safety
    //    check above already ran. Query string is kept (unlike the named
    //    platforms below) because a legitimate document host — a shared
    //    drive link, a thesis PDF — often needs one to resolve at all.
    const pathAndQuery = `${url.pathname}${url.search}`;
    return {
      ok: true,
      platform: "website",
      url: `https://${hostname}${pathAndQuery === "/" ? "" : pathAndQuery}`,
      hostname,
    };
  }

  // ── The path must be profile-shaped on that platform, where a fixed
  //    shape exists at all.
  const pathShape = PROFILE_PATHS[platform];
  const pathname = url.pathname.replace(/\/+$/, "") || "/";
  if (pathShape && !pathShape.test(url.pathname)) {
    return reject(
      "INVALID_PROFILE_PATH",
      `That is not a ${platform} profile URL. Link to your profile or page itself.`
    );
  }

  // 306: a DigiLocker share link carries its document token in the query,
  // so it is kept (as for a generic document host). A bare home page is
  // not a document.
  if (platform === "digilocker") {
    if (pathname === "/" && !url.search) {
      return reject("INVALID_PROFILE_PATH", "Paste the share link of the document itself, not DigiLocker's home page.");
    }
    return { ok: true, platform, url: `https://${hostname}${url.pathname}${url.search}`, hostname };
  }

  // Normalised: query and fragment dropped for named platforms — the path
  // is the meaningful identifier there, and a query string is tracking
  // noise at best, a way to smuggle a payload past review at worst.
  return {
    ok: true,
    platform,
    url: `https://${hostname}${pathname === "/" ? "" : pathname}`,
    hostname,
  };
}
