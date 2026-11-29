import { describe, expect, it } from "vitest";
import { cardParts, cardPartsLabel } from "./cardParts";

const start = Date.parse("2026-10-09T10:00:00.000Z");
const plan = (n: number, minutes = 40) =>
  Array.from({ length: n }, (_, i) => ({
    startsAt: new Date(start + i * minutes * 60_000).toISOString(),
    endsAt: new Date(start + (i + 1) * minutes * 60_000).toISOString(),
  }));
const at = (minutes: number) => start + minutes * 60_000;

describe("cardParts", () => {
  it("is null for a class with no parts, so a card draws nothing", () => {
    expect(cardParts([], at(0))).toBeNull();
  });

  it("before the class: nothing done, nothing on", () => {
    const p = cardParts(plan(5), at(-60))!;
    expect(p).toEqual({ total: 5, done: 0, now: null });
    expect(cardPartsLabel(p)).toBe("5 parts");
  });

  it("mid-class: the parts behind it are done and the running one is named", () => {
    // 12 parts of 40 minutes, 190 minutes in → parts 1–4 done, part 5 running.
    const p = cardParts(plan(12), at(190))!;
    expect(p).toEqual({ total: 12, done: 4, now: 5 });
    expect(cardPartsLabel(p)).toBe("Part 5 of 12 is on now");
  });

  it("the boundary matches MilestoneProgress: a part ending exactly now is done", () => {
    const p = cardParts(plan(3), at(40))!;
    expect(p).toEqual({ total: 3, done: 1, now: 2 });
  });

  it("between parts (a gap in the plan) counts what is done without inventing a running part", () => {
    const gapped = [
      { startsAt: new Date(at(0)).toISOString(), endsAt: new Date(at(40)).toISOString() },
      { startsAt: new Date(at(100)).toISOString(), endsAt: new Date(at(140)).toISOString() },
    ];
    const p = cardParts(gapped, at(60))!;
    expect(p).toEqual({ total: 2, done: 1, now: null });
    expect(cardPartsLabel(p)).toBe("1 of 2 parts done");
  });

  it("after the class: all done", () => {
    const p = cardParts(plan(4), at(500))!;
    expect(cardPartsLabel(p)).toBe("All 4 parts done");
  });

  it("singular", () => {
    expect(cardPartsLabel({ total: 1, done: 0, now: null })).toBe("1 part");
    expect(cardPartsLabel({ total: 1, done: 1, now: null })).toBe("Part 1 of 1 done");
  });
});
