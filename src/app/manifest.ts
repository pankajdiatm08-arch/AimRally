import type { MetadataRoute } from "next";
import { getConfig } from "@/lib/config/flags";
import { resolveBrand, THEME_DEFAULTS, hslTokenToRgb } from "@/lib/branding/runtime";

/**
 * ⚠️  DECLARED DYNAMIC, OR THE BUILD TRIES TO PRERENDER IT AND LOGS A SCARY
 *     FAILURE THAT IS NOT ONE.
 *
 *     Reading runtime branding means `getConfig()`, which reads cookies, so
 *     Next cannot render this at build time. Without this line it tries
 *     anyway, throws `Dynamic server usage`, and `getConfig()`'s fail-closed
 *     path catches it and prints "[flags] store unreachable - failing
 *     closed" into the build log. The build still succeeds — but a build log
 *     containing an apparent store outage is exactly the noise a real
 *     problem hides behind.
 *
 *     `sitemap.ts` already does this, for the same reason.
 */
export const dynamic = "force-dynamic";

/**
 * The PWA manifest — the installed app's name, icon and splash colours.
 *
 * ⚠️  ASYNC NOW, BECAUSE AN INSTALLED APP CANNOT BE REBRANDED BY A REDEPLOY.
 *
 *     This was a pure function of the COMPILED brand, so after a runtime
 *     rename (177) the header said the new name and the home-screen icon kept
 *     the old one — and unlike a page, an installed app does not pick up a
 *     change on the next navigation. Whoever installed it keeps the stale name
 *     until they reinstall.
 *
 *     `src/middleware.ts` excludes `/manifest.webmanifest` from the middleware
 *     matcher on the stated grounds that it "is a pure function of `brand`".
 *     That is no longer true, and it does not matter: the exclusion is about
 *     session refresh and idle timeout, neither of which this route needs.
 *
 * ⚠️  `theme_color` IS DERIVED FROM THE THEME TOKEN, NOT HARDCODED.
 *
 *     It was `#4338ca` — indigo, matching the compiled palette. Left alone, an
 *     admin who sets a green brand would get a green product with an indigo
 *     splash screen and an indigo Android task-switcher bar. The manifest
 *     needs hex, so the HSL token is converted here.
 */
export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const { branding } = await getConfig();
  const active = resolveBrand(branding);

  const hex = (token: string, fallback: string): string => {
    const rgb = hslTokenToRgb(token);
    if (!rgb) return fallback;
    return `#${rgb.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
  };

  const primary = branding["theme.primary"] ?? THEME_DEFAULTS["theme.primary"]!;
  const background = branding["theme.background"] ?? THEME_DEFAULTS["theme.background"]!;

  return {
    name: active.name,
    short_name: active.shortName,
    description: active.description,
    start_url: "/",
    scope: "/",
    display: "standalone",
    /*
     * ⚠️  THE FALLBACKS TRACK `THEME_DEFAULTS` AND ARE ASSERTED IN
     *     `branding/runtime.test.ts`.
     *
     *     They are only reached when an HSL token will not parse, which is
     *     why they had quietly rotted: `#f8fafc` was a near-miss for the
     *     canvas and `#4338ca` was the PREVIOUS indigo primary. Unreachable
     *     today, and the wrong colours the first time a malformed brand
     *     value makes them reachable — on the splash screen, which is the
     *     first thing an installed app shows.
     */
    // The exact hex `235 37% 93%` computes to. A stale fallback here paints
    // the PWA splash in the OLD colour, so an installed app flashes a
    // different background from the site it opens.
    background_color: hex(background, "#e7e8f4"),
    // The exact hex `231 56% 25%` computes to (the deep indigo, 8 Oct);
    // the test compares byte-for-byte.
    theme_color: hex(primary, "#1c2763"),
    icons: [
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "maskable" },
    ],
  };
}
