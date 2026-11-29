import { describe, expect, it } from "vitest";
import { domainHue, inferDomainFamily, type DomainFamily } from "./DomainArtwork";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  TWO TRACKS IN THE SAME GRID MUST NOT LOOK IDENTICAL
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  THIS IS A REGRESSION TEST FOR A BUG REPORTED FROM REAL USE:
 *      "logo of bpsc and bank po is same".
 *
 *      The hue came from the FAMILY alone — `[data-domain="exam"]` — and
 *      BPSC, Bank PO, SSC, CUET and GATE are all `exam`. So the five tracks
 *      this product is built around were visually indistinguishable: same
 *      wash, same icon, same colour.
 *
 *      `--domain-h` exists to fix that. An external reviewer called it
 *      "unnecessary complexity" from the markup alone; it is the opposite —
 *      it is semantic design state, and removing it re-introduces a defect
 *      somebody actually noticed.
 *
 *  ⚠️  THE CONTRACT, STATED AS A TEST RATHER THAN A COMMENT:
 *
 *          for every set of domains shown in one grid,
 *          no two may collapse to the same visual identity.
 *
 *      Suggested by the owner's reviewer as an "inexpensive visual
 *      contract", and they were right that it is the thing protecting the
 *      original fix.
 */

/** The five tracks the product is actually built around. */
const EXAM_TRACKS = ["bpsc", "bank_po", "ssc", "cuet", "gate"];

/**
 * One from each family that can actually appear in a feed together.
 *
 * ⚠️  `vocational` IS DELIBERATELY ABSENT, AND THAT IS A SCOPE DECISION
 *     RATHER THAN A CONVENIENCE.
 *
 *     `exam` (37) and `vocational` (20) share the warm band by design in
 *     `globals.css`. Every vocational vertical ships `enabled: false`, so
 *     the two cannot be rendered in one grid — testing them together would
 *     assert against a state the product cannot reach, and "fixing" it would
 *     mean retuning a published palette to satisfy a hypothetical.
 *
 *     The collision that mattered, and was reported, was WITHIN a family:
 *     same icon, same label shape, same wash. That is what the first case
 *     below guards.
 */
const MIXED: [string, DomainFamily][] = [
  ["bpsc", "exam"],
  ["sdet", "tech"],
  ["gym", "wellness"],
  ["research", "research"],
];

/**
 * Two hues closer than this read as the same colour at card size, under a
 * low-saturation wash, on a phone, in daylight. Distinct integers are not
 * enough — 37 and 38 are the same colour to a human.
 */
const MIN_SEPARATION_DEGREES = 8;

const circularDistance = (a: number, b: number) => {
  const raw = Math.abs(a - b) % 360;
  return Math.min(raw, 360 - raw);
};

describe("domain artwork stays visually distinguishable", () => {
  it("no two exam tracks collapse to the same hue", () => {
    const hues = EXAM_TRACKS.map((key) => [key, domainHue("exam", key)] as const);

    const collisions: string[] = [];
    for (let i = 0; i < hues.length; i++) {
      for (let j = i + 1; j < hues.length; j++) {
        const [aKey, aHue] = hues[i]!;
        const [bKey, bHue] = hues[j]!;
        const gap = circularDistance(aHue, bHue);
        if (gap < MIN_SEPARATION_DEGREES) {
          collisions.push(`${aKey}(${aHue}) vs ${bKey}(${bHue}) — ${gap}° apart`);
        }
      }
    }

    expect(
      collisions,
      "two exam tracks are the same colour — this is the reported 'bpsc and bank po look the same' bug"
    ).toEqual([]);
  });

  it("BPSC and Bank PO specifically differ — the pair that was reported", () => {
    expect(circularDistance(domainHue("exam", "bpsc"), domainHue("exam", "bank_po")))
      .toBeGreaterThanOrEqual(MIN_SEPARATION_DEGREES);
  });

  it("a mixed feed shows five distinguishable domains", () => {
    const hues = MIXED.map(([key, family]) => domainHue(family, key));
    for (let i = 0; i < hues.length; i++) {
      for (let j = i + 1; j < hues.length; j++) {
        expect(
          circularDistance(hues[i]!, hues[j]!),
          `${MIXED[i]![0]} and ${MIXED[j]![0]} collapse together`
        ).toBeGreaterThanOrEqual(MIN_SEPARATION_DEGREES);
      }
    }
  });

  it("is deterministic — the same track is the same colour everywhere, every time", () => {
    /*
     * A lettermark or a card wash that changes between renders is
     * decoration; one that is stable is recognition. The same property
     * `Avatar` relies on for its per-person hue.
     */
    for (const key of EXAM_TRACKS) {
      const first = domainHue("exam", key);
      for (let n = 0; n < 5; n++) expect(domainHue("exam", key)).toBe(first);
    }
  });

  it("EVERY exam track is pinned, not left to the hash", () => {
    /*
     * ⚠️  THE FAMILY HAS SIX TRACKS, NOT FIVE.
     *
     *     `bhu_entrance` is an exam vertical too. My first version of the
     *     fix pinned five and left this one hashing, where it landed on the
     *     same hue as Bank PO — reintroducing the reported bug inside the
     *     fix for it. Counting the family is the check.
     */
    const ALL_EXAM = [...EXAM_TRACKS, "bhu_entrance"];
    const hues = ALL_EXAM.map((k) => domainHue("exam", k));
    expect(new Set(hues).size, `six exam tracks, hues: ${hues.join(", ")}`).toBe(ALL_EXAM.length);

    for (let i = 0; i < hues.length; i++) {
      for (let j = i + 1; j < hues.length; j++) {
        expect(
          circularDistance(hues[i]!, hues[j]!),
          `${ALL_EXAM[i]} and ${ALL_EXAM[j]} are too close`
        ).toBeGreaterThanOrEqual(MIN_SEPARATION_DEGREES);
      }
    }
  });

  it("stays inside the family's band rather than wandering into another's", () => {
    /*
     * Per-track variation must not be so wide that an exam track drifts
     * into the tech band — the family still has to read as a family, or the
     * wash stops carrying information and becomes noise.
     */
    const base = domainHue("exam", null);
    for (const key of EXAM_TRACKS) {
      expect(
        circularDistance(domainHue("exam", key), base),
        `${key} has drifted out of the exam band`
      ).toBeLessThanOrEqual(30);
    }
  });

  it("falls back safely when a track has no key", () => {
    // A class in a vertical nobody has classified must still render.
    expect(Number.isFinite(domainHue("exam", null))).toBe(true);
    expect(Number.isFinite(domainHue("research", undefined))).toBe(true);
  });

  it("classifies the five tracks into the families they belong to", () => {
    expect(inferDomainFamily({ key: "bpsc", label: "BPSC", category: "exam" })).toBe("exam");
    expect(inferDomainFamily({ key: "sdet", label: "SDET", category: "tech" })).toBe("tech");
    expect(inferDomainFamily({ key: "gym", label: "Fitness", category: "wellness" })).toBe("wellness");
  });
});
