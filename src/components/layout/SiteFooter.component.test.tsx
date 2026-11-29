/**
 * 284 — the legal pages are linked from EVERY footer variant.
 *
 * The full footer (signed out, desktop) and the compact bar (signed in, or
 * on a sign-in screen — the only footer a phone user then sees) must both
 * carry Terms, Refund policy, Contact and Privacy, whatever the flags say.
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ pathname: "/" }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) =>
    React.createElement("a", { href, ...props }, children),
}));
vi.mock("@/components/branding/BrandIdentity", () => ({ default: () => React.createElement("span", null, "Brand") }));
vi.mock("@/components/branding/BrandingProvider", () => ({
  useBrand: () => ({ name: "AimRally", slogan: "", description: "A description." }),
}));
vi.mock("@/components/terminology/TerminologyProvider", async () => {
  const { terms } = await import("@/config/terminology");
  return { useTerms: () => terms };
});

import SiteFooter from "./SiteFooter";

const ALL_OFF = {
  advisoryEnabled: false, vocationalEnabled: false, trustEnabled: false, circlesEnabled: false,
  credentialsEnabled: false, cohortsEnabled: false, degraded: false,
};

/** Every footer link, split into the compact bar (`sm:hidden`) and the full footer. */
function variants(html: string): { compact: string[]; full: string[] } {
  const compactStart = html.indexOf("sm:hidden");
  const navStart = html.indexOf('aria-label="Footer"');
  const hrefs = (s: string) => [...s.matchAll(/<a\b[^>]*href="([^"]*)"/g)].map((m) => m[1]!);
  return {
    compact: compactStart >= 0 && compactStart < navStart ? hrefs(html.slice(compactStart, navStart)) : [],
    full: hrefs(html.slice(navStart)),
  };
}

const LEGAL = ["/terms", "/refund-policy", "/contact", "/privacy"];

describe("284 — SiteFooter links the legal pages in every variant", () => {
  it("the full footer, signed out, with every optional feature off", () => {
    nav.pathname = "/";
    const { compact, full } = variants(renderToStaticMarkup(<SiteFooter {...ALL_OFF} />));
    expect(compact).toEqual([]);
    for (const href of LEGAL) expect(full).toContain(href);
  });

  it("the compact bar AND the full footer behind it, signed in", () => {
    nav.pathname = "/orders";
    const { compact, full } = variants(renderToStaticMarkup(<SiteFooter {...ALL_OFF} signedIn />));
    for (const href of LEGAL) {
      expect(compact).toContain(href);
      expect(full).toContain(href);
    }
  });

  it("the compact bar on a sign-in screen", () => {
    nav.pathname = "/login";
    const { compact } = variants(renderToStaticMarkup(<SiteFooter {...ALL_OFF} />));
    for (const href of LEGAL) expect(compact).toContain(href);
  });

  it("labels them in words, not codes", () => {
    nav.pathname = "/";
    const html = renderToStaticMarkup(<SiteFooter {...ALL_OFF} />);
    for (const label of ["Terms of use", "Refund policy", "Contact us", "Privacy and data rights"]) {
      expect(html).toContain(label);
    }
  });
});
