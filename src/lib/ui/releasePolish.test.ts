import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

describe("September release UX regression contracts", () => {
  it("keeps intent-led Search available in both signed-in and anonymous mobile navigation", () => {
    const layout = read("src/app/layout.tsx");
    const mobileStart = layout.indexOf("<MobileMenu");
    const mobileEnd = layout.indexOf("</MobileMenu>", mobileStart);
    const mobile = layout.slice(mobileStart, mobileEnd);
    // 253 built the signed-in links ONCE (`memberMenuLinks`) so the header
    // menu and the bottom bar's "More" sheet cannot drift. The contract is
    // unchanged: Search in the signed-out list inside <MobileMenu>, Search in
    // the signed-in list, and <MobileMenu> fed that list for a signed-in person.
    const anonymousSearch = mobile.match(/href:\s*"\/search",\s*label:\s*"Search"/g) ?? [];
    const memberStart = layout.indexOf("const memberMenuLinks");
    const memberList = layout.slice(memberStart, layout.indexOf("] : [];", memberStart));

    expect(mobileStart).toBeGreaterThan(-1);
    expect(anonymousSearch).toHaveLength(1);
    expect(memberStart).toBeGreaterThan(-1);
    expect(memberList).toMatch(/href:\s*"\/search",\s*label:\s*"Search"/);
    expect(mobile).toMatch(/links=\{\s*identity\s*\?\s*memberMenuLinks/);
  });

  it("never leaves the learning profile on an endless loading state after a failed fetch", () => {
    const editor = read("src/app/settings/profile/ProfileFocusEditor.tsx");

    expect(editor).toContain('loadState==="error"');
    expect(editor).toContain("Your profile did not load");
    expect(editor).toContain("Try again");
    expect(editor).not.toMatch(/if\(!focus\)return\s*<[^>]+>Loading your learning profile/);
  });

  it("reuses one real assessment fixture instead of multiplying screenshot data", () => {
    const shooter = read("scripts/shoot-screens.mjs");

    expect(shooter).toContain("assessmentFixturePromise");
    expect(shooter).toContain("ensureAssessmentFixture");
    expect(shooter).toContain('run.title === ASSESSMENT_FIXTURE_TITLE');
  });

  it("keeps the canvas, key journeys and dense dashboards visually structured", () => {
    const css = read("src/app/globals.css");
    const mentor = read("src/app/mentor/page.tsx");
    const search = read("src/app/search/page.tsx");

    for (const token of ["--canvas-end", ".dashboard-hero", ".search-hero", ".metric-card", ".reveal-panel"]) {
      expect(css).toContain(token);
    }
    expect(mentor).toContain("additionalSessions");
    expect(mentor).toContain('<details className="reveal-panel');
    expect(search).toContain("const limit = 10");
    expect(search).toContain("search-result-card");
  });
});
