/**
 * 232 — who gets the mobile bottom navigation, which link is "here", and
 * what counts as typing. Pure rules; `MobileBottomNav.component.test.tsx`
 * renders the bar and `npm run probe:mobile-bottom-nav` drives it in a
 * browser.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  MOBILE_BOTTOM_NAV_LINKS, bottomNavSuppressedOn, isBottomNavLinkActive, isTextEntryTarget, showMobileBottomNav,
} from "./bottomNav";

describe("232 — screens to finish, not leave, draw no bar", () => {
  it("hides in a live or immersive class, at checkout, on a pay link and in an exam", () => {
    for (const p of ["/sessions/abc/live", "/sessions/abc/immersive", "/sessions/abc/checkout", "/series/x/checkout",
      "/pay/tok", "/exam/tok", "/assessments/attempts/a1"]) {
      expect(bottomNavSuppressedOn(p), p).toBe(true);
    }
  });
  it("is not drawn in a partner's or staff area, whatever the active role (owner, 9 Oct)", () => {
    for (const p of ["/mentor", "/mentor/local-opportunities", "/mentor/earnings", "/admin/flags", "/sessions/abc/manage"]) {
      expect(bottomNavSuppressedOn(p), p).toBe(true);
    }
    // A prefix is not an area: "/mentors/<id>" is the public profile anyone reads.
    expect(bottomNavSuppressedOn("/mentors/abc")).toBe(false);
  });
  it("stays on its own destinations and ordinary pages", () => {
    for (const p of ["/", "/discover", "/search", "/progress", "/sessions/abc", "/sessions/abc/seats", "/campaigns/x", "/exams"]) {
      expect(bottomNavSuppressedOn(p), p).toBe(false);
    }
    expect(bottomNavSuppressedOn(null)).toBe(false);
  });
});

describe("232 — showMobileBottomNav: a signed-in learner with the flag on, and nobody else", () => {
  const roles = ["learner", "mentor", "admin", null, undefined] as const;

  it("every combination of flag, sign-in and role — exactly one says yes", () => {
    const yes: string[] = [];
    for (const flagOn of [true, false]) {
      for (const signedIn of [true, false]) {
        for (const activeRole of roles) {
          if (showMobileBottomNav({ flagOn, signedIn, activeRole })) {
            yes.push(`${flagOn}/${signedIn}/${String(activeRole)}`);
          }
        }
      }
    }
    expect(yes).toEqual(["true/true/learner"]);
  });

  it("never a partner, even with the flag on for them", () => {
    expect(showMobileBottomNav({ flagOn: true, signedIn: true, activeRole: "mentor" })).toBe(false);
  });

  it("never staff, who resolve flags through the master and would read it on", () => {
    expect(showMobileBottomNav({ flagOn: true, signedIn: true, activeRole: "admin" })).toBe(false);
  });

  it("never anyone signed out, whatever role a stale value claims", () => {
    expect(showMobileBottomNav({ flagOn: true, signedIn: false, activeRole: null })).toBe(false);
    expect(showMobileBottomNav({ flagOn: true, signedIn: false, activeRole: "learner" })).toBe(false);
  });

  it("fails closed when the flag is off", () => {
    expect(showMobileBottomNav({ flagOn: false, signedIn: true, activeRole: "learner" })).toBe(false);
  });
});

describe("232 — the four links reuse the header's destinations and words", () => {
  it("is Home, Discover, Search and Your learning, in that order", () => {
    expect(MOBILE_BOTTOM_NAV_LINKS.map((l) => [l.href, l.label])).toEqual([
      ["/", "Home"],
      ["/discover", "Discover"],
      ["/search", "Search"],
      ["/progress", "Your learning"],
    ]);
  });

  it("every non-home destination is one the header already links, under the same label", () => {
    const layout = readFileSync(join(process.cwd(), "src", "app", "layout.tsx"), "utf8");
    for (const { href, label } of MOBILE_BOTTOM_NAV_LINKS.filter((l) => l.href !== "/")) {
      expect(layout, `${label} → ${href}`).toContain(`{ href: "${href}", label: "${label}" }`);
    }
  });
});

describe("232 — isBottomNavLinkActive", () => {
  it("`/` is active only on an exact match", () => {
    expect(isBottomNavLinkActive("/", "/")).toBe(true);
    for (const path of ["/discover", "/search", "/progress", "/sessions/abc", "/mentor"]) {
      expect(isBottomNavLinkActive(path, "/"), path).toBe(false);
    }
  });

  it("a section matches itself and anything below it", () => {
    expect(isBottomNavLinkActive("/discover", "/discover")).toBe(true);
    expect(isBottomNavLinkActive("/discover/bpsc", "/discover")).toBe(true);
    expect(isBottomNavLinkActive("/progress", "/progress")).toBe(true);
    expect(isBottomNavLinkActive("/progress/certificates", "/progress")).toBe(true);
  });

  it("matches by whole path segment, not by string prefix", () => {
    expect(isBottomNavLinkActive("/searches", "/search")).toBe(false);
    expect(isBottomNavLinkActive("/discovery", "/discover")).toBe(false);
  });

  it("a page in none of the four sections marks nothing", () => {
    const path = "/sessions/abc";
    expect(MOBILE_BOTTOM_NAV_LINKS.filter((l) => isBottomNavLinkActive(path, l.href))).toEqual([]);
  });

  it("no pathname marks nothing", () => {
    expect(isBottomNavLinkActive(null, "/")).toBe(false);
    expect(isBottomNavLinkActive(undefined, "/search")).toBe(false);
    expect(isBottomNavLinkActive("", "/")).toBe(false);
  });
});

describe("232 — isTextEntryTarget: the bar hides only while a person types", () => {
  it("text inputs, textareas and editable regions count", () => {
    expect(isTextEntryTarget({ tagName: "INPUT", type: "text" })).toBe(true);
    expect(isTextEntryTarget({ tagName: "INPUT", type: "" })).toBe(true);
    expect(isTextEntryTarget({ tagName: "INPUT" })).toBe(true);
    for (const type of ["search", "email", "tel", "url", "number", "password", "date"]) {
      expect(isTextEntryTarget({ tagName: "INPUT", type }), type).toBe(true);
    }
    expect(isTextEntryTarget({ tagName: "TEXTAREA" })).toBe(true);
    expect(isTextEntryTarget({ tagName: "DIV", isContentEditable: true })).toBe(true);
  });

  it("checkboxes, radios and buttons do not — focus on them is not typing", () => {
    for (const type of ["checkbox", "radio", "button", "submit", "reset", "image", "file", "range", "color", "hidden"]) {
      expect(isTextEntryTarget({ tagName: "INPUT", type }), type).toBe(false);
    }
    expect(isTextEntryTarget({ tagName: "BUTTON" })).toBe(false);
    expect(isTextEntryTarget({ tagName: "A" })).toBe(false);
    expect(isTextEntryTarget({ tagName: "SELECT" })).toBe(false);
  });

  it("an element that only carries contenteditable=\"false\" does not", () => {
    expect(isTextEntryTarget({ tagName: "DIV", isContentEditable: false })).toBe(false);
  });

  it("a read-only field raises no keyboard, so it does not", () => {
    expect(isTextEntryTarget({ tagName: "INPUT", type: "text", readOnly: true })).toBe(false);
    expect(isTextEntryTarget({ tagName: "TEXTAREA", readOnly: true })).toBe(false);
  });

  it("nothing focused, or something that is not an element, is not typing", () => {
    expect(isTextEntryTarget(null)).toBe(false);
    expect(isTextEntryTarget(undefined)).toBe(false);
    expect(isTextEntryTarget("INPUT")).toBe(false);
    expect(isTextEntryTarget({})).toBe(false);
  });
});

describe("232 — the root layout mounts the bar only through the helper", () => {
  const layout = readFileSync(join(process.cwd(), "src", "app", "layout.tsx"), "utf8");

  it("one mount, behind showMobileBottomNav, fed the resolved flag, the identity and the active role", () => {
    expect(layout.match(/<MobileBottomNav\b/g)?.length).toBe(1);
    // 253 passes the "More" links as a prop; the mount is still gated by the
    // one helper-derived boolean and nothing else.
    expect(layout).toMatch(/\{mobileBottomNavShown && \(\s*(\{\/\*[\s\S]*?\*\/\}\s*)?<MobileBottomNav\b/);
    expect(layout).toMatch(
      /const mobileBottomNavShown = showMobileBottomNav\(\{\s*flagOn: config\.flags\.enableMobileBottomNav === true,\s*signedIn: Boolean\(identity\),\s*activeRole: identity\?\.activeRole \?\? null,\s*\}\);/,
    );
  });

  it("mounts it after the footer, so its spacer is the last thing in the page's flow", () => {
    expect(layout.indexOf("<MobileBottomNav")).toBeGreaterThan(layout.indexOf("<SiteFooter"));
  });

  it("253 — the header hamburger yields to the bar only through HeaderMenuSlot, fed the same boolean", () => {
    // A bare `hidden sm:block` keyed on the flag hid the hamburger on the
    // screens the bar stands down on too, leaving no menu and no Sign out.
    expect(layout).toMatch(/<HeaderMenuSlot bottomNavShown=\{mobileBottomNavShown\}>\s*<MobileMenu\b/);
    expect(layout).not.toMatch(/mobileBottomNavShown \? "hidden sm:block"/);
    const slot = readFileSync(join(process.cwd(), "src", "components", "navigation", "HeaderMenuSlot.tsx"), "utf8");
    expect(slot).toMatch(/bottomNavShown && !bottomNavSuppressedOn\(pathname\)/);
  });
});
