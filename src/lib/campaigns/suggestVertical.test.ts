import { describe, expect, it } from "vitest";
import { suggestVertical, type VerticalOption } from "./suggestVertical";

/**
 * ⚠️  REGRESSION TEST FOR: "Forward Deployment Engineer interview prep"
 *     paired with "Track: BPSC", found in the screenshot set.
 *
 *     The form initialised the select to `verticals[0]`, so every pool
 *     created without an explicit track became a BPSC pool. The fix is not
 *     a better guess — it is refusing to guess, and saying why when it does
 *     suggest.
 */

/** The seeded tracks, in the order the form receives them. BPSC is first. */
const VERTICALS: VerticalOption[] = [
  { key: "bpsc", label: "BPSC", category: "exam" },
  { key: "bhu_entrance", label: "BHU Entrance", category: "exam" },
  { key: "cuet", label: "CUET", category: "exam" },
  { key: "ssc", label: "SSC", category: "exam" },
  { key: "bank_po", label: "Bank PO", category: "exam" },
  { key: "sdet", label: "SDET / test automation", category: "tech" },
  { key: "gym", label: "Fitness Training", category: "wellness" },
];

describe("suggestVertical refuses to misfile novel demand", () => {
  it("does NOT return BPSC for an engineering interview — the reported bug", () => {
    const s = suggestVertical("Forward Deployment Engineer interview prep", VERTICALS);
    expect(s?.key).not.toBe("bpsc");
  });

  it("suggests the only tech track for that title, and says why", () => {
    const s = suggestVertical("Forward Deployment Engineer interview prep", VERTICALS);

    expect(s?.key).toBe("sdet");
    expect(s?.reason).toMatch(/tech/i);
  });

  it("uses the track named in the title when there is one", () => {
    expect(suggestVertical("BPSC Mains answer structure", VERTICALS)?.key).toBe("bpsc");
    expect(suggestVertical("CUET crash course", VERTICALS)?.key).toBe("cuet");
  });

  it("returns null when the title names TWO tracks", () => {
    // Guessing between them is the failure this exists to prevent.
    expect(suggestVertical("BPSC and SSC combined revision", VERTICALS)).toBeNull();
  });

  it("returns null when several tracks share the inferred family", () => {
    /*
     * "Exam" matches five tracks. Picking one would reproduce the bug with
     * a more sophisticated-looking mechanism.
     */
    const s = suggestVertical("Government exam preparation strategy", VERTICALS);
    expect(s).toBeNull();
  });

  it("returns null for a genuinely novel need — the interesting case", () => {
    /*
     * A product whose moat is rare queries must be able to say "this does
     * not fit your taxonomy" rather than forcing it into one.
     */
    expect(suggestVertical("Beekeeping for a rooftop apiary", VERTICALS)).toBeNull();
    expect(suggestVertical("Learning to play the sarod", VERTICALS)).toBeNull();
  });

  it("returns null for an empty or meaningless title", () => {
    expect(suggestVertical("", VERTICALS)).toBeNull();
    expect(suggestVertical("   ", VERTICALS)).toBeNull();
    expect(suggestVertical("help", VERTICALS)).toBeNull();
  });

  it("returns null when there are no tracks at all", () => {
    expect(suggestVertical("BPSC Mains", [])).toBeNull();
  });

  it("does not match on short fragments inside longer words", () => {
    /*
     * The bug class `inferDomainFamily` was fixed for: "ai" inside
     * "training", "tech" inside "technician". Whole words only.
     */
    const s = suggestVertical("Gathering notes into a study plan", VERTICALS);
    expect(s?.key).not.toBe("gate");
    expect(s?.key).not.toBe("gym");
  });

  it("is deterministic — the same title always suggests the same track", () => {
    for (let i = 0; i < 5; i++) {
      expect(suggestVertical("Forward Deployment Engineer interview prep", VERTICALS)?.key)
        .toBe("sdet");
    }
  });

  it("never suggests a track that is not in the list it was given", () => {
    const keys = new Set(VERTICALS.map((v) => v.key));
    for (const title of [
      "BPSC Mains answer structure",
      "Forward Deployment Engineer interview prep",
      "Fitness training for beginners",
      "SDET automation interview",
    ]) {
      const s = suggestVertical(title, VERTICALS);
      if (s) expect(keys.has(s.key)).toBe(true);
    }
  });
});
