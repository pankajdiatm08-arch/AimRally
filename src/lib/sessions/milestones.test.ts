/**
 * Milestone authoring — the half of 029 that never existed in the product.
 *
 * No eligibility rule: a standalone class and a recurring series are both
 * free to split themselves into priced parts (119, reversed before it ever
 * ran — see that migration's own header for why a series precondition was
 * wrong for a table 029 already used on standalone sessions).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MockStore, type Row } from "./../db/mock/store";

const MENTOR = "00000000-0000-0000-0000-00000000mm01";
const OTHER = "00000000-0000-0000-0000-00000000mm02";
const SERIES = "55555555-5555-4555-8555-000000000001";
const SOLO = "11111111-1111-4111-8111-00000000solo";
const PART1 = "11111111-1111-4111-8111-000000000001";
const PART2 = "11111111-1111-4111-8111-000000000002";

let store: MockStore;
// Both default true in production (119's own migration) — this file tests
// milestones.ts's own logic, not flag resolution, which has its own tests.
let flagsOn: Set<string>;
// Matches the DB default (2, 20) — this file tests milestones.ts's own
// logic against whatever bounds are configured, not the settings RPC itself.
let autoSplitBounds: { minParts: number; maxParts: number };

// The service reaches the driver through `store()`, so the module is mocked
// to hand back this test's own MockStore-backed facade.
vi.mock("@/lib/db", async () => {
  const actual = await vi.importActual<typeof import("@/lib/db")>("@/lib/db");
  return {
    ...actual,
    store: () => currentFacade(),
  };
});

vi.mock("@/lib/config/flags", () => ({
  isEnabled: (key: string) => Promise.resolve(flagsOn.has(key)),
}));

let currentFacade: () => ReturnType<typeof buildFacade>;

function buildFacade() {
  const chapters = () => store.rows("session_chapters");
  return {
    sessions: {
      get: async (id: string) => {
        const s = store.rows("sessions").find((r) => r.id === id);
        return s ? {
          id: String(s.id), mentorId: String(s.mentor_id),
          seriesId: s.series_id == null ? null : String(s.series_id),
          pricePaise: Number(s.price_paise ?? 0),
          durationMinutes: Number(s.duration_minutes ?? 60),
        } : null;
      },
      listBySeries: async (seriesId: string) =>
        store.rows("sessions").filter((r) => r.series_id === seriesId),
    },
    liveDelivery: {
      chapters: async (sessionId: string) =>
        chapters()
          .filter((c) => c.session_id === sessionId)
          .sort((a, b) => Number(a.sort_order) - Number(b.sort_order))
          .map((c) => ({
            id: String(c.id), sessionId: String(c.session_id), title: String(c.title),
            description: null, sortOrder: Number(c.sort_order),
            pricePaise: Number(c.price_paise), durationMinutes: Number(c.duration_minutes),
          })),
      saveChapter: async (input: {
        id?: string | null; sessionId: string; title: string; pricePaise: number;
        durationMinutes: number; sortOrder: number;
      }) => {
        if (input.id) {
          const existing = chapters().find((c) => c.id === input.id && c.session_id === input.sessionId);
          if (!existing) throw new Error("No such milestone.");
          Object.assign(existing, {
            title: input.title, price_paise: input.pricePaise,
            duration_minutes: input.durationMinutes, sort_order: input.sortOrder,
          });
          return {
            id: String(existing.id), sessionId: input.sessionId, title: input.title, description: null,
            sortOrder: input.sortOrder, pricePaise: input.pricePaise, durationMinutes: input.durationMinutes,
          };
        }
        const row: Row = {
          id: `chapter-${chapters().length + 1}`,
          session_id: input.sessionId, title: input.title,
          price_paise: input.pricePaise, duration_minutes: input.durationMinutes,
          sort_order: input.sortOrder,
        };
        chapters().push(row);
        return {
          id: String(row.id), sessionId: input.sessionId, title: input.title, description: null,
          sortOrder: input.sortOrder, pricePaise: input.pricePaise,
          durationMinutes: input.durationMinutes,
        };
      },
      deleteChapter: async (sessionId: string, chapterId: string) => {
        const rows = chapters();
        const at = rows.findIndex((c) => c.id === chapterId && c.session_id === sessionId);
        if (at >= 0) rows.splice(at, 1);
      },
      autoSplitSettings: async () => autoSplitBounds,
      adminSetAutoSplitSettings: async (input: { minParts: number; maxParts: number }) => {
        autoSplitBounds = { minParts: input.minParts, maxParts: input.maxParts };
      },
    },
  };
}

beforeEach(() => {
  store = new MockStore();
  currentFacade = buildFacade;
  flagsOn = new Set(["enableStandaloneChapterPricing", "enableSeriesMilestones", "enableMilestoneAutoSplit"]);
  autoSplitBounds = { minParts: 2, maxParts: 20 };
  store.rows("session_series").push({ id: SERIES, mentor_id: MENTOR, title: "BPSC evenings" });
  store.rows("sessions").push(
    { id: PART1, mentor_id: MENTOR, series_id: SERIES, series_index: 1, status: "scheduled", price_paise: 30000, duration_minutes: 60 },
    { id: PART2, mentor_id: MENTOR, series_id: SERIES, series_index: 2, status: "scheduled", price_paise: 30000, duration_minutes: 60 },
    // A standalone class — no series, but still free to sell itself in parts.
    { id: SOLO, mentor_id: MENTOR, series_id: null, status: "scheduled", price_paise: 100000, duration_minutes: 100 }
  );
});

// Imported after the mock is registered.
const { listMilestones, saveMilestone, removeMilestone, autoSplitMilestones, splitPriceInRupees } = await import("./milestones");

describe("who may have milestones", () => {
  it("allows a standalone class — 029's own example is a single class sold in priced parts", async () => {
    const saved = await saveMilestone({
      sessionId: SOLO, mentorId: MENTOR, title: "Polity", pricePaise: 30000, durationMinutes: 30,
    });
    expect(saved.title).toBe("Polity");
  });

  it("allows a series with only one occurrence — recurrence is not a precondition either", async () => {
    store.rows("sessions").splice(1, 1); // drop PART2
    const saved = await saveMilestone({
      sessionId: PART1, mentorId: MENTOR, title: "Polity", pricePaise: 30000, durationMinutes: 30,
    });
    expect(saved.title).toBe("Polity");
  });

  it("allows a class that runs more than once", async () => {
    const saved = await saveMilestone({
      sessionId: PART1, mentorId: MENTOR, title: "Polity", pricePaise: 30000, durationMinutes: 30,
    });
    expect(saved.title).toBe("Polity");
  });

  it("refuses a mentor who does not own the class", async () => {
    await expect(saveMilestone({
      sessionId: PART1, mentorId: OTHER, title: "Polity", pricePaise: 30000, durationMinutes: 30,
    })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("each shape has its own admin switch (119)", () => {
  it("refuses authoring on a standalone class when enableStandaloneChapterPricing is off, without touching the series switch", async () => {
    flagsOn.delete("enableStandaloneChapterPricing");
    await expect(saveMilestone({
      sessionId: SOLO, mentorId: MENTOR, title: "Polity", pricePaise: 30000, durationMinutes: 30,
    })).rejects.toMatchObject({ code: "FEATURE_DISABLED" });

    // The other shape's switch is untouched.
    const saved = await saveMilestone({
      sessionId: PART1, mentorId: MENTOR, title: "Polity", pricePaise: 30000, durationMinutes: 30,
    });
    expect(saved.title).toBe("Polity");
  });

  it("refuses authoring on a series class when enableSeriesMilestones is off, without touching the standalone switch", async () => {
    flagsOn.delete("enableSeriesMilestones");
    await expect(saveMilestone({
      sessionId: PART1, mentorId: MENTOR, title: "Polity", pricePaise: 30000, durationMinutes: 30,
    })).rejects.toMatchObject({ code: "FEATURE_DISABLED" });

    const saved = await saveMilestone({
      sessionId: SOLO, mentorId: MENTOR, title: "Polity", pricePaise: 30000, durationMinutes: 30,
    });
    expect(saved.title).toBe("Polity");
  });

  it("still refuses removal while the shape's switch is off — the same authoring gate covers both", async () => {
    const saved = await saveMilestone({
      sessionId: SOLO, mentorId: MENTOR, title: "Polity", pricePaise: 30000, durationMinutes: 30,
    });
    flagsOn.delete("enableStandaloneChapterPricing");
    await expect(removeMilestone({ sessionId: SOLO, mentorId: MENTOR, milestoneId: saved.id }))
      .rejects.toMatchObject({ code: "FEATURE_DISABLED" });
  });

  it("keeps reading available even while the switch is off — an existing timetable does not disappear", async () => {
    await saveMilestone({ sessionId: SOLO, mentorId: MENTOR, title: "Polity", pricePaise: 30000, durationMinutes: 30 });
    flagsOn.delete("enableStandaloneChapterPricing");

    const plan = await listMilestones(SOLO);
    expect(plan.enabled).toBe(false);
    expect(plan.milestones.map((m) => m.title)).toEqual(["Polity"]);
  });
});

describe("authoring", () => {
  it("appends a new part at the end, so an existing timetable does not shift", async () => {
    await saveMilestone({ sessionId: PART1, mentorId: MENTOR, title: "Polity", pricePaise: 30000, durationMinutes: 30 });
    await saveMilestone({ sessionId: PART1, mentorId: MENTOR, title: "Economy", pricePaise: 20000, durationMinutes: 45 });

    const plan = await listMilestones(PART1);
    expect(plan.milestones.map((m) => m.title)).toEqual(["Polity", "Economy"]);
    expect(plan.milestones.map((m) => m.sortOrder)).toEqual([1, 2]);
  });

  it("totals price and minutes, so a mentor can see the shape at a glance", async () => {
    await saveMilestone({ sessionId: PART1, mentorId: MENTOR, title: "Polity", pricePaise: 30000, durationMinutes: 30 });
    await saveMilestone({ sessionId: PART1, mentorId: MENTOR, title: "Economy", pricePaise: 20000, durationMinutes: 45 });

    const plan = await listMilestones(PART1);
    expect(plan.totalPaise).toBe(50000);
    expect(plan.totalMinutes).toBe(75);
  });

  it("keeps a free part free — zero is a legitimate price", async () => {
    const saved = await saveMilestone({
      sessionId: PART1, mentorId: MENTOR, title: "Intro", pricePaise: 0, durationMinutes: 15,
    });
    expect(saved.pricePaise).toBe(0);
  });

  it("removes a part, and only the owner may", async () => {
    const saved = await saveMilestone({
      sessionId: PART1, mentorId: MENTOR, title: "Polity", pricePaise: 30000, durationMinutes: 30,
    });

    await expect(removeMilestone({ sessionId: PART1, mentorId: OTHER, milestoneId: saved.id }))
      .rejects.toMatchObject({ code: "FORBIDDEN" });
    expect((await listMilestones(PART1)).milestones).toHaveLength(1);

    await removeMilestone({ sessionId: PART1, mentorId: MENTOR, milestoneId: saved.id });
    expect((await listMilestones(PART1)).milestones).toHaveLength(0);
  });
});

describe("splitPriceInRupees — friendly prices that still add up exactly", () => {
  it("₹1,899 into five is ₹380 ×4 and ₹379, never ₹379.80", () => {
    expect(splitPriceInRupees(189900, 5)).toEqual([38000, 38000, 38000, 38000, 37900]);
  });
  it("paise in the whole price land on the last part only", () => {
    expect(splitPriceInRupees(100050, 4)).toEqual([25000, 25000, 25000, 25050]);
  });
  it("always reconciles to the whole, for every total and part count", () => {
    for (const total of [0, 99, 100, 189900, 99999, 123456]) {
      for (let parts = 1; parts <= 20; parts++) {
        const shares = splitPriceInRupees(total, parts);
        expect(shares).toHaveLength(parts);
        expect(shares.reduce((a, b) => a + b, 0), `${total}/${parts}`).toBe(total);
        expect(shares.every((s) => Number.isInteger(s) && s >= 0)).toBe(true);
      }
    }
  });
});

describe("auto-split — a convenience over manual authoring, not a separate pricing model", () => {
  it("divides the session's own price and duration evenly, exactly, in integer paise", async () => {
    // SOLO: price_paise 100000, duration_minutes 100.
    const created = await autoSplitMilestones({ sessionId: SOLO, mentorId: MENTOR, parts: 3 });
    expect(created).toHaveLength(3);
    // ₹1,000 into 3 in WHOLE RUPEES: 333 each, the leftover rupee on the
    // first part (9 Oct: never ₹333.33 / ₹333.34).
    expect(created.map((m) => m.pricePaise)).toEqual([33400, 33300, 33300]);
    expect(created.reduce((sum, m) => sum + m.pricePaise, 0)).toBe(100000);
    // floor(100/3) = 33, remainder 1 goes to the last share.
    expect(created.map((m) => m.durationMinutes)).toEqual([33, 33, 34]);
    expect(created.reduce((sum, m) => sum + m.durationMinutes, 0)).toBe(100);
  });

  /**
   * ⚠️  THE PART COUNT IS NOT THE ONLY BOUND. `session_chapters.duration_minutes`
   *     is `check (between 5 and 480)` in SQL (029), and the mock driver
   *     enforces unique constraints but NOT check constraints — so without a
   *     service-side guard this passes every test and fails only against real
   *     Postgres, as an unmapped constraint error rather than something a
   *     mentor can act on.
   */
  it("refuses a split that would make parts shorter than the 5-minute floor", async () => {
    // SOLO is 100 minutes: 100/5 = 20 parts is the most that can work, and the
    // configured maximum (20) does not know that.
    await expect(autoSplitMilestones({ sessionId: SOLO, mentorId: MENTOR, parts: 21 }))
      .rejects.toMatchObject({ code: "VALIDATION_FAILED" });

    // PART1 is 60 minutes, so 20 parts would be 3 minutes each — inside the
    // configured bound and outside what the database will accept.
    await expect(autoSplitMilestones({ sessionId: PART1, mentorId: MENTOR, parts: 20 }))
      .rejects.toMatchObject({ code: "VALIDATION_FAILED" });

    // And it names the number that actually works, because "2 to 20 parts" is
    // useless advice when this class only supports 12.
    await expect(autoSplitMilestones({ sessionId: PART1, mentorId: MENTOR, parts: 20 }))
      .rejects.toThrow(/at most 12 parts/);
  });

  it("still allows the largest split the duration genuinely supports", async () => {
    // Exactly at the floor: 60 minutes into 12 parts of 5.
    const created = await autoSplitMilestones({ sessionId: PART1, mentorId: MENTOR, parts: 12 });
    expect(created).toHaveLength(12);
    expect(created.every((m) => m.durationMinutes >= 5)).toBe(true);
    expect(created.reduce((sum, m) => sum + m.durationMinutes, 0)).toBe(60);
  });

  it("appends after any existing parts, rather than replacing them", async () => {
    await saveMilestone({ sessionId: SOLO, mentorId: MENTOR, title: "Intro", pricePaise: 0, durationMinutes: 10 });
    const created = await autoSplitMilestones({ sessionId: SOLO, mentorId: MENTOR, parts: 2 });

    const plan = await listMilestones(SOLO);
    expect(plan.milestones.map((m) => m.title)).toEqual(["Intro", "Part 2", "Part 3"]);
    expect(created.map((m) => m.sortOrder)).toEqual([2, 3]);
  });

  it("is a separate switch from both authoring flags — off refuses even while authoring is on", async () => {
    flagsOn.delete("enableMilestoneAutoSplit");
    await expect(autoSplitMilestones({ sessionId: SOLO, mentorId: MENTOR, parts: 3 }))
      .rejects.toMatchObject({ code: "FEATURE_DISABLED" });

    // Manual authoring is untouched by the auto-split switch.
    const saved = await saveMilestone({
      sessionId: SOLO, mentorId: MENTOR, title: "Polity", pricePaise: 30000, durationMinutes: 30,
    });
    expect(saved.title).toBe("Polity");
  });

  it("still refuses when the shape's own authoring switch is off, regardless of the auto-split switch", async () => {
    flagsOn.delete("enableStandaloneChapterPricing");
    await expect(autoSplitMilestones({ sessionId: SOLO, mentorId: MENTOR, parts: 3 }))
      .rejects.toMatchObject({ code: "FEATURE_DISABLED" });
  });

  it("refuses a non-owner", async () => {
    await expect(autoSplitMilestones({ sessionId: SOLO, mentorId: OTHER, parts: 3 }))
      .rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("refuses fewer parts than the configured minimum, or more than the configured maximum (default 2–20)", async () => {
    await expect(autoSplitMilestones({ sessionId: SOLO, mentorId: MENTOR, parts: 1 }))
      .rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    await expect(autoSplitMilestones({ sessionId: SOLO, mentorId: MENTOR, parts: 21 }))
      .rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  });

  it("the bound is admin-CONFIGURABLE, not a hardcoded constant — an operator's setting is what is actually enforced", async () => {
    autoSplitBounds = { minParts: 5, maxParts: 5 };
    await expect(autoSplitMilestones({ sessionId: SOLO, mentorId: MENTOR, parts: 3 }))
      .rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    const created = await autoSplitMilestones({ sessionId: SOLO, mentorId: MENTOR, parts: 5 });
    expect(created).toHaveLength(5);
  });

  it("a created part is ordinary afterward — overriding its price works through saveMilestone like any other part", async () => {
    const [first] = await autoSplitMilestones({ sessionId: SOLO, mentorId: MENTOR, parts: 2 });
    const overridden = await saveMilestone({
      sessionId: SOLO, mentorId: MENTOR, id: first!.id, title: "Polity (overridden)", pricePaise: 99, durationMinutes: 5,
    });
    expect(overridden.pricePaise).toBe(99);
  });
});
