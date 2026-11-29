/**
 * Keeps the 13–14 Oct fix fixed: pages offer examples from what they know
 * about the person, never one field's literal (outside review: a BPSC learner
 * was offered "SQL interview practice"; the landing offered a switched-off
 * vocational field; a hint named GATE and CTET).
 */
import { describe, expect, it } from "vitest";
import type { Vertical } from "@/lib/config/flags";
import { popularOutcomesFor, type FieldPreference } from "@/lib/landing/fieldChoice";
import { searchTopicFor, searchTopicForCategory, topicHintFor } from "./searchExample";

const v = (key: string, label: string, category: Vertical["category"], searchExample?: string): Vertical =>
  ({ key, label, category, sortOrder: 0, requiresFeatureFlag: null, searchExample: searchExample ?? null });
// Only ENABLED tracks reach a page; vocational and wellness are switched off here.
const ENABLED: Vertical[] = [
  v("bpsc", "BPSC", "exam", "BPSC answer writing"),
  v("ssc", "SSC", "exam", "SSC CGL quant"),
  v("sdet", "SDET / test automation", "tech"),
  v("general", "Anything else", "exam"),
];
const pref = (category: Vertical["category"], trackKey: string | null = null): FieldPreference =>
  ({ category, trackKey, label: category, classesLabel: `${category} classes`, source: "chosen", seenFrom: null });

describe("searchTopicFor — a track's example", () => {
  it("uses the track's own example (data, config.searchExample) first", () => {
    expect(searchTopicFor("bpsc", "BPSC", "BPSC answer writing")).toBe("BPSC answer writing");
    expect(searchTopicFor("ssc", "SSC", "SSC CGL quant")).toBe("SSC CGL quant");
  });
  it("falls back to its field's example when the track has none", () => {
    expect(searchTopicFor("sdet", "SDET / test automation", null)).toBe("SQL interview practice");
  });
  it("a BPSC learner is never offered a tech example", () => {
    expect(searchTopicFor("bpsc", "BPSC", "BPSC answer writing")).not.toMatch(/SQL|Selenium|system design/i);
  });
  it("the catch-all and an unknown track give nothing, so the page shows neutral words", () => {
    expect(searchTopicFor("general", "Anything else", null)).toBeNull();
    expect(searchTopicFor(null)).toBeNull();
    expect(searchTopicForCategory(null)).toBeNull();
  });
});

describe("topicHintFor — the profile's topic hint", () => {
  it("follows the topic when there is one", () => {
    expect(topicHintFor("BPSC answer writing")).toBe("For example BPSC answer writing.");
  });
  it("is neutral, naming no field, when nothing is known", () => {
    expect(topicHintFor(null)).toBe("For example a subject, a paper or a skill you want to practise.");
    expect(topicHintFor(null)).not.toMatch(/Selenium|solar|SSC|BPSC|SQL/);
  });
});

describe("popularOutcomesFor — the landing chips", () => {
  it("a visitor's own field wins", () => {
    expect(popularOutcomesFor(pref("exam"), { featured: "tech", verticals: ENABLED })).toEqual(
      ["Answer writing", "Previous year papers", "Exam strategy", "Interview practice"]);
  });
  it("signed out with no choice: the admin's featured field (262)", () => {
    expect(popularOutcomesFor(null, { featured: "exam", verticals: ENABLED })).toEqual(
      ["Answer writing", "Previous year papers", "Exam strategy", "Interview practice"]);
  });
  it("a featured field that is switched off is ignored, never offered", () => {
    const chips = popularOutcomesFor(null, { featured: "vocational", verticals: ENABLED });
    expect(chips.join(" ")).not.toMatch(/technician|solar|fitter/i);
  });
  it("no field known: one chip per ENABLED field, never a dormant one", () => {
    const chips = popularOutcomesFor(null, { featured: null, verticals: ENABLED });
    expect(chips).toEqual(["Answer writing", "Interview practice"]); // exam, then tech
    expect(chips.join(" ")).not.toMatch(/technician|Exam strategy.*wellness/i);
  });
  it("nothing enabled at all still answers with something sensible", () => {
    expect(popularOutcomesFor(null, { featured: null, verticals: [] })).toEqual(["Exam strategy", "Interview practice"]);
  });
});
