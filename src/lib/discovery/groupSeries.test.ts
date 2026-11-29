import { describe, expect, it } from "vitest";
import type { SeriesSummary, SessionSummary } from "@/lib/db";
import { groupBySeries } from "./groupSeries";

function session(
  overrides: Partial<SessionSummary> & { id: string; scheduledAt: string }
): SessionSummary {
  return {
    campaignId: null,
    mentorId: "mentor-1",
    title: "A class",
    verticalKey: "bpsc",
    description: null,
    pricePaise: 9900,
    mode: "video",
    language: "en",
    durationMinutes: 60,
    timezone: "Asia/Kolkata",
    floorLearners: 3,
    capacity: 20,
    status: "scheduled",
    visibility: "public",
    meetingLink: null,
    completedAt: null,
    mentorJoinedAt: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    seriesId: null,
    seriesIndex: null,
    engagementKind: "class",
    advisoryRequestId: null,
    experienceType: "class",
    free: false,
    enrolledCount: 0,
    attendedCount: 0,
    seatsLeft: 20,
    meetsFloor: false,
    ...overrides,
  };
}

function series(overrides: Partial<SeriesSummary> & { seriesId: string }): SeriesSummary {
  return {
    title: "A series",
    cadence: "weekly",
    occurrences: 6,
    pricePaise: 9900,
    nextAt: null,
    remaining: 5,
    enrolled: 0,
    ...overrides,
  };
}

describe("groupBySeries — I4 discovery dedup", () => {
  it("leaves ordinary, non-series sessions untouched: one card each", async () => {
    const sessions = [
      session({ id: "a", scheduledAt: "2026-02-01T10:00:00.000Z" }),
      session({ id: "b", scheduledAt: "2026-02-02T10:00:00.000Z" }),
    ];
    const cards = await groupBySeries(sessions, async () => null);

    expect(cards).toHaveLength(2);
    expect(cards.every((c) => c.kind === "single")).toBe(true);
  });

  it("collapses N occurrences of one series into exactly ONE card", async () => {
    const sessions = [
      session({ id: "s1", seriesId: "series-1", seriesIndex: 1, scheduledAt: "2026-02-08T10:00:00.000Z" }),
      session({ id: "s2", seriesId: "series-1", seriesIndex: 2, scheduledAt: "2026-02-01T10:00:00.000Z" }),
      session({ id: "s3", seriesId: "series-1", seriesIndex: 3, scheduledAt: "2026-02-15T10:00:00.000Z" }),
    ];
    const summary = series({ seriesId: "series-1", nextAt: "2026-02-01T10:00:00.000Z" });
    const cards = await groupBySeries(sessions, async (id) => (id === "series-1" ? summary : null));

    expect(cards).toHaveLength(1);
    const card = cards[0];
    if (!card || card.kind !== "series") throw new Error("expected a series card");
    // The EARLIEST occurrence is the sample, even though it was not first
    // in the input array — an out-of-order occurrence must not win.
    expect(card.sample.id).toBe("s2");
    expect(card.series).toBe(summary);
  });

  it("mixes singles and a series, all sorted by the relevant date", async () => {
    const sessions = [
      session({ id: "later", scheduledAt: "2026-03-01T00:00:00.000Z" }),
      session({ id: "s1", seriesId: "series-1", seriesIndex: 1, scheduledAt: "2026-02-10T00:00:00.000Z" }),
      session({ id: "s2", seriesId: "series-1", seriesIndex: 2, scheduledAt: "2026-02-17T00:00:00.000Z" }),
      session({ id: "earliest", scheduledAt: "2026-01-01T00:00:00.000Z" }),
    ];
    const summary = series({ seriesId: "series-1", nextAt: "2026-02-10T00:00:00.000Z" });
    const cards = await groupBySeries(sessions, async () => summary);

    expect(cards.map((c) => (c.kind === "single" ? c.session.id : "series-1"))).toEqual([
      "earliest",
      "series-1",
      "later",
    ]);
  });

  it("drops a series whose summary has vanished, rather than rendering broken", async () => {
    const sessions = [
      session({ id: "s1", seriesId: "gone", seriesIndex: 1, scheduledAt: "2026-02-01T00:00:00.000Z" }),
    ];
    const cards = await groupBySeries(sessions, async () => null);

    expect(cards).toHaveLength(0);
  });

  it("two distinct series stay as two separate cards, never merged", async () => {
    const sessions = [
      session({ id: "a1", seriesId: "series-a", seriesIndex: 1, scheduledAt: "2026-02-01T00:00:00.000Z" }),
      session({ id: "b1", seriesId: "series-b", seriesIndex: 1, scheduledAt: "2026-02-02T00:00:00.000Z" }),
    ];
    const cards = await groupBySeries(sessions, async (id) =>
      series({ seriesId: id, nextAt: id === "series-a" ? "2026-02-01T00:00:00.000Z" : "2026-02-02T00:00:00.000Z" })
    );

    expect(cards).toHaveLength(2);
    expect(cards.every((c) => c.kind === "series")).toBe(true);
  });
});
