import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LearningRecommendation } from "@/lib/db";

/**
 * 227 — the recommendation path with both switches, through the real
 * `learningRecommendations` entry point. The store, the flag resolver and the
 * viewer's choice are replaced; the routing between them is the real code.
 */

const flagsOn = new Set<string>();
let personalized = false;
const resolveCalls = { n: 0 };

const repo = {
  listStrict: vi.fn(async (): Promise<LearningRecommendation[]> => []),
  listExplore: vi.fn(async (): Promise<LearningRecommendation[]> => []),
  listExploreClassic: vi.fn(async (): Promise<LearningRecommendation[]> => []),
};

vi.mock("@/lib/config/flags", () => ({
  isEnabled: (key: string) => Promise.resolve(flagsOn.has(key)),
}));

vi.mock("@/lib/db", () => ({
  store: () => ({
    recommendations: { listStrict: repo.listStrict, listExplore: repo.listExplore },
    personalization: { listExploreClassic: repo.listExploreClassic },
  }),
  DataError: class DataError extends Error {},
}));

vi.mock("./personalization", () => ({
  resolvePersonalization: async () => {
    resolveCalls.n += 1;
    return { adminOn: flagsOn.has("enableHyperPersonalRecommendations"), signedInLearner: true, choice: personalized, choiceKnown: true, active: personalized };
  },
}));

const { learningRecommendations } = await import("./service");
const { fellBackToClassic, keepExactMatches, personalizedLearningRecommendations } = await import("./personalized");

function row(title: string, id = title, totalCount = 3): LearningRecommendation {
  return { kind: "session", entityId: id, title, subtitle: "", href: `/sessions/${id}`, score: 1, rankReasons: [], metadata: {}, totalCount };
}

const SEARCH = { query: "sql basics", vertical: null, language: null, page: 1, limit: 10 };
const AUTOMATIC = { query: null, vertical: null, language: null, page: 1, limit: 10 };

beforeEach(() => {
  flagsOn.clear();
  flagsOn.add("enableSmartRecommendations");
  flagsOn.add("enableStrictDomainRecommendations");
  personalized = false;
  resolveCalls.n = 0;
  for (const fn of Object.values(repo)) fn.mockReset();
  repo.listStrict.mockResolvedValue([row("strict pick")]);
  repo.listExplore.mockResolvedValue([row("hyper pick")]);
  repo.listExploreClassic.mockResolvedValue([row("classic pick")]);
});

describe("admin OFF — the pre-227 path, and nothing new runs", () => {
  it("explicit search calls the existing explore exactly as before", async () => {
    const result = await learningRecommendations(SEARCH);
    expect(result.items.map((r) => r.title)).toEqual(["hyper pick"]);
    expect(repo.listExplore).toHaveBeenCalledWith({ query: "sql basics", vertical: null, language: null, limit: 10, offset: 0, useTone: false, useBehavior: false });
    expect(repo.listExploreClassic).not.toHaveBeenCalled();
    expect(resolveCalls.n).toBe(0);
  });

  it("automatic surfaces stay empty and read nothing", async () => {
    const result = await learningRecommendations(AUTOMATIC);
    expect(result).toEqual({ items: [], page: 1, limit: 10, total: 0, pages: 0 });
    expect(repo.listStrict).not.toHaveBeenCalled();
    expect(resolveCalls.n).toBe(0);
  });
});

describe("admin ON, learner has not opted in (null or false) — classic", () => {
  beforeEach(() => flagsOn.add("enableHyperPersonalRecommendations"));

  it("explicit search goes to the classic ranker and never to the hyper one", async () => {
    const result = await learningRecommendations(SEARCH);
    expect(result.items.map((r) => r.title)).toEqual(["classic pick"]);
    expect(repo.listExploreClassic).toHaveBeenCalledWith({ query: "sql basics", vertical: null, language: null, limit: 10, offset: 0 });
    expect(repo.listExplore).not.toHaveBeenCalled();
    expect(fellBackToClassic(result)).toBe(false);
  });

  it("automatic surfaces get what they get with admin off: nothing", async () => {
    const result = await learningRecommendations(AUTOMATIC);
    expect(result.items).toEqual([]);
    expect(repo.listStrict).not.toHaveBeenCalled();
  });
});

describe("admin ON + learner ON — personalized, with a classic safety net", () => {
  beforeEach(() => {
    flagsOn.add("enableHyperPersonalRecommendations");
    personalized = true;
  });

  it("explicit search takes the hyper path with the tone and behaviour flags", async () => {
    flagsOn.add("enableRecommendationBehaviorSignals");
    const result = await learningRecommendations(SEARCH);
    expect(result.items[0]?.title).toBe("hyper pick");
    expect(repo.listExplore).toHaveBeenCalledWith(expect.objectContaining({ useTone: false, useBehavior: true }));
  });

  it("automatic surfaces take the strict path", async () => {
    const result = await learningRecommendations(AUTOMATIC);
    expect(result.items.map((r) => r.title)).toEqual(["strict pick"]);
  });

  it("a THROWING hyper call serves classic results, flags the fallback, and does not throw", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    repo.listExplore.mockRejectedValue(new Error("42702 column reference is ambiguous"));
    const first = await learningRecommendations(SEARCH);
    const second = await learningRecommendations({ ...SEARCH, page: 2 });
    expect(first.items.map((r) => r.title)).toEqual(["classic pick"]);
    expect(second.items.map((r) => r.title)).toEqual(["classic pick"]);
    expect(fellBackToClassic(first)).toBe(true);
    expect(fellBackToClassic(second)).toBe(true);
    // Logged once per process, never surfaced to the page.
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it("a throwing strict call on an automatic surface degrades to classic (empty), flagged", async () => {
    repo.listStrict.mockRejectedValue(new Error("boom"));
    const result = await learningRecommendations(AUTOMATIC);
    expect(result.items).toEqual([]);
    expect(fellBackToClassic(result)).toBe(true);
  });

  it("if classic fails too, the page still gets an empty result rather than an error", async () => {
    repo.listExplore.mockRejectedValue(new Error("hyper down"));
    repo.listExploreClassic.mockRejectedValue(new Error("classic down"));
    const result = await learningRecommendations(SEARCH);
    expect(result.items).toEqual([]);
    expect(fellBackToClassic(result)).toBe(true);
  });
});

describe("personalizedLearningRecommendations with injected dependencies", () => {
  const deps = (over: Partial<Parameters<typeof personalizedLearningRecommendations>[1]> = {}) => ({
    active: async () => true,
    flag: async (key: string) => key === "enableStrictDomainRecommendations",
    listStrict: async () => [row("strict pick")],
    listExplore: async () => [row("hyper pick")],
    listExploreClassic: async () => [row("classic pick")],
    timeoutMs: 50,
    warn: () => {},
    ...over,
  });

  it("a hyper call that never answers falls back to classic at the timeout", async () => {
    const started = Date.now();
    const result = await personalizedLearningRecommendations(SEARCH, deps({ listExplore: () => new Promise(() => {}) }));
    expect(result.items.map((r) => r.title)).toEqual(["classic pick"]);
    expect(fellBackToClassic(result)).toBe(true);
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it("an unreadable personalization state is classic, not personalized", async () => {
    const listExplore = vi.fn(async () => [row("hyper pick")]);
    const result = await personalizedLearningRecommendations(SEARCH, deps({ active: async () => { throw new Error("pref read"); }, listExplore }));
    expect(result.items.map((r) => r.title)).toEqual(["classic pick"]);
    expect(listExplore).not.toHaveBeenCalled();
  });

  it("a strong exact match the personalized ranking lost is put back, first", async () => {
    const result = await personalizedLearningRecommendations(
      { ...SEARCH, query: "Solar Inverter  Troubleshooting" },
      deps({
        listExplore: async () => [row("Electrician basics", "a"), row("Wiring practice", "b")],
        listExploreClassic: async () => [row("solar inverter troubleshooting", "exact"), row("Electrician basics", "a")],
      }),
    );
    expect(result.items.map((r) => r.entityId)).toEqual(["exact", "a", "b"]);
  });
});

describe("keepExactMatches (pure)", () => {
  it("returns the personalized list untouched when nothing was lost", () => {
    const personal = [row("SQL basics", "x"), row("Excel", "y")];
    expect(keepExactMatches(personal, [row("SQL basics", "x")], "sql basics", 10)).toBe(personal);
  });

  it("only exact title matches are pinned — a partial match is left to ranking", () => {
    const out = keepExactMatches([row("Excel", "y")], [row("SQL basics for analysts", "p")], "sql basics", 10);
    expect(out.map((r) => r.entityId)).toEqual(["y"]);
  });

  it("keeps the page at its limit", () => {
    const personal = [row("a", "1"), row("b", "2"), row("c", "3")];
    const out = keepExactMatches(personal, [row("Exact", "e")], "exact", 3);
    expect(out.map((r) => r.entityId)).toEqual(["e", "1", "2"]);
  });

  it("an empty query pins nothing", () => {
    const personal = [row("a", "1")];
    expect(keepExactMatches(personal, [row("", "e")], "   ", 10)).toBe(personal);
  });

  // 10 Oct, owner suites S7 C16/D18/H32: an AI-linked class outscored the typed title.
  it("an exact match the personalized page holds LOWER DOWN is lifted to the front; the rest keep their order and the total", () => {
    const personal = [row("BPSC Mains — live answer-writing clinic", "linked", 14), row("BPSC Mains intensive", "x", 14),
      row("BPSC Mains answer structure — free walkthrough", "exact", 14), row("BPSC GS foundation", "y", 14)];
    const out = keepExactMatches(personal, [row("BPSC Mains answer structure — free walkthrough", "exact", 1)],
      "BPSC Mains answer structure — free walkthrough", 10);
    expect(out.map((r) => r.entityId)).toEqual(["exact", "linked", "x", "y"]);
    expect(out.every((r) => r.totalCount === 14)).toBe(true);
  });

  it("punctuation does not hide an exact title: hyphenated and unpunctuated forms lift it too (S7-N1)", () => {
    const personal = [row("Live clinic", "linked"), row("BPSC Mains answer structure — free walkthrough", "exact")];
    for (const typed of ["BPSC Mains answer structure - free walkthrough", "bpsc mains answer structure free walkthrough"]) {
      expect(keepExactMatches(personal, [], typed, 10).map((r) => r.entityId)).toEqual(["exact", "linked"]);
    }
  });

  it("a title that merely CONTAINS the query is not lifted", () => {
    const personal = [row("Live clinic", "a"), row("BPSC Mains answer structure — free walkthrough", "b")];
    expect(keepExactMatches(personal, [], "BPSC Mains", 10)).toBe(personal);
  });
});

describe("249 / #39 — the fallback keeps HYPER's eligibility", () => {
  beforeEach(() => {
    flagsOn.add("enableHyperPersonalRecommendations");
    personalized = true;
  });
  const finished = (title: string): LearningRecommendation => ({ ...row(title), metadata: { status: "completed" } });

  it("a finished class in the classic rows is not served to a personalised learner on fallback", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    repo.listExplore.mockRejectedValue(new Error("hyper down"));
    repo.listExploreClassic.mockResolvedValue([finished("sql basics — completed batch"), row("classic pick")]);
    const result = await learningRecommendations(SEARCH);
    expect(fellBackToClassic(result)).toBe(true);
    expect(result.items.map((r) => r.title)).toEqual(["classic pick"]);
  });

  it("nor put back as an exact match", async () => {
    repo.listExplore.mockResolvedValue([row("hyper pick")]);
    repo.listExploreClassic.mockResolvedValue([finished("sql basics")]);
    const result = await learningRecommendations(SEARCH);
    expect(result.items.map((r) => r.title)).toEqual(["hyper pick"]);
  });

  it("section rows from the ranker never reach items", async () => {
    repo.listExplore.mockResolvedValue([row("hyper pick"), { ...row("dearer"), metadata: { section: "above_budget" } }]);
    const result = await learningRecommendations(SEARCH);
    expect(result.items.map((r) => r.title)).toEqual(["hyper pick"]);
    expect(result.sections?.aboveBudget.map((r) => r.title)).toEqual(["dearer"]);
  });
});