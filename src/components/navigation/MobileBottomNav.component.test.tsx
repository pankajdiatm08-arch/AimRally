/**
 * 232 — the mobile bottom navigation, actually rendered.
 *
 * The rules live in `bottomNav.ts` and are tested there; this proves the
 * component wires them up — the four links, the one `aria-current`, the
 * breakpoint, the spacer — and does not throw on first render (the 065
 * shape: a throw during server render while HTTP stays 200). The browser
 * half, including hiding while a field has focus, is
 * `npm run probe:mobile-bottom-nav`.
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

import MobileBottomNav from "./MobileBottomNav";

function render(pathname: string): string {
  nav.pathname = pathname;
  return renderToStaticMarkup(<MobileBottomNav />);
}

/** Every link in the bar: its href, whether it is current, and its label. */
function links(html: string): Array<{ href: string; current: boolean; label: string }> {
  return [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)].map((m) => ({
    href: /href="([^"]*)"/.exec(m[1]!)?.[1] ?? "",
    current: /aria-current="page"/.test(m[1]!),
    label: m[2]!.replace(/<[^>]+>/g, "").trim(),
  }));
}

describe("232 — MobileBottomNav renders", () => {
  it("four links, to the header's destinations, each with a visible label", () => {
    const html = render("/discover");
    expect(links(html).map(({ href, label }) => [href, label])).toEqual([
      ["/", "Home"],
      ["/discover", "Discover"],
      ["/search", "Search"],
      ["/progress", "Your learning"],
    ]);
  });

  it("is a labelled navigation landmark that is not the header's \"Primary\"", () => {
    const html = render("/");
    expect(html).toMatch(/<nav\b[^>]*aria-label="Quick links"/);
    expect(html).not.toContain('aria-label="Primary"');
  });

  it("marks only the matching link as the current page", () => {
    for (const [pathname, expected] of [
      ["/discover", "/discover"],
      ["/discover/bpsc", "/discover"],
      ["/search", "/search"],
      ["/progress", "/progress"],
      ["/progress/certificates", "/progress"],
    ] as const) {
      const current = links(render(pathname)).filter((l) => l.current).map((l) => l.href);
      expect(current, pathname).toEqual([expected]);
    }
  });

  it("`/` is current only on an exact match", () => {
    expect(links(render("/")).filter((l) => l.current).map((l) => l.href)).toEqual(["/"]);
    for (const pathname of ["/sessions/abc", "/mentor", "/settings/profile"]) {
      expect(links(render(pathname)).filter((l) => l.current), pathname).toEqual([]);
    }
  });

  it("the current link is the primary colour and the others are not", () => {
    const html = render("/search");
    const anchors = [...html.matchAll(/<a\b([^>]*)>/g)].map((m) => m[1]!);
    for (const attrs of anchors) {
      const isCurrent = attrs.includes('aria-current="page"');
      expect(/\btext-primary\b/.test(attrs), attrs).toBe(isCurrent);
    }
  });

  it("is a phone-only bar: `sm:hidden`, fixed to the bottom, below dialogs and toasts", () => {
    const html = render("/");
    const navTag = /<nav\b[^>]*>/.exec(html)?.[0] ?? "";
    for (const cls of ["sm:hidden", "fixed", "bottom-0", "z-30", "pb-[env(safe-area-inset-bottom)]", "print:hidden"]) {
      expect(navTag.split(/["\s]/), cls).toContain(cls);
    }
    // Tokens only — no palette classes.
    expect(html).not.toMatch(/\b(?:bg|text|border)-(?:slate|gray|zinc|neutral|indigo|violet|blue|purple)-\d/);
  });

  it("brings its own spacer, hidden from `sm` up and from assistive technology", () => {
    const html = render("/");
    const spacer = /<div\b[^>]*data-testid="mobile-bottom-nav-spacer"[^>]*>/.exec(html)?.[0] ?? "";
    expect(spacer).toContain('aria-hidden="true"');
    expect(spacer.split(/["\s]/)).toContain("sm:hidden");
    // Rendered BEFORE the bar, so it is the in-flow element the layout mounts last.
    expect(html.indexOf("mobile-bottom-nav-spacer")).toBeLessThan(html.indexOf("<nav"));
  });

  it("every target is at least 44px, every icon is hidden from screen readers, and focus is visible", () => {
    const html = render("/");
    const anchors = [...html.matchAll(/<a\b([^>]*)>/g)].map((m) => m[1]!);
    expect(anchors).toHaveLength(4);
    for (const attrs of anchors) {
      expect(attrs).toContain("min-h-[2.75rem]");
      expect(attrs).toContain("focus-visible:ring-2");
    }
    const svgs = [...html.matchAll(/<svg\b([^>]*)>/g)].map((m) => m[1]!);
    expect(svgs).toHaveLength(4);
    for (const attrs of svgs) expect(attrs).toContain('aria-hidden="true"');
  });

  it("is shown on first render — it hides only once a field actually has focus", () => {
    expect(render("/search")).not.toMatch(/<nav\b[^>]*\bhidden=""/);
  });
});
