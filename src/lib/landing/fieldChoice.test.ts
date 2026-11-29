import { describe, expect, it } from "vitest";
import type { Vertical } from "@/lib/config/flags";
import {
  encodeField, fieldOptions, filterByField, matchesField, mixByField, orderByField, resolveFieldPreference,
} from "./fieldChoice";

const v = (key: string, label: string, category: Vertical["category"], sortOrder = 0): Vertical =>
  ({ key, label, category, sortOrder, requiresFeatureFlag: null });
// Only ENABLED verticals reach the page (dormant ones are absent from config).
const VERTICALS: Vertical[] = [
  v("bpsc", "BPSC", "exam", 1), v("ssc", "SSC", "exam", 2), v("cuet", "CUET", "exam", 3),
  v("sdet", "SDET / test automation", "tech", 1), v("fde", "Forward deployment engineering", "tech", 2),
];

describe("fieldOptions — the choices are the enabled tracks, nothing else", () => {
  it("offers one choice per category that has an enabled track, exam first", () => {
    const opts = fieldOptions(VERTICALS);
    expect(opts.map((o) => o.label)).toEqual(["Government exams", "Software and tech"]);
    expect(opts[0]!.tracks.map((t) => t.label)).toEqual(["BPSC", "SSC", "CUET"]);
  });
  it("never offers a dormant field: wellness has no enabled track, so it is absent", () => {
    expect(fieldOptions(VERTICALS).some((o) => o.category === "wellness")).toBe(false);
  });
  it("switching a track on adds its field with no code change", () => {
    const opts = fieldOptions([...VERTICALS, v("gym", "Gym", "wellness")]);
    expect(opts.map((o) => o.category)).toContain("wellness");
  });
  it("the catch-all 'Anything else' (filed under research) never becomes a 'Research' choice", () => {
    // The seed's real Research track is OFF; only `general` is in that category.
    const opts = fieldOptions([...VERTICALS, v("general", "Anything else", "research", 900)]);
    expect(opts.map((o) => o.label)).toEqual(["Government exams", "Software and tech"]);
    expect(resolveFieldPreference({ chosen: "cat:research", verticals: [...VERTICALS, v("general", "Anything else", "research")] })).toBeNull();
    expect(resolveFieldPreference({ chosen: "track:general", verticals: [...VERTICALS, v("general", "Anything else", "research")] })).toBeNull();
  });
  it("with a real research track on, Research appears — and the catch-all still is not in it", () => {
    const vs = [...VERTICALS, v("general", "Anything else", "research", 900), v("phd", "Research methods", "research", 1)];
    expect(fieldOptions(vs).find((o) => o.category === "research")?.tracks.map((t) => t.key)).toEqual(["phd"]);
    const p = resolveFieldPreference({ chosen: "cat:research", verticals: vs });
    expect(matchesField("phd", p, vs)).toBe(true);
    expect(matchesField("general", p, vs)).toBe(false);
  });
});

describe("the weak clue says where it came from", () => {
  it("a pool link and a class link are told apart", () => {
    expect(resolveFieldPreference({ seen: encodeField({ trackKey: "bpsc", from: "pool" }), verticals: VERTICALS })?.seenFrom).toBe("pool");
    expect(resolveFieldPreference({ seen: encodeField({ trackKey: "ssc", from: "class" }), verticals: VERTICALS })?.seenFrom).toBe("class");
  });
  it("a chosen value never carries a 'from'", () => {
    expect(resolveFieldPreference({ chosen: "track:bpsc@pool", verticals: VERTICALS })?.seenFrom).toBeNull();
  });
});

describe("resolveFieldPreference — a tap beats a visit; stale hints are ignored", () => {
  it("knows nothing without a cookie, so the question is asked", () => {
    expect(resolveFieldPreference({ verticals: VERTICALS })).toBeNull();
  });
  it("a chosen category reads back with words for the heading", () => {
    const p = resolveFieldPreference({ chosen: encodeField({ category: "exam" }), verticals: VERTICALS });
    expect(p).toMatchObject({ category: "exam", trackKey: null, label: "Government exams", classesLabel: "Government exam classes", source: "chosen" });
  });
  it("a narrowed choice names the track", () => {
    const p = resolveFieldPreference({ chosen: encodeField({ trackKey: "bpsc" }), verticals: VERTICALS });
    expect(p).toMatchObject({ category: "exam", trackKey: "bpsc", label: "BPSC", classesLabel: "BPSC classes" });
  });
  it("a TAP overrides a page visit, always", () => {
    const p = resolveFieldPreference({ chosen: "cat:tech", seen: "track:bpsc", verticals: VERTICALS });
    expect(p).toMatchObject({ category: "tech", source: "chosen" });
  });
  it("a page visit is used only when nothing was chosen", () => {
    expect(resolveFieldPreference({ seen: "track:ssc", verticals: VERTICALS })).toMatchObject({ trackKey: "ssc", source: "seen" });
  });
  it("a cookie naming a track that is no longer enabled is ignored, not trusted", () => {
    expect(resolveFieldPreference({ chosen: "track:gym", verticals: VERTICALS })).toBeNull();
    expect(resolveFieldPreference({ chosen: "cat:wellness", verticals: VERTICALS })).toBeNull();
  });
  it("a stale chosen value falls through to a valid seen one", () => {
    expect(resolveFieldPreference({ chosen: "track:gym", seen: "track:cuet", verticals: VERTICALS })).toMatchObject({ trackKey: "cuet", source: "seen" });
  });
  it("garbage never throws and never matches", () => {
    for (const junk of ["", "exam", "cat:", "track:", "cat:../../etc", "%E0%A4%A", "x:y:z"]) {
      expect(() => resolveFieldPreference({ chosen: junk, verticals: VERTICALS })).not.toThrow();
    }
    expect(resolveFieldPreference({ chosen: "cat:../../etc", verticals: VERTICALS })).toBeNull();
  });
});

describe("filterByField — the landing page shows only the chosen field", () => {
  const items = [{ k: "sdet" }, { k: "bpsc" }, { k: "fde" }, { k: "ssc" }, { k: "nope" }];
  it("a field keeps only its own tracks", () => {
    const exam = resolveFieldPreference({ chosen: "cat:exam", verticals: VERTICALS });
    const tech = resolveFieldPreference({ chosen: "cat:tech", verticals: VERTICALS });
    expect(filterByField(items, (i) => i.k, exam, VERTICALS).map((i) => i.k)).toEqual(["bpsc", "ssc"]);
    expect(filterByField(items, (i) => i.k, tech, VERTICALS).map((i) => i.k)).toEqual(["sdet", "fde"]);
  });
  it("a narrowed track keeps only that track", () => {
    const p = resolveFieldPreference({ chosen: "track:fde", verticals: VERTICALS });
    expect(filterByField(items, (i) => i.k, p, VERTICALS).map((i) => i.k)).toEqual(["fde"]);
  });
  it("a field with nothing scheduled is EMPTY, never padded with other fields", () => {
    const research = resolveFieldPreference({ chosen: "cat:research", verticals: [...VERTICALS, v("phd", "Research methods", "research")] });
    expect(filterByField(items, (i) => i.k, research, [...VERTICALS, v("phd", "Research methods", "research")])).toEqual([]);
  });
  it("no preference returns the list untouched", () => {
    expect(filterByField(items, (i) => i.k, null, VERTICALS)).toBe(items);
  });
});

describe("mixByField — no choice shows a mix", () => {
  const soonest = [{ k: "bpsc" }, { k: "ssc" }, { k: "cuet" }, { k: "sdet" }, { k: "fde" }];
  it("no single field takes more than half of three cards when another field has classes", () => {
    const out = mixByField(soonest, (i) => i.k, VERTICALS, 3).map((i) => i.k);
    expect(out).toEqual(["bpsc", "sdet", "ssc"]);
    expect(out.filter((k) => ["bpsc", "ssc", "cuet"].includes(k)).length).toBeLessThanOrEqual(2);
  });
  it("one field only → simply the soonest, no invented mix", () => {
    expect(mixByField(soonest.slice(0, 3), (i) => i.k, VERTICALS, 3).map((i) => i.k)).toEqual(["bpsc", "ssc", "cuet"]);
  });
  it("fewer items than slots returns what exists", () => {
    expect(mixByField([{ k: "fde" }], (i) => i.k, VERTICALS, 3)).toHaveLength(1);
  });

  // 262: "with no choice, the page leads with the featured field from admin settings".
  it("leads with the featured field even when another field's class is sooner", () => {
    const techFirst = [{ k: "sdet" }, { k: "bpsc" }, { k: "fde" }, { k: "ssc" }];
    expect(mixByField(techFirst, (i) => i.k, VERTICALS, 3, "exam").map((i) => i.k)).toEqual(["bpsc", "sdet", "ssc"]);
  });
  it("a featured tech field leads with tech and still shows exams", () => {
    expect(mixByField(soonest, (i) => i.k, VERTICALS, 3, "tech").map((i) => i.k)).toEqual(["sdet", "bpsc", "fde"]);
  });
  it("a featured field with nothing upcoming changes nothing", () => {
    expect(mixByField(soonest, (i) => i.k, VERTICALS, 3, "research").map((i) => i.k)).toEqual(["bpsc", "sdet", "ssc"]);
  });
});

describe("orderByField — reorders, never hides", () => {
  const items = [{ k: "sdet" }, { k: "bpsc" }, { k: "fde" }, { k: "ssc" }];
  it("puts the chosen field first and keeps every item", () => {
    const p = resolveFieldPreference({ chosen: "cat:exam", verticals: VERTICALS });
    expect(orderByField(items, (i) => i.k, p, VERTICALS).map((i) => i.k)).toEqual(["bpsc", "ssc", "sdet", "fde"]);
  });
  it("a narrowed track goes first, its field-mates are not promoted", () => {
    const p = resolveFieldPreference({ chosen: "track:ssc", verticals: VERTICALS });
    expect(orderByField(items, (i) => i.k, p, VERTICALS).map((i) => i.k)).toEqual(["ssc", "sdet", "bpsc", "fde"]);
  });
  it("no preference leaves the order exactly as it was", () => {
    expect(orderByField(items, (i) => i.k, null, VERTICALS)).toBe(items);
  });
  it("matchesField is false for an unknown track", () => {
    const p = resolveFieldPreference({ chosen: "cat:exam", verticals: VERTICALS });
    expect(matchesField("nope", p, VERTICALS)).toBe(false);
  });
});
