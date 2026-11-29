/**
 * The runtime branding validator, resolver and CSS emitter.
 *
 * Two of these tests read OTHER files off disk — `177_runtime_branding_and_theme.sql`
 * and `globals.css` — rather than asserting against constants copied into this
 * file. That is the point: the risk here is not that the regex is wrong today,
 * it is that somebody tightens the SQL CHECK or repaints `globals.css` and the
 * TypeScript copy silently keeps the old rule. A test that duplicates the
 * constant cannot see that happen.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  BRANDING_KEYS, LOGO_PATH_RE, THEME_DEFAULTS, THEME_DARK_DEFAULTS, THEME_TOKEN_RE,
  contrastRatio, hslTokenToRgb, resolveBrand, themeStyleCss, validateBrandingValue,
} from "./runtime";
import { brand } from "@/config/brand";

const root = process.cwd();
const sql = readFileSync(join(root, "supabase/migrations/177_runtime_branding_and_theme.sql"), "utf8");
const css = readFileSync(join(root, "src/app/globals.css"), "utf8");

describe("the TypeScript rules match migration 177", () => {
  it("uses the same theme-token pattern as the CHECK constraint", () => {
    // The SQL is a POSIX regex in single quotes; the TS one is a JS literal.
    // Compare the pattern text, which is identical between the two dialects
    // for something this simple.
    const inSql = /value\s*~\s*'(\^\[0-9\]\{1,3\}[^']+)'/.exec(sql);
    expect(inSql, "could not find the theme pattern in 177").not.toBeNull();
    expect(inSql![1]).toBe(THEME_TOKEN_RE.source);
  });

  it("uses the same logo-path pattern as the CHECK constraint", () => {
    const inSql = /value\s*~\s*'(\^\[A-Za-z0-9\]\[[^']+)'/.exec(sql);
    expect(inSql, "could not find the logo-path pattern in 177").not.toBeNull();
    expect(inSql![1]).toBe(LOGO_PATH_RE.source);
  });

  it("declares exactly the keys the CHECK constraint allows", () => {
    const block = /constraint runtime_branding_key_check check \(key in \(([\s\S]*?)\)\)/.exec(sql);
    expect(block, "could not find the key list in 177").not.toBeNull();
    const sqlKeys = [...block![1]!.matchAll(/'([^']+)'/g)].map((m) => m[1]!).sort();
    expect(BRANDING_KEYS.map((s) => s.key).sort()).toEqual(sqlKeys);
  });

  it("agrees with the SQL on the 40-character limit for names", () => {
    expect(sql).toMatch(/length\(trim\(value\)\) between 2 and 40/);
    expect(validateBrandingValue("brand.name", "x".repeat(41)).ok).toBe(false);
    expect(validateBrandingValue("brand.name", "x".repeat(40)).ok).toBe(true);
    expect(validateBrandingValue("brand.description", "x".repeat(300)).ok).toBe(true);
    expect(validateBrandingValue("brand.description", "x".repeat(301)).ok).toBe(false);
  });
});

describe("the theme defaults match globals.css", () => {
  it.each(Object.entries(THEME_DEFAULTS))("%s is still what :root declares", (key, expected) => {
    const token = key.slice("theme.".length);
    /**
     * Take the FIRST declaration, which is `:root`. `.dark` redeclares every
     * one of these further down the file, and matching that instead would make
     * the admin console advertise dark-mode values as the light defaults.
     */
    const found = new RegExp(`--${token}:\\s*([^;]+);`).exec(css);
    expect(found, `--${token} not found in globals.css`).not.toBeNull();
    expect(found![1]!.trim()).toBe(expected);
  });

  it("takes them from :root and not from .dark", () => {
    const darkAt = css.indexOf(".dark {");
    const primaryAt = css.indexOf("--primary:");
    expect(darkAt).toBeGreaterThan(-1);
    expect(primaryAt).toBeLessThan(darkAt);
  });
});

describe("the dark defaults match the .dark block in globals.css", () => {
  /** Everything after `.dark {` — so a `:root` value can never satisfy this. */
  const darkBlock = css.slice(css.indexOf(".dark {"));

  it.each(Object.entries(THEME_DARK_DEFAULTS))("%s is still what .dark declares", (key, expected) => {
    const token = key.slice("theme.".length);
    const found = new RegExp(`--${token}:\\s*([^;]+);`).exec(darkBlock);
    expect(found, `--${token} not found in the .dark block`).not.toBeNull();
    expect(found![1]!.trim()).toBe(expected);
  });

  it("is genuinely different from the light palette, or the split is pointless", () => {
    // If these ever coincide, the hue-only carry-over below is doing nothing
    // and somebody has flattened dark mode into an inversion.
    expect(THEME_DARK_DEFAULTS["theme.background"]).not.toBe(THEME_DEFAULTS["theme.background"]);
    expect(THEME_DARK_DEFAULTS["theme.primary"]).not.toBe(THEME_DEFAULTS["theme.primary"]);
  });
});

describe("a rebrand reaches dark mode without destroying it", () => {
  const out = themeStyleCss({ "theme.primary": "120 50% 40%", "theme.background": "0 0% 100%" });

  it("emits a .dark block as well as the light one", () => {
    expect(out).toContain(":root:not(.dark){");
    expect(out).toContain(".dark{");
  });

  it("carries the brand HUE into dark mode", () => {
    // 120 is the new green. Dark mode must not stay indigo.
    expect(out).toMatch(/\.dark\{[^}]*--primary:120 50%/);
  });

  it("keeps the DARK lightness, never the light one", () => {
    /**
     * The failure this prevents: `--background:0 0% 100%` under `.dark`,
     * i.e. a white page with the dark theme's near-white text on it.
     */
    expect(out).toMatch(/\.dark\{[^}]*--background:0 0% 8%/);
    expect(out).not.toMatch(/\.dark\{[^}]*--background:0 0% 100%/);
    expect(out).toMatch(/\.dark\{[^}]*--primary:120 50% 72%/);
  });

  it("keeps the dark focus ring in step with the dark primary", () => {
    expect(out).toMatch(/\.dark\{[^}]*--ring:120 50% 72%/);
  });

  it("leaves dark mode alone when only wording changed", () => {
    expect(themeStyleCss({ "brand.name": "Vidya" })).toBe("");
  });

  it("still refuses an injection attempt in the dark path", () => {
    expect(themeStyleCss({ "theme.primary": "0 0% 0%}</style><script>x()</script>" })).toBe("");
  });

  it("the dark background stays readable against the dark foreground", () => {
    // The point of keeping dark lightness: contrast must survive a rebrand.
    const bg = "0 0% 8%";       // hue carried, dark L kept
    const fg = THEME_DARK_DEFAULTS["theme.foreground"]!;
    const ratio = contrastRatio(bg, fg);
    expect(ratio).not.toBeNull();
    expect(ratio!).toBeGreaterThanOrEqual(4.5);
  });
});

describe("validation", () => {
  it("accepts a well-formed triple and refuses everything else", () => {
    expect(validateBrandingValue("theme.primary", "245 63% 54%").ok).toBe(true);
    expect(validateBrandingValue("theme.primary", "0 0% 0%").ok).toBe(true);
    for (const bad of [
      "#4f46e5", "rgb(79,70,229)", "245 63 54", "245,63%,54%", "245 63% 54",
      "red", "245 63% 54%;", "  245 63% 54%  x",
    ]) {
      expect(validateBrandingValue("theme.primary", bad).ok, bad).toBe(false);
    }
  });

  it("refuses an out-of-range channel that the pattern alone would allow", () => {
    // The regex permits three digits, so this is the gap it leaves.
    expect(THEME_TOKEN_RE.test("999 999% 999%")).toBe(true);
    const verdict = validateBrandingValue("theme.primary", "999 999% 999%");
    expect(verdict.ok).toBe(false);
    expect(verdict.ok === false && verdict.code).toBe("THEME_OUT_OF_RANGE");
  });

  it("cannot be used to break out of the style element", () => {
    for (const attack of [
      "0 0% 0%}</style><script>alert(1)</script>",
      "0 0% 0%; background:url(https://evil.test/x)",
      "0 0% 0%}body{display:none",
      "expression(alert(1))",
      "0 0% 0%/*",
    ]) {
      expect(validateBrandingValue("theme.primary", attack).ok, attack).toBe(false);
      // And the emitter drops it even if it somehow reached the row.
      expect(themeStyleCss({ "theme.primary": attack })).toBe("");
    }
  });

  it("refuses a URL or a traversal in the logo path", () => {
    expect(validateBrandingValue("brand.logoPath", "branding/logo.svg").ok).toBe(true);
    for (const bad of [
      "https://evil.test/logo.svg", "//evil.test/logo.svg", "../../etc/passwd",
      "branding/../../secret.png", "/absolute/logo.svg", "data:image/svg+xml;base64,AAA",
    ]) {
      expect(validateBrandingValue("brand.logoPath", bad).ok, bad).toBe(false);
    }
  });

  it("treats an empty value as 'clear this key', not as invalid", () => {
    expect(validateBrandingValue("brand.name", "").ok).toBe(true);
    expect(validateBrandingValue("brand.name", null).ok).toBe(true);
    expect(validateBrandingValue("theme.primary", "   ").ok).toBe(true);
  });

  it("refuses a key that is not in the allowlist", () => {
    const verdict = validateBrandingValue("theme.evil", "0 0% 0%");
    expect(verdict.ok === false && verdict.code).toBe("UNKNOWN_KEY");
  });
});

describe("resolveBrand", () => {
  it("falls back to the compiled brand when nothing is overridden", () => {
    expect(resolveBrand(undefined).name).toBe(brand.name);
    expect(resolveBrand({}).name).toBe(brand.name);
  });

  it("never resolves the name to an empty string", () => {
    // The failure this guards is an unbranded page, which is worse than a
    // stale brand — see the CLOSED value in flags.ts.
    for (const overrides of [{ "brand.name": "" }, { "brand.name": "   " }, { "brand.name": "x" }]) {
      expect(resolveBrand(overrides).name).toBe(brand.name);
    }
  });

  it("derives the lettermark from the OVERRIDDEN name", () => {
    // "LearnRelay" -> "LR" is wrong the moment the brand becomes something
    // else, and the mark is what sits in the header tile.
    expect(resolveBrand({ "brand.name": "Vidya Setu" }).mark).toBe("VS");
    expect(resolveBrand({ "brand.name": "Padho" }).mark).toBe("PA");
    // Untouched name keeps the compiled mark, including a hand-set one.
    expect(resolveBrand({}).mark).toBe(brand.mark);
  });

  /**
   * ⚠️  THIS FAILED UNTIL `brandInitials` BECAME THE ONLY IMPLEMENTATION.
   *
   *     This file passed throughout, because every case above uses a name
   *     with a real separator or a single word. `runtime.ts` had a PRIVATE
   *     second copy of `initials()` — the pre-fix version, splitting on
   *     non-letters only — so a CamelCase RUNTIME rename resolved
   *     "AimRally" to "AI": the two letters brand.ts has a 20-line warning
   *     about, on a product whose identity is under review precisely
   *     because reviewers keep asking whether it was AI-generated.
   *
   *     The compiled path was always right, which is why nothing caught
   *     it: the bug lived only on the path an operator takes.
   */
  it("splits CamelCase in a runtime rename too, not just the compiled name", () => {
    expect(resolveBrand({ "brand.name": "AimRally" }).mark).toBe("AR");
    expect(resolveBrand({ "brand.name": "LearnRelay" }).mark).toBe("LR");
    expect(resolveBrand({ "brand.name": "VidyaSetu" }).mark).toBe("VS");
  });

  it("carries the new name into shortName unless shortName was set too", () => {
    expect(resolveBrand({ "brand.name": "Vidya Setu" }).shortName).toBe("Vidya Setu");
    expect(resolveBrand({ "brand.name": "Vidya Setu", "brand.shortName": "Vidya" }).shortName).toBe("Vidya");
  });

  it("ignores an invalid stored value rather than rendering it", () => {
    expect(resolveBrand({ "brand.logoPath": "https://evil.test/x.svg" }).logoPath).toBeNull();
    expect(resolveBrand({ "brand.name": "x".repeat(99) }).name).toBe(brand.name);
  });
});

describe("themeStyleCss", () => {
  it("emits nothing when nothing is overridden", () => {
    expect(themeStyleCss(undefined)).toBe("");
    expect(themeStyleCss({})).toBe("");
    expect(themeStyleCss({ "brand.name": "Vidya" })).toBe("");
  });

  it("scopes to :root:not(.dark) so the dark palette survives", () => {
    /**
     * `.dark` and `:root` have EQUAL specificity and both match <html> in dark
     * mode, so a plain `:root{…}` injected after the stylesheet would win on
     * source order and overwrite the dark palette with light values.
     */
    const out = themeStyleCss({ "theme.background": "0 0% 100%" });
    expect(out).toContain(":root:not(.dark)");
    expect(out).not.toMatch(/^:root\{/);
  });

  it("keeps the focus ring in step with the primary colour", () => {
    const out = themeStyleCss({ "theme.primary": "120 50% 40%" });
    expect(out).toContain("--primary:120 50% 40%");
    expect(out).toContain("--ring:120 50% 40%");
  });

  it("keeps brand-as-text in step with the primary, in both palettes", () => {
    // `text-primary` reads `--primary-text` (8 Oct). A rebrand that left it
    // on the compiled indigo would give green buttons and indigo links.
    const out = themeStyleCss({ "theme.primary": "120 50% 40%" });
    expect(out).toMatch(/:root:not\(\.dark\)\{[^}]*--primary-text:120 50% 40%/);
    expect(out).toMatch(/\.dark\{[^}]*--primary-text:120 50% 72%/);
  });

  it("emits only the keys that were set, in both palettes", () => {
    /**
     * Updated when dark-mode branding landed. Previously this asserted the
     * light block ALONE was the whole output; a `.dark` block is now correct
     * and expected, so the assertion states both exactly rather than
     * loosening to `toContain` — an exact string is what catches a stray
     * token leaking into the palette.
     *
     * Accent keeps its own hue and saturation (10, 20%) and takes the DARK
     * theme's lightness (24%), never the 30% that was set for light.
     */
    const out = themeStyleCss({ "theme.accent": "10 20% 30%" });
    expect(out).toBe(
      ":root:not(.dark){--accent:10 20% 30%}" +
      ".dark{--accent:10 20% 24%}"
    );
  });
});

describe("contrast", () => {
  it("converts the token to rgb", () => {
    expect(hslTokenToRgb("0 0% 100%")).toEqual([255, 255, 255]);
    expect(hslTokenToRgb("0 0% 0%")).toEqual([0, 0, 0]);
    expect(hslTokenToRgb("0 100% 50%")).toEqual([255, 0, 0]);
    expect(hslTokenToRgb("120 100% 50%")).toEqual([0, 255, 0]);
    expect(hslTokenToRgb("240 100% 50%")).toEqual([0, 0, 255]);
    expect(hslTokenToRgb("not a token")).toBeNull();
  });

  it("scores black on white at 21:1 and white on white at 1:1", () => {
    expect(contrastRatio("0 0% 100%", "0 0% 0%")).toBe(21);
    expect(contrastRatio("0 0% 100%", "0 0% 100%")).toBe(1);
  });

  it("passes the shipped defaults, which is the case that must not regress", () => {
    const ratio = contrastRatio(THEME_DEFAULTS["theme.background"]!, THEME_DEFAULTS["theme.foreground"]!);
    expect(ratio).not.toBeNull();
    expect(ratio!).toBeGreaterThanOrEqual(4.5);
  });

  it("flags the white-on-white palette an operator could type", () => {
    expect(contrastRatio("0 0% 100%", "0 0% 96%")!).toBeLessThan(4.5);
  });
});

describe("the hex conversion the PWA manifest depends on", () => {
  /**
   * `manifest.ts` needs `theme_color` and `background_color` as hex, because
   * the manifest spec has no HSL. Left hardcoded, an admin who sets a green
   * brand would get a green product with an indigo splash screen and an
   * indigo Android task-switcher bar.
   */
  const hex = (token: string): string | null => {
    const rgb = hslTokenToRgb(token);
    return rgb ? `#${rgb.map((c) => c.toString(16).padStart(2, "0")).join("")}` : null;
  };

  it("pads single-digit channels, so the string is always seven characters", () => {
    // `8` instead of `08` yields `#8f8f8f`-style garbage that browsers drop.
    for (const token of ["0 0% 0%", "0 0% 100%", "240 100% 50%", "0 0% 3%", "120 100% 25%"]) {
      const out = hex(token);
      expect(out, token).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it("converts the shipped defaults to the colours they already are", () => {
    /*
     * ⚠️  `#f8f8fb`, THE NEAR-WHITE CANVAS. (It was `#f8f8fc` before that,
     *     and briefly `#ffffff` on 3 Oct 2026 while pure white was tried and
     *     reverted; this value has moved with the canvas every time, which
     *     is the point of the assertion.)
     *
     *     This is the PWA manifest's `background_color`, so it is the
     *     colour of the SPLASH SCREEN before the app paints. Leaving it at
     *     one colour while `:root` is another would make every installed
     *     launch flash one and then settle onto the other — small, and
     *     exactly the kind of seam that reads as cheap.
     *
     *     The assertion tracks `THEME_DEFAULTS` deliberately: its job is
     *     "the shipped default converts to the colour it actually is", so
     *     it must move when the default moves, not pin an old value.
     */
    // `#e7e8f4` since 9 Oct 2026: the lavender canvas (`235 37% 93%`), cards 1.218:1.
    expect(hex(THEME_DEFAULTS["theme.background"]!)).toBe("#e7e8f4");
  });

  /**
   * ⚠️  THE MANIFEST'S FALLBACK LITERALS WERE THE LAST UNGUARDED LINK IN THE
   *     COLOUR CHAIN.
   *
   *     `globals.css → THEME_DEFAULTS` is asserted above, and `manifest.ts`
   *     derives `theme_color`/`background_color` from `THEME_DEFAULTS`, so
   *     that part cannot drift. But the conversion has hardcoded fallbacks
   *     for the case where the HSL token will not parse:
   *
   *         background_color: hex(background, "#f8fafc")
   *         theme_color:      hex(primary,    "#4338ca")
   *
   *     `#4338ca` is the OLD indigo primary and `#f8fafc` is not the new
   *     canvas. They are unreachable while the tokens parse — and that is
   *     exactly why they rot unnoticed. The day a malformed brand value
   *     reaches them, the installed app opens on last season's colours and
   *     nothing in the suite objects.
   *
   *     Asserting they equal the CURRENT defaults costs nothing and makes
   *     the fallback a true fallback rather than a fossil.
   */
  it("the PWA manifest's hardcoded fallbacks still match the shipped theme", () => {
    const manifest = readFileSync(join(process.cwd(), "src/app/manifest.ts"), "utf8");
    const bgFallback = /hex\(\s*background\s*,\s*"(#[0-9a-f]{6})"\s*\)/i.exec(manifest);
    const fgFallback = /hex\(\s*primary\s*,\s*"(#[0-9a-f]{6})"\s*\)/i.exec(manifest);

    // Non-vacuity: a renamed variable must fail loudly, not silently pass.
    expect(bgFallback, "could not find the background_color fallback in manifest.ts").not.toBeNull();
    expect(fgFallback, "could not find the theme_color fallback in manifest.ts").not.toBeNull();

    expect(bgFallback![1]!.toLowerCase()).toBe(hex(THEME_DEFAULTS["theme.background"]!));
    expect(fgFallback![1]!.toLowerCase()).toBe(hex(THEME_DEFAULTS["theme.primary"]!));
    expect(hex("0 0% 0%")).toBe("#000000");
    expect(hex("240 100% 50%")).toBe("#0000ff");
  });

  it("returns null for an unparseable token so the caller can fall back", () => {
    expect(hex("not a colour")).toBeNull();
    expect(hex("#4338ca")).toBeNull();
  });
});
