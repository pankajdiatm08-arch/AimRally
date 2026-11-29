import { describe, expect, it } from "vitest";
import {
  entitledSeriesOccurrences,
  selectSeriesLiveEntry,
  type SeriesLiveEntryOccurrence,
} from "./seriesLiveEntry";

const NOW = new Date("2026-11-27T10:00:00.000Z");

function occurrence(
  id: string,
  overrides: Partial<SeriesLiveEntryOccurrence> = {},
): SeriesLiveEntryOccurrence {
  return {
    id,
    scheduledAt: "2026-11-27T12:00:00.000Z",
    durationMinutes: 60,
    status: "scheduled",
    seatsLeft: 10,
    roomOpen: false,
    ...overrides,
  };
}

describe("selectSeriesLiveEntry", () => {
  it("prefers the occurrence whose room is actually live", () => {
    const selected = selectSeriesLiveEntry([
      occurrence("upcoming"),
      occurrence("live", {
        scheduledAt: "2026-11-27T09:30:00.000Z",
        status: "live",
        roomOpen: true,
      }),
    ], NOW);

    expect(selected).toBe("live");
  });

  it("keeps a current class ahead of a later class while its room is opening", () => {
    const selected = selectSeriesLiveEntry([
      occurrence("later", { scheduledAt: "2026-11-27T12:00:00.000Z" }),
      occurrence("current", { scheduledAt: "2026-11-27T09:45:00.000Z" }),
    ], NOW);

    expect(selected).toBe("current");
  });

  it("skips terminal occurrences and chooses the nearest future class, including a full one", () => {
    const selected = selectSeriesLiveEntry([
      occurrence("finished", { scheduledAt: "2026-11-27T08:00:00.000Z", status: "completed" }),
      occurrence("cancelled", { scheduledAt: "2026-11-27T11:00:00.000Z", status: "cancelled" }),
      occurrence("later", { scheduledAt: "2026-11-27T13:00:00.000Z" }),
      occurrence("next", { scheduledAt: "2026-11-27T11:00:00.000Z", seatsLeft: 0 }),
    ], NOW);

    expect(selected).toBe("next");
  });

  it("returns no target after every occurrence is terminal", () => {
    expect(selectSeriesLiveEntry([
      occurrence("finished", { scheduledAt: "2026-11-27T08:00:00.000Z", status: "completed" }),
      occurrence("did-not-run", { scheduledAt: "2026-11-27T09:00:00.000Z", status: "not_held" }),
    ], NOW)).toBeNull();
  });
});

describe("entitledSeriesOccurrences", () => {
  it("chooses a later paid occurrence instead of an unauthorized current occurrence", async () => {
    const visible = await entitledSeriesOccurrences(
      [
        { ...occurrence("current", { scheduledAt: "2026-11-27T09:30:00.000Z", roomOpen: true }), mentorId: "mentor" },
        { ...occurrence("future", { scheduledAt: "2026-11-27T12:00:00.000Z" }), mentorId: "mentor" },
      ],
      "learner",
      async (sessionId) => sessionId === "future",
    );

    expect(visible.map((item) => item.id)).toEqual(["future"]);
    expect(selectSeriesLiveEntry(visible, NOW)).toBe("future");
  });

  it("does not treat another class with the same mentor as a series entitlement", async () => {
    const visible = await entitledSeriesOccurrences(
      [{ ...occurrence("series-current", { scheduledAt: "2026-11-27T09:30:00.000Z", roomOpen: true }), mentorId: "neha" }],
      "learner-with-nehas-other-class",
      async () => false,
    );

    expect(visible).toEqual([]);
    expect(selectSeriesLiveEntry(visible, NOW)).toBeNull();
  });
});
