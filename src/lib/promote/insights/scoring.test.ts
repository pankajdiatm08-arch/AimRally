import { describe, expect, it } from "vitest";
import {
  DEFAULT_FIT_SETTINGS,
  historyPoints,
  rankPlaces,
  roundHalfUp,
  rupeesFromPaise,
  scorePlace,
  sizePoints,
  topicPoints,
  type FitPlaceInput,
  type FitPoolInput,
} from "./scoring";

/**
 * 242 (draft) — the pure place-fit score, one scenario per owner case it
 * answers (S3-campaign-acquisition-138: 32, 34, 35, 37, 38, 95). The concept
 * keys below are fixtures standing in for `demand_topic_concepts` rows; the
 * scorer itself knows no topic.
 */
const NOW = Date.parse("2026-10-05T00:00:00Z");
const daysAgo = (n: number) => new Date(NOW - n * 86_400_000).toISOString();

const POOL: FitPoolInput = {
  language: "hi",
  concepts: [
    { key: "exam_a", label: "Exam A" },
    { key: "stage_p", label: "Prelims" },
    { key: "subject_g", label: "General studies" },
  ],
  needsLink: true,
};

const place = (over: Partial<FitPlaceInput> & { id: string }): FitPlaceInput => ({
  name: over.id,
  languages: ["hi"],
  sortWeight: 100,
  topics: ["exam_a", "stage_p"],
  linksAllowed: true,
  memberCount: 20_000,
  lastActivityAt: daysAgo(3),
  history: { pools: 0, visits: 0, healthy: 0 },
  ...over,
});

const codes = (r: { reasons: { code: string }[] }) => r.reasons.map((x) => x.code);

/** The element at `i`, or a failed test naming what was missing (no `!`, no silent undefined). */
function nth<T>(xs: readonly T[], i: number, what: string): T {
  const x = xs.at(i);
  if (x === undefined) throw new Error(`expected ${what} at index ${i}, found ${xs.length} item(s)`);
  return x;
}

describe("the arithmetic is integer-only, so Postgres and TypeScript agree", () => {
  it("rounds half up", () => {
    expect(roundHalfUp(5, 2)).toBe(3);
    expect(roundHalfUp(1, 3)).toBe(0);
    expect(roundHalfUp(2, 3)).toBe(1);
  });

  it("topic points reward a place that is mostly about the pool", () => {
    expect(topicPoints(2, 2, 3)).toBe(48); // targeted: all of its topics, two of the pool's three
    expect(topicPoints(1, 8, 3)).toBe(11); // generic: one of eight
    expect(topicPoints(0, 4, 3)).toBe(0);
    expect(topicPoints(3, 3, 3)).toBe(55);
  });

  it("size is one point per digit past two, capped, and never a log", () => {
    expect(sizePoints(null, 5)).toBe(0);
    expect(sizePoints(99, 5)).toBe(0);
    expect(sizePoints(100, 5)).toBe(1);
    expect(sizePoints(20_000, 5)).toBe(3);
    expect(sizePoints(1_000_000, 5)).toBe(5);
    expect(sizePoints(50_000_000, 5)).toBe(5);
  });

  it("history needs a minimum sample, is smoothed and is capped", () => {
    expect(historyPoints({ visits: 19, healthy: 19 }, DEFAULT_FIT_SETTINGS)).toBe(0);
    // 3 of 20 visits: 3 × 10000 / 30 = 1000 bp → the full 10.
    expect(historyPoints({ visits: 20, healthy: 3 }, DEFAULT_FIT_SETTINGS)).toBe(10);
    // 1 of 40: 10000 / 50 = 200 bp → 2.
    expect(historyPoints({ visits: 40, healthy: 1 }, DEFAULT_FIT_SETTINGS)).toBe(2);
    expect(historyPoints({ visits: 20, healthy: 20 }, DEFAULT_FIT_SETTINGS)).toBe(10);
  });

  it("formats paise as rupees without touching the integer", () => {
    expect(rupeesFromPaise(9900)).toBe("₹99");
    expect(rupeesFromPaise(123450)).toBe("₹1,234.50");
  });
});

describe("case 32 — a YouTube channel gets a distribution-fit score with reasons", () => {
  it("scores 0–100 and explains every point", () => {
    const r = scorePlace(place({ id: "yt", topics: ["exam_a", "stage_p"] }), POOL, DEFAULT_FIT_SETTINGS, NOW);
    expect(r.score).toBeGreaterThan(0);
    expect(r.score).toBeLessThanOrEqual(100);
    expect(r.reasons.reduce((n, x) => n + x.points, 0)).toBe(r.score);
    expect(codes(r)).toEqual(["track", "topic", "language", "fresh", "size", "history_none", "links_allowed"]);
    expect(nth(r.reasons, 1, "the topic reason").text).toBe("Topics in common: Exam A, Prelims (2 of its 2)");
  });
});

describe("case 34 — an inactive community gets a strong freshness penalty", () => {
  it("loses 25 points past the stale window, 5 when never checked", () => {
    const fresh = scorePlace(place({ id: "fresh" }), POOL, DEFAULT_FIT_SETTINGS, NOW);
    const stale = scorePlace(place({ id: "stale", lastActivityAt: daysAgo(200) }), POOL, DEFAULT_FIT_SETTINGS, NOW);
    const unknown = scorePlace(place({ id: "unknown", lastActivityAt: null }), POOL, DEFAULT_FIT_SETTINGS, NOW);
    expect(fresh.score - stale.score).toBe(25);
    expect(fresh.score - unknown.score).toBe(5);
    expect(stale.reasons.find((x) => x.code === "stale")?.text).toBe("No activity for 200 days (stale after 90)");
    expect(rankPlaces([place({ id: "stale", lastActivityAt: daysAgo(200) }), place({ id: "fresh" })], POOL, DEFAULT_FIT_SETTINGS, NOW).map((x) => x.id))
      .toEqual(["fresh", "stale"]);
  });
});

describe("case 35 — a targeted 20K group beats a generic 1M group", () => {
  it("relevance outweighs size", () => {
    const targeted = place({ id: "targeted", memberCount: 20_000, topics: ["exam_a", "stage_p"] });
    const generic = place({
      id: "generic",
      memberCount: 1_000_000,
      sortWeight: 900,
      topics: ["exam_a", "x1", "x2", "x3", "x4", "x5", "x6", "x7"],
    });
    const ranked = rankPlaces([generic, targeted], POOL, DEFAULT_FIT_SETTINGS, NOW);
    expect(ranked.map((x) => x.id)).toEqual(["targeted", "generic"]);
    const first = nth(ranked, 0, "the targeted place");
    const second = nth(ranked, 1, "the generic place");
    expect(first.parts.size).toBeLessThan(second.parts.size);
    expect(first.score - second.score).toBeGreaterThan(30);
  });
});

describe("case 37 — posting rules that forbid links mark the place unsuitable", () => {
  it("flags it, says why, and sorts it after every suitable place", () => {
    const forbids = place({ id: "forbids", linksAllowed: false, memberCount: 1_000_000 });
    const weaker = place({ id: "weaker", topics: ["exam_a"], memberCount: 100 });
    const ranked = rankPlaces([forbids, weaker], POOL, DEFAULT_FIT_SETTINGS, NOW);
    expect(ranked.map((x) => [x.id, x.unsuitable])).toEqual([["weaker", false], ["forbids", true]]);
    expect(nth(ranked, 1, "the forbidding place").reasons.at(-1)?.text).toBe("Its rules forbid links: ask its admin for permission before posting");
    // A share with no link may still go there.
    expect(scorePlace(forbids, { ...POOL, needsLink: false }, DEFAULT_FIT_SETTINGS, NOW).unsuitable).toBe(false);
    // Unknown rules are said, not guessed.
    expect(codes(scorePlace(place({ id: "u", linksAllowed: null }), POOL, DEFAULT_FIT_SETTINGS, NOW))).toContain("links_unknown");
  });
});

describe("cases 38 and 95 — conversion history on similar pools moves the ranking", () => {
  it("a place that produced paying learners who kept their place ranks above an equal one that did not", () => {
    const telegram = place({ id: "telegram", sortWeight: 100, history: { pools: 2, visits: 40, healthy: 4 } });
    const reddit = place({ id: "reddit", sortWeight: 500, history: { pools: 2, visits: 40, healthy: 0 } });
    const ranked = rankPlaces([reddit, telegram], POOL, DEFAULT_FIT_SETTINGS, NOW);
    expect(ranked.map((x) => x.id)).toEqual(["telegram", "reddit"]);
    const top = nth(ranked, 0, "the converting place");
    expect(top.parts.history).toBe(8);
    expect(top.reasons.find((x) => x.code === "history")?.text)
      .toBe("On similar pools, 4 of 40 visits became paying learners who kept their place");
  });

  it("the boost is bounded: history never outweighs relevance", () => {
    const relevant = place({ id: "relevant", history: { pools: 0, visits: 0, healthy: 0 } });
    const converting = place({ id: "converting", topics: ["exam_a", "x1", "x2", "x3"], history: { pools: 9, visits: 1000, healthy: 900 } });
    expect(rankPlaces([converting, relevant], POOL, DEFAULT_FIT_SETTINGS, NOW).map((x) => x.id)).toEqual(["relevant", "converting"]);
  });
});
