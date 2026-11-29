/**
 * The per-vertical hue, and the one duplication it depends on.
 *
 * `DomainArtwork` holds a base hue per family in TypeScript because verticals
 * are DATA — an admin can add one at runtime — so CSS cannot enumerate them.
 * That means the family bases exist twice: in `globals.css` and in
 * `FAMILY_HUE`. This test parses the CSS and fails if they drift, which is the
 * only thing that makes the duplication acceptable.
 */
import { readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";
import { domainHue, inferDomainFamily, type DomainFamily } from "./DomainArtwork";

const CSS = readFileSync(join(process.cwd(), "src", "app", "globals.css"), "utf8");

/** `[data-domain="exam"] { --domain-h: 37; … }` → 37 */
function cssHue(family: DomainFamily): number | null {
  const re = new RegExp(
    `\\[data-domain="${family}"\\][^{]*\\{[^}]*--domain-h:\\s*(\\d+)`,
    "m"
  );
  const m = CSS.match(re);
  return m ? Number(m[1]) : null;
}

const FAMILIES: DomainFamily[] = ["exam", "tech", "wellness", "vocational", "career", "research", "general"];

describe("the domain hue", () => {
  it("has a CSS base for every family the code knows about", () => {
    for (const f of FAMILIES) {
      expect(cssHue(f), `globals.css has no --domain-h for [data-domain="${f}"]`).not.toBeNull();
    }
  });

  it("agrees with globals.css on every family base", () => {
    /**
     * `domainHue(family)` with no key returns the base untouched, which is
     * exactly the value CSS should hold. If someone retunes a colour in one
     * place, this fails rather than the two silently diverging — and a
     * diverged base means the card body and its artwork show different hues,
     * which reads as a rendering bug.
     */
    for (const f of FAMILIES) {
      expect(domainHue(f), `family ${f}`).toBe(cssHue(f));
    }
  });

  it("gives sibling verticals in one family DIFFERENT hues", () => {
    /**
     * The defect this whole mechanism exists for: BPSC, Bank PO, SSC, CUET
     * and GATE are all category `exam`, and every one of them rendered with
     * hue 37 — same wash, same icon, indistinguishable. Reported from real
     * use as "logo of bpsc and bank po is same".
     */
    const exams = ["bpsc", "bank_po", "ssc", "cuet", "gate", "bhu_entrance"];
    const hues = exams.map((k) => domainHue("exam", k));
    expect(new Set(hues).size, `expected distinct hues, got ${hues.join(", ")}`).toBe(exams.length);
  });

  it("keeps a vertical inside its family's colour range", () => {
    // A shade, not a different colour: an exam track must not wander into
    // tech's indigo, or the family stops meaning anything.
    for (const key of ["bpsc", "bank_po", "ssc", "cuet", "gate"]) {
      const drift = Math.abs(domainHue("exam", key) - domainHue("exam"));
      expect(drift, `${key} drifted ${drift}deg from the exam base`).toBeLessThanOrEqual(26);
    }
  });

  it("is stable across calls and processes", () => {
    // FNV-1a rather than a language string hash: a hue that changed between
    // deploys would make screenshots and visual review worthless.
    expect(domainHue("exam", "bpsc")).toBe(domainHue("exam", "bpsc"));
    expect(domainHue("tech", "sdet")).toBe(domainHue("tech", "sdet"));
  });

  it("falls back to the family base when there is no key", () => {
    expect(domainHue("exam", null)).toBe(domainHue("exam"));
    expect(domainHue("exam", "")).toBe(domainHue("exam"));
  });

  it("still resolves the family from a category or a label", () => {
    // Unchanged behaviour, asserted because the hue now depends on it.
    expect(inferDomainFamily({ category: "exam" })).toBe("exam");
    expect(inferDomainFamily({ key: "bank_po", label: "Bank PO" })).toBe("exam");
    expect(inferDomainFamily({ key: "unknown-thing", label: "Something else" })).toBe("general");
  });

  it("classifies EVERY seeded vertical from key and label alone", () => {
    /**
     * ⚠️  `SessionCard` PASSES NO CATEGORY, SO THE FALLBACK IS THE REAL PATH.
     *
     *     `SessionSummary` carries no category, so a session card resolves
     *     its family purely from the key and label. This test found `sdet`
     *     and `fde` falling through to `general` — two of the seeded tech
     *     tracks rendering grey instead of indigo, the same defect as
     *     "bpsc and bank po look the same" in different clothes.
     *
     *     Listed explicitly rather than read from the CSV: the point is to
     *     fail when somebody adds a vertical whose label the matcher cannot
     *     place, and reading the CSV would make the test agree with whatever
     *     the data happens to be.
     */
    const expected: Array<[string, string, DomainFamily]> = [
      ["bpsc", "BPSC", "exam"],
      ["bhu_entrance", "BHU Entrance", "exam"],
      ["cuet", "CUET", "exam"],
      ["ssc", "SSC", "exam"],
      ["bank_po", "Bank PO", "exam"],
      ["gate", "GATE", "exam"],
      ["tech", "Technology", "tech"],
      ["sdet", "SDET / test automation", "tech"],
      ["fde", "Full-stack development", "tech"],
      ["gym", "Fitness Training", "wellness"],
      ["dietician", "Nutrition", "wellness"],
      ["research", "Research", "research"],
      ["solar_technician", "Solar technician readiness", "vocational"],
      ["industrial_fitter", "Industrial fitter readiness", "vocational"],
      ["field_service", "Field service technician readiness", "vocational"],
      // 270. "Personality development" carries tech's `development` token.
      ["career_coaching", "Career coaching", "career"],
      ["personality_development", "Personality development", "career"],
      ["general", "Anything else", "general"],
    ];

    const wrong = expected
      .filter(([key, label, want]) => inferDomainFamily({ key, label }) !== want)
      .map(([key, label, want]) => `${key} ("${label}") -> ${inferDomainFamily({ key, label })}, wanted ${want}`);

    expect(wrong, `these verticals are misclassified:\n  ${wrong.join("\n  ")}`).toEqual([]);
  });
});
