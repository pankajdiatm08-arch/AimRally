/**
 * Public brand configuration.
 *
 * Keep this separate from repository/package/database identifiers. A public
 * rename must never require rewriting historical migrations, payment rows or
 * connector protocols. Production supplies these values as environment
 * variables; the defaults make local/demo builds coherent.
 */
import { terms } from "./terminology";

const env = (key: string, fallback: string): string => {
  const value = process.env[key]?.trim();
  return value ? value : fallback;
};

/**
 * ⚠️  CAMEL CASE COUNTS AS A WORD BOUNDARY, AND "AimRally" IS WHY.
 *
 *     This used to split on non-letters only, so a single-token
 *     CamelCase name fell through to `slice(0, 2)`:
 *
 *       "LearnRelay"  ->  "LE"      (not "LR")
 *       "AimRally"    ->  "AI"      ← the problem
 *
 *     "AI" as the lettermark on every screen, on a product whose visual
 *     identity is under review precisely because reviewers keep asking
 *     whether it was AI-generated, is the worst two letters available.
 *     It would appear in the header, the footer, the favicon, the
 *     installed-app icon and every social card.
 *
 *     Splitting on a lower→upper transition as well gives "AR" and "LR",
 *     which is what the hardcoded `"LR"` fallback on the last line always
 *     implied the intent was. Names with a real separator keep working
 *     unchanged.
 *
 * ⚠️  EXPORTED, BECAUSE THERE WAS A SECOND COPY OF THIS AND IT WAS THE OLD ONE.
 *
 *     `src/lib/branding/runtime.ts` carried its own private `initials()`
 *     that split on non-letters only and fell back to `"LR"`. That copy is
 *     the one a RUNTIME rename goes through (`resolveBrand` derives the
 *     mark from the overridden name), so renaming the product to any
 *     CamelCase name in the branding console produced exactly the "AI"
 *     this comment exists to prevent — while the compiled path, and every
 *     test of it, stayed correct. Fixing one copy of a duplicated rule
 *     fixes the half of the product that happens to call that copy.
 */
export function brandInitials(name: string): string {
  const words = name
    // "AimRally" -> "Aim Rally" before the non-letter split below.
    .replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  if (words.length >= 2) return `${words[0]![0] ?? ""}${words[1]![0] ?? ""}`.toUpperCase();
  return name.replace(/[^\p{L}\p{N}]/gu, "").slice(0, 2).toUpperCase() || "AR";
}

const name = env("NEXT_PUBLIC_BRAND_NAME", "AimRally");
const shortName = env("NEXT_PUBLIC_BRAND_SHORT_NAME", name);
/*
 * Empty by default. "Learn what matters. Live." was wordplay on the old
 * name and is meaningless under the new one — and the reviews were already
 * asking for slogans to go. Every consumer guards on emptiness, so the
 * surfaces simply omit it rather than rendering a blank bold line.
 */
const slogan = env("NEXT_PUBLIC_BRAND_SLOGAN", "");
const tagline = env("NEXT_PUBLIC_BRAND_TAGLINE", "Find the right people for live, outcome-focused learning");
const description = env(
  "NEXT_PUBLIC_BRAND_DESCRIPTION",
  "Find the right people, join a live class or workshop, form a learning pool, book practical guidance, and build verifiable learning evidence " +
    // 306: no promise that every partner is verified — not every one is.
    `with a ${terms.partner} whose checks you can see—online or offline, without a noisy endless feed.`
);

export const brand = {
  /** Consumer-facing product name. */
  name,

  /** Short app/PWA name. */
  shortName,

  /** Compact mark for logo tiles; the full wordmark remains beside it. */
  mark: env("NEXT_PUBLIC_BRAND_MARK", name === "AimRally" ? "A" : brandInitials(name)),

  /** Optional local-language rendering. */
  nameHi: env("NEXT_PUBLIC_BRAND_NAME_HI", ""),

  /** Short consumer slogan used on hero/brand surfaces. */
  slogan,

  /** Search/social metadata line. */
  tagline,

  /** Longer metadata/footer description. */
  description,

  /*
   * ⚠️  THE DEFAULT STILL NAMED THE OLD PRODUCT AFTER THE RENAME.
   *
   *     It was `help@learnrelay.in`. `NEXT_PUBLIC_SUPPORT_EMAIL` is not set
   *     in `.env.local`, so this default is the LIVE value — it is what the
   *     trust centre, the support page and every transactional message hand
   *     to a user who needs help. A support address on a domain the product
   *     no longer uses is worse than a missing one: somebody in difficulty
   *     writes to it and hears nothing back.
   *
   *     `preflight.mjs` requires `NEXT_PUBLIC_SUPPORT_EMAIL` to be set
   *     explicitly before a production deploy, so this default only ever
   *     serves development — which is exactly why it went unnoticed.
   */
  // Keep support routing private. Public contact goes through /support; an
  // email is shown only when an admin explicitly configures one.
  supportEmail: env("NEXT_PUBLIC_SUPPORT_EMAIL", ""),

  /**
   * Consumer-protection disclaimer. Keep the promise generic so rebranding
   * never weakens the underlying outcome boundary.
   */
  disclaimer:
    "does not guarantee selection, employment, rank or earnings. Expert approval records declarations and evidence; it is not service-specific legal advice.",
} as const;

/** Render historical stored copy under the current public brand. */
export function publicBrandText(value: string): string {
  return value.replace(/\bMentorPool\b/g, brand.name);
}

export type Brand = typeof brand;
