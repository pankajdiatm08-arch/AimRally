import { describe, expect, it } from "vitest";
import {
  continuationHandoffRemainingMs,
  continuationPartStartedAtMs,
  continuationSchedule,
  continuationView,
  promptOnLoad,
  refreshDuePart,
  trappedDialogTabTarget,
} from "./continuation";

const T0 = Date.parse("2026-11-26T10:00:00.000Z");
const at = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();

describe("302 — what the class page shows before the next part", () => {
  it("nothing when there is no next part", () => {
    expect(continuationView(T0, null, null)).toEqual({ kind: "none" });
    expect(continuationView(T0, 2, null)).toEqual({ kind: "none" });
    expect(continuationView(T0, 2, "not a date")).toEqual({ kind: "none" });
  });

  it("nothing more than five minutes ahead, then a minute countdown", () => {
    expect(continuationView(T0, 2, at(25))).toEqual({ kind: "none" });
    expect(continuationView(T0, 2, at(5))).toEqual({ kind: "countdown", part: 2, minutesLeft: 5 });
    expect(continuationView(T0, 2, at(0.5))).toEqual({ kind: "countdown", part: 2, minutesLeft: 1 });
  });

  it("due — the explicit Join continuation action — at and after the start", () => {
    expect(continuationView(T0, 2, at(0))).toEqual({ kind: "due", part: 2 });
    expect(continuationView(T0, 3, at(-12))).toEqual({ kind: "due", part: 3 });
  });
});

describe("302 — prompting on page load", () => {
  it("prompts a browser that joined an earlier part, never a late joiner", () => {
    expect(promptOnLoad(2, 1)).toBe(2);
    expect(promptOnLoad(3, 2)).toBe(3);
    expect(promptOnLoad(2, null)).toBeNull();   // late joiner: the main button already goes to part 2
    expect(promptOnLoad(2, 2)).toBeNull();      // already moved
    expect(promptOnLoad(1, null)).toBeNull();
  });
});

describe("302 — refreshing an open tab at each meeting transition", () => {
  it("asks for one refresh per newly due part, including Part 3", () => {
    const dueTwo = continuationView(T0, 2, at(0));
    const dueThree = continuationView(T0, 3, at(0));

    expect(refreshDuePart(dueTwo, 0)).toBe(2);
    expect(refreshDuePart(dueTwo, 2)).toBeNull();
    expect(refreshDuePart(dueThree, 2)).toBe(3);
  });
});

describe("302 — the five-minute provider handoff window", () => {
  it("explains the overlap when Part 2 or 3 becomes available", () => {
    expect(continuationPartStartedAtMs(T0, 40, 2)).toBe(T0 + 35 * 60_000);
    expect(continuationPartStartedAtMs(T0, 40, 3)).toBe(T0 + 70 * 60_000);
    expect(continuationHandoffRemainingMs(T0 + 35 * 60_000, T0, 40, 2)).toBe(5 * 60_000);
    expect(continuationHandoffRemainingMs(T0 + 39 * 60_000, T0, 40, 2)).toBe(60_000);
    expect(continuationHandoffRemainingMs(T0 + 40 * 60_000, T0, 40, 2)).toBeNull();
    expect(continuationHandoffRemainingMs(T0 + 70 * 60_000, T0, 40, 3)).toBe(5 * 60_000);
  });
});

describe("302 — the setup screen's schedule", () => {
  it("part N opens (N−1) × (limit − 5) minutes in", () => {
    expect(continuationSchedule(40, 2)).toEqual([35, 70]);
    expect(continuationSchedule(60, 1)).toEqual([55]);
  });

  it("no schedule under a 10-minute limit or without continuations", () => {
    expect(continuationSchedule(8, 2)).toEqual([]);
    expect(continuationSchedule(null, 2)).toEqual([]);
    expect(continuationSchedule(40, 0)).toEqual([]);
  });
});

describe("302 continuation dialog keyboard boundary", () => {
  it("wraps Tab and Shift+Tab, and brings an escaped focus back inside", () => {
    const join = { id: "join" };
    const later = { id: "not-now" };
    const items = [join, later];

    expect(trappedDialogTabTarget(items, later, false)).toBe(join);
    expect(trappedDialogTabTarget(items, join, true)).toBe(later);
    expect(trappedDialogTabTarget(items, null, false)).toBe(join);
    expect(trappedDialogTabTarget(items, null, true)).toBe(later);
    expect(trappedDialogTabTarget(items, join, false)).toBeNull();
  });
});
