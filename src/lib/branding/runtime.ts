/**
 * Runtime brand and theme (migration 177) — the one validator, resolver and
 * CSS emitter. The admin route, the mock driver and the render path all call
 * into this file, so there is a single definition of what a legal value is.
 *
 * ⚠️  THE REGEXES HERE MUST STAY IDENTICAL TO 177's CHECK CONSTRAINTS.
 *
 *     Postgres is the real boundary; this is the one that produces a readable
 *     error instead of a `23514`. If they disagree, the admin screen accepts
 *     something the database then rejects (confusing but safe) or — far worse
 *     — the screen rejects something already sitting in a row, and the value
 *     still renders. The `brandingValidatorMatchesSql` test parses the SQL and
 *     asserts the patterns are the same text.
 */
import { brand, brandInitials } from "@/config/brand";

/**
 * ⚠️  `H S% L%` AND NOTHING ELSE, BECAUSE THIS STRING LANDS INSIDE A `<style>`
 *     ELEMENT.
 *
 *     Tailwind's tokens are consumed as `hsl(var(--primary))`, so the stored
 *     value is three bare numbers rather than a colour literal. That is also
 *     what makes it safe: a pattern this narrow cannot express a brace, a
 *     semicolon, a `</style>`, a `url(...)` or a comment sequence, which are
 *     the ways a stylesheet turns into an injection vector.
 *
 *     Do NOT relax this to accept `#rrggbb` or `rgb()`. The token contract is
 *     HSL triples; a hex value would render as `hsl(#fff)` — invalid CSS that
 *     silently drops the whole declaration.
 */
export const THEME_TOKEN_RE = /^[0-9]{1,3} [0-9]{1,3}% [0-9]{1,3}%$/;

/** A storage path (portability seam): no scheme, no `//` prefix, no traversal. */
export const LOGO_PATH_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,200}$/;

export type BrandingKind = "text" | "theme" | "path";

export type BrandingKeySpec = {
  key: string;
  kind: BrandingKind;
  label: string;
  help: string;
  /** What the product shows when this key is absent — i.e. the compiled default. */
  fallback: string;
};

/**
 * The compiled theme defaults, copied from `globals.css`'s `:root`.
 *
 * ⚠️  DUPLICATED ON PURPOSE, AND GUARDED BY A TEST RATHER THAN BY DISCIPLINE.
 *
 *     Tailwind compiles `globals.css`, so these values are not readable at
 *     runtime — there is no `getComputedStyle` on the server. The admin screen
 *     still has to show "currently 245 63% 54%" or an operator is editing
 *     blind. `themeDefaultsMatchGlobalsCss` in the test file parses the real
 *     stylesheet and fails if these drift.
 */
export const THEME_DEFAULTS: Record<string, string> = {
  /*
   * Re-synced 30 Sep 2026 with the colour-restraint pass: deeper, LESS
   * saturated primary (`#4338CA`, white on it 7.90:1, up from 7.02:1) and
   * a near-white canvas.
   *
   * ⚠️  `244 58% 51%`, NOT `243 75% 51%`. The design note I was given
   *     quoted both, as if they were the same colour. They are not:
   *     `243 75% 51%` is `#2e24e0`, which is MORE saturated than what it
   *     replaced — the exact opposite of the "reduce purple saturation"
   *     the same note was asking for. Caught because the PWA manifest
   *     test compares the computed hex against the shipped fallback.
   */
  /*
   * Re-synced 8 Oct 2026: the deep indigo (#1c2763) of the design-system
   * brief. White on it 13.82:1.
   */
  "theme.primary": "231 56% 25%",
  /*
   * ⚠️  RE-SYNCED WITH `globals.css` AFTER THE TINTED-CANVAS CHANGE.
   *
   *     The visual pass moved `:root` off pure white — `--background` to
   *     `242 38% 98%` and `--accent` to `247 72% 95%` — but left these
   *     copies behind. That is not a cosmetic mismatch: `THEME_DEFAULTS` is
   *     what runtime branding writes when a value is unset, so the first
   *     time the branding layer rendered it would have pushed `0 0% 100%`
   *     back over the canvas and undone the change it was shipped with,
   *     while the admin screen reported white as "current".
   *
   *     Caught by `themeDefaultsMatchGlobalsCss`, exactly as the note above
   *     predicts — the guard is the only reason a duplicated constant is
   *     acceptable here at all.
   */
  "theme.accent": "228 52% 91%",
  // Mirrors `--background` in globals.css (the `themeDefaultsMatchGlobalsCss`
  // guard fails if the two ever disagree). Pure white was tried and reverted
  // on 3 Oct 2026; the cool-grey canvas (8 Oct) is decided in
  // docs/ui-review/COLOUR_DECISIONS.md #1.
  "theme.background": "235 37% 93%",
  "theme.foreground": "235 39% 13%",
};

/**
 * The compiled DARK palette, copied from `globals.css`'s `.dark` block.
 *
 * ⚠️  THESE ARE NOT THE LIGHT VALUES INVERTED, AND THAT IS THE WHOLE REASON
 *     THIS EXISTS.
 *
 *     `globals.css` says it in its own words: "DARK IS A REAL THEME, NOT AN
 *     INVERSION. A naive inversion makes white cards grey and destroys every
 *     contrast ratio." Primary is lighter in dark (72% vs 54%) so it reads
 *     against a near-black canvas; accent is far darker (24% vs 95%) because
 *     it is a tinted SURFACE there rather than a tint of the page.
 *
 *     Guarded by `themeDarkDefaultsMatchGlobalsCss`, which parses the real
 *     `.dark` block — the same drift protection `THEME_DEFAULTS` has.
 */
export const THEME_DARK_DEFAULTS: Record<string, string> = {
  "theme.primary": "245 80% 72%",
  "theme.accent": "245 40% 24%",
  "theme.background": "235 30% 8%",
  "theme.foreground": "228 30% 96%",
};

export const BRANDING_KEYS: readonly BrandingKeySpec[] = [
  { key: "brand.name", kind: "text", label: "Product name", fallback: brand.name,
    help: "Appears in the header, page titles, emails and WhatsApp templates. 2–40 characters." },
  { key: "brand.shortName", kind: "text", label: "Short name", fallback: brand.shortName,
    help: "Used where space is tight — the installed app icon and the mobile header. 2–40 characters." },
  { key: "brand.slogan", kind: "text", label: "Slogan", fallback: brand.slogan,
    help: "One line on the landing hero." },
  { key: "brand.tagline", kind: "text", label: "Tagline", fallback: brand.tagline,
    help: "Search and social metadata." },
  { key: "brand.description", kind: "text", label: "Description", fallback: brand.description,
    help: "The longer paragraph used in metadata and the footer." },
  { key: "brand.logoPath", kind: "path", label: "Logo (storage path)", fallback: "",
    help: "A path inside the branding storage bucket, never a URL. Leave empty to use the lettermark." },
  { key: "theme.primary", kind: "theme", label: "Primary", fallback: THEME_DEFAULTS["theme.primary"]!,
    help: "Buttons, links and focus rings." },
  { key: "theme.accent", kind: "theme", label: "Accent", fallback: THEME_DEFAULTS["theme.accent"]!,
    help: "Quiet tinted surfaces and hover states." },
  { key: "theme.background", kind: "theme", label: "Background", fallback: THEME_DEFAULTS["theme.background"]!,
    help: "The page canvas." },
  { key: "theme.foreground", kind: "theme", label: "Body text", fallback: THEME_DEFAULTS["theme.foreground"]!,
    help: "Default text colour. Keep the contrast against the background above 4.5:1." },
] as const;

const SPEC_BY_KEY = new Map(BRANDING_KEYS.map((s) => [s.key, s]));

export type BrandingValidation = { ok: true } | { ok: false; code: string; message: string };

/** Clearing a key is legal and means "fall back to the compiled default". */
export function validateBrandingValue(key: string, value: string | null): BrandingValidation {
  const spec = SPEC_BY_KEY.get(key);
  if (!spec) return { ok: false, code: "UNKNOWN_KEY", message: `${key} is not a branding key.` };

  const trimmed = (value ?? "").trim();
  if (trimmed === "") return { ok: true };

  if (spec.kind === "theme") {
    if (!THEME_TOKEN_RE.test(trimmed)) {
      return { ok: false, code: "BAD_THEME_TOKEN",
        message: "Colours are three numbers: hue, saturation%, lightness% — for example \"245 63% 54%\"." };
    }
    const [h, s, l] = trimmed.split(" ").map((part) => Number.parseInt(part, 10));
    // The regex allows three digits, so `999 999% 999%` passes it. Ranges are
    // a separate check: an out-of-range channel is silently clamped by the
    // browser, which looks like the value "not saving".
    if (h! > 360 || s! > 100 || l! > 100) {
      return { ok: false, code: "THEME_OUT_OF_RANGE",
        message: "Hue is 0–360, saturation and lightness are 0–100." };
    }
    return { ok: true };
  }

  if (spec.kind === "path") {
    if (trimmed.includes("..") || !LOGO_PATH_RE.test(trimmed)) {
      return { ok: false, code: "BAD_LOGO_PATH",
        message: "Use a storage path such as branding/logo.svg — not a URL, and no \"..\"." };
    }
    return { ok: true };
  }

  const max = key === "brand.name" || key === "brand.shortName" ? 40 : 300;
  if (trimmed.length < 2 || trimmed.length > max) {
    return { ok: false, code: "BAD_LENGTH", message: `${spec.label} must be 2–${max} characters.` };
  }
  return { ok: true };
}

/** `"245 63% 54%"` -> `[r,g,b]` in 0–255. Returns null for anything unparseable. */
export function hslTokenToRgb(token: string): [number, number, number] | null {
  if (!THEME_TOKEN_RE.test(token.trim())) return null;
  const [hRaw, sRaw, lRaw] = token.trim().split(" ");
  const h = Number.parseInt(hRaw!, 10) % 360;
  const s = Math.min(100, Number.parseInt(sRaw!, 10)) / 100;
  const l = Math.min(100, Number.parseInt(lRaw!, 10)) / 100;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const sector = Math.floor(h / 60) % 6;
  const table: Array<[number, number, number]> = [
    [c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x],
  ];
  const [r, g, b] = table[sector]!;
  return [
    Math.round((r + m) * 255),
    Math.round((g + m) * 255),
    Math.round((b + m) * 255),
  ];
}

/**
 * WCAG 2.1 contrast ratio between two theme tokens, 1–21, or null if either
 * is unparseable.
 *
 * ⚠️  ADVISORY IN THE CONSOLE, NOT A REFUSAL.
 *
 *     "Accessible by default" is a requirement here, so an operator setting
 *     body text that fails 4.5:1 against the background has to be TOLD — the
 *     failure mode is a page nobody can read, discovered by learners rather
 *     than by the person who caused it. It is not a hard block because the
 *     tokens interact (cards, muted text, borders) and a rule narrow enough to
 *     be correct for one pair would be wrong for the rest.
 */
export function contrastRatio(a: string, b: string): number | null {
  const rgbA = hslTokenToRgb(a);
  const rgbB = hslTokenToRgb(b);
  if (!rgbA || !rgbB) return null;
  const luminance = (rgb: [number, number, number]): number => {
    const [r, g, bl] = rgb.map((channel) => {
      const v = channel / 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const lA = luminance(rgbA);
  const lB = luminance(rgbB);
  const ratio = (Math.max(lA, lB) + 0.05) / (Math.min(lA, lB) + 0.05);
  return Math.round(ratio * 100) / 100;
}

export type ResolvedBrand = {
  name: string; shortName: string; mark: string; slogan: string;
  tagline: string; description: string; logoPath: string | null;
};

/**
 * Overrides on top of the compiled brand. An absent or invalid value falls
 * back — never to an empty string, which would blank the product's name.
 */
export function resolveBrand(overrides: Record<string, string> | undefined): ResolvedBrand {
  /**
   * ⚠️  NORMALISED FIRST, AND A WHITESPACE-ONLY VALUE COUNTS AS ABSENT.
   *
   *     Caught by `never resolves the name to an empty string`, not by
   *     reading the code. `"   "` is TRUTHY, so it passed the "is this key
   *     set?" test; `validateBrandingValue` then reported it valid, because a
   *     blank value legitimately means "clear this key"; and the result was
   *     `"".trim()` — an empty product name in the header, which is the exact
   *     unbranded-page failure the fallbacks exist to prevent.
   *
   *     Collapsing blanks to absent HERE fixes it once, for every key, and
   *     for the `overrides["brand.name"]` presence checks further down, which
   *     had the same hole: `initials("")` returns the hardcoded `"LR"`.
   */
  const set = new Map<string, string>();
  for (const [key, raw] of Object.entries(overrides ?? {})) {
    const trimmed = (raw ?? "").trim();
    if (trimmed !== "" && validateBrandingValue(key, trimmed).ok) set.set(key, trimmed);
  }

  const pick = (key: string, fallback: string): string => set.get(key) ?? fallback;

  const name = pick("brand.name", brand.name);
  const renamed = set.has("brand.name");

  return {
    name,
    // Short name follows the name when only the name was changed, otherwise
    // renaming the product leaves the old short name on the app icon.
    shortName: pick("brand.shortName", renamed ? name : brand.shortName),
    // Likewise the lettermark: it is derived, so it must be derived from the
    // OVERRIDDEN name. "LearnRelay" -> "LR" is wrong once the brand is "Vidya".
    // `brandInitials` is the ONE implementation — see the warning on it in
    // brand.ts for what having two of them cost.
    mark: renamed ? brandInitials(name) : brand.mark,
    slogan: pick("brand.slogan", brand.slogan),
    tagline: pick("brand.tagline", brand.tagline),
    description: pick("brand.description", brand.description),
    logoPath: set.get("brand.logoPath") ?? null,
  };
}

/**
 * The `<style>` body, or "" when nothing is overridden.
 *
 * ⚠️  SCOPED TO `:root:not(.dark)`, WHICH IS THE WHOLE REASON THIS IS A
 *     FUNCTION AND NOT A TEMPLATE LITERAL AT THE CALL SITE.
 *
 *     `globals.css` says, in its own words, "DARK IS A REAL THEME, NOT AN
 *     INVERSION" — the dark palette has hand-chosen lightness values that
 *     hold their contrast ratios. `.dark` and `:root` have EQUAL specificity
 *     and both match `<html>` in dark mode, so a plain `:root{…}` block
 *     injected after the stylesheet would WIN on source order and overwrite
 *     the dark palette with light values. A light background token would then
 *     land under light foreground text: white on white.
 *
 *     So an override applies to light mode only, and the admin screen says so
 *     rather than leaving an operator to discover it. Editing both palettes
 *     needs a second set of keys and was declined as unnecessary for now.
 *
 * ⚠️  RE-VALIDATED HERE EVEN THOUGH POSTGRES ALREADY DID.
 *
 *     Two gates, because this one is worth two: a row predating a tightened
 *     constraint, a hand-written `insert` by a DBA, or a future key added
 *     without its validation would all arrive here having never met the
 *     current rule. Anything that fails is dropped, not escaped — there is no
 *     legitimate value that needs escaping.
 */
export function themeStyleCss(overrides: Record<string, string> | undefined): string {
  if (!overrides) return "";
  const declarations: string[] = [];
  for (const spec of BRANDING_KEYS) {
    if (spec.kind !== "theme") continue;
    const raw = overrides[spec.key];
    if (!raw || !validateBrandingValue(spec.key, raw).ok) continue;
    const token = spec.key.slice("theme.".length);
    declarations.push(`--${token}:${raw.trim()}`);
  }
  if (declarations.length === 0) return "";

  /**
   * `--ring` follows `--primary`. The focus ring is a token of its own in
   * globals.css, so an overridden primary would leave focus rings in the old
   * brand colour — and a focus ring that no longer relates to the buttons it
   * outlines reads as a rendering bug. Accessibility is a requirement here,
   * not polish, so the ring is kept in step deliberately.
   */
  const primary = overrides["theme.primary"];
  if (primary && validateBrandingValue("theme.primary", primary).ok) {
    declarations.push(`--ring:${primary.trim()}`);
    // Brand-as-text (`text-primary`) follows a rebrand too. The compiled
    // default splits fill and text shades; an operator's single colour is
    // used for both, which is what they chose.
    declarations.push(`--primary-text:${primary.trim()}`);
  }

  /**
   * ⚠️  DARK MODE NOW FOLLOWS THE BRAND, BY HUE ONLY.
   *
   *     This used to emit light overrides and stop, leaving dark mode on the
   *     compiled indigo — so an operator rebranded the product to green and
   *     every dark-mode learner still saw indigo buttons. An external review
   *     put it as "runtime branding does not fully harmonise dark mode",
   *     which was fair: it was a deliberate limitation, not an oversight, but
   *     a limitation is still a gap.
   *
   *     The naive fix — reuse the light values under `.dark` — is the thing
   *     `globals.css` explicitly warns against: a light background token on a
   *     dark page is white-on-white, and the hand-tuned dark lightness values
   *     exist precisely to hold their contrast ratios.
   *
   *     So only HUE and SATURATION carry over; LIGHTNESS stays whatever the
   *     dark theme chose. A green brand becomes the dark theme's green at the
   *     dark theme's lightness. The palette stays legible by construction,
   *     because the number that governs legibility is never taken from the
   *     override.
   */
  const darkDeclarations: string[] = [];
  for (const spec of BRANDING_KEYS) {
    if (spec.kind !== "theme") continue;
    const raw = overrides[spec.key];
    if (!raw || !validateBrandingValue(spec.key, raw).ok) continue;

    const darkDefault = THEME_DARK_DEFAULTS[spec.key];
    if (!darkDefault) continue;

    const [h, s] = raw.trim().split(" ");
    const l = darkDefault.split(" ")[2];
    const token = spec.key.slice("theme.".length);
    const value = `${h} ${s} ${l}`;
    // Belt and braces: the recombined triple goes through the same gate as
    // everything else before it reaches a <style> element.
    if (!validateBrandingValue(spec.key, value).ok) continue;
    darkDeclarations.push(`--${token}:${value}`);
    if (spec.key === "theme.primary") {
      darkDeclarations.push(`--ring:${value}`);
      darkDeclarations.push(`--primary-text:${value}`);
    }
  }

  const light = `:root:not(.dark){${declarations.join(";")}}`;
  return darkDeclarations.length
    ? `${light}.dark{${darkDeclarations.join(";")}}`
    : light;
}
