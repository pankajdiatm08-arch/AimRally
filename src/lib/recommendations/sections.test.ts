import { describe, expect, it } from "vitest";
import type { LearningRecommendation } from "@/lib/db";
import { capExploration, sectionOf, splitSections, withoutMain } from "./sections";

const row = (id: string, section?: string): LearningRecommendation => ({
  kind: "session", entityId: id, title: id, subtitle: "", href: `/sessions/${id}`, score: 0, rankReasons: [],
  metadata: section ? { section } : {}, totalCount: 0,
});

describe("splitSections (249)", () => {
  it("never leaves a section row in the main list", () => {
    const { main, sections } = splitSections([row("a"), row("b", "above_budget"), row("c"), row("d", "also_worth_a_look")]);
    expect(main.map((r) => r.entityId)).toEqual(["a", "c"]);
    expect(sections.aboveBudget.map((r) => r.entityId)).toEqual(["b"]);
    expect(sections.alsoWorthALook.map((r) => r.entityId)).toEqual(["d"]);
  });

  it("treats an unknown section tag as a main row, not a hidden one", () => {
    expect(sectionOf(row("x", "something_new"))).toBeNull();
    expect(splitSections([row("x", "something_new")]).main).toHaveLength(1);
  });

  it("drops from a section anything that was promoted into the main list", () => {
    const sections = { aboveBudget: [row("a")], alsoWorthALook: [row("b")] };
    expect(withoutMain(sections, [row("b")])).toEqual({ aboveBudget: [row("a")], alsoWorthALook: [] });
  });
});

describe("capExploration (249, the SQL's rule)", () => {
  const ins = (n: number) => Array.from({ length: n }, (_, i) => `in${i + 1}`);
  const outs = (n: number) => Array.from({ length: n }, (_, i) => `out${i + 1}`);
  const inField = (k: string) => k.startsWith("in");
  /** The share of other-field rows in every prefix, as the eval judges it. */
  const worstPrefix = (main: string[]) =>
    Math.max(0, ...main.map((_, i) => main.slice(0, i + 1).filter((k) => !inField(k)).length / (i + 1)));

  it("keeps other fields to 20% of the main list in EVERY prefix", () => {
    const { main } = capExploration([...outs(10), ...ins(12)], inField, 20, 10);
    expect(worstPrefix(main)).toBeLessThanOrEqual(0.2);
    expect(main.filter((k) => !inField(k))).toHaveLength(3); // floor(12 × 20 / 80)
  });

  it("shows FEWER results when the field is sparse, rather than padding — the review's seven-in-ten", () => {
    const { main, extras } = capExploration([...outs(9), ...ins(1)], inField, 20, 10);
    expect(main).toEqual(["in1"]);
    // the rest is not lost: it is set apart, up to a page
    expect(extras).toEqual(outs(9));
  });

  it("gives at least three extras even when the main list is full", () => {
    const { main, extras } = capExploration([...ins(20), ...outs(10)], inField, 20, 10);
    expect(main).toHaveLength(25);
    expect(extras).toEqual(["out6", "out7", "out8"]);
  });

  it("a tie goes to the in-field row", () => {
    const { main } = capExploration([...outs(1), ...ins(4)], inField, 20, 10);
    expect(main).toEqual(["in1", "in2", "in3", "in4", "out1"]);
  });

  it("0% means no exploration and no extras; 100% means no cap", () => {
    expect(capExploration([...outs(3), ...ins(3)], inField, 0, 10)).toEqual({ main: ins(3), extras: [] });
    expect(capExploration([...outs(3), ...ins(3)], inField, 100, 10).main).toHaveLength(6);
  });
});
