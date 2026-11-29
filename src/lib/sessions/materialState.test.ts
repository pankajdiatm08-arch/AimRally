import { describe, expect, it } from "vitest";
import { MATERIALS_GRACE_HOURS, materialDueBy, materialState } from "./materialState";

const H = 3_600_000;
const start = "2026-10-12T10:00:00.000Z";
const end = "2026-10-12T15:00:00.000Z";
const at = (iso: string, plusHours = 0) => Date.parse(iso) + plusHours * H;

describe("materialState — only late is late (9 Oct review)", () => {
  it("a file attached is 'added', whenever it is", () => {
    for (const now of [at(start, -48), at(end), at(end, 500)]) {
      expect(materialState({ hasFiles: true, startsAt: start, endsAt: end, now })).toBe("added");
    }
  });

  it("a promise marked delivered is delivered without a file — a file is never required", () => {
    for (const now of [at(end), at(end, MATERIALS_GRACE_HOURS + 500)]) {
      expect(materialState({ hasFiles: false, delivered: true, startsAt: start, endsAt: end, now })).toBe("delivered");
    }
  });

  it("before the class starts nothing is late", () => {
    expect(materialState({ hasFiles: false, startsAt: start, endsAt: end, now: at(start, -1) })).toBe("before_class");
  });

  it("during the class and inside the grace it is coming, not overdue", () => {
    expect(materialState({ hasFiles: false, startsAt: start, endsAt: end, now: at(start, 1) })).toBe("coming");
    expect(materialState({ hasFiles: false, startsAt: start, endsAt: end, now: at(end, MATERIALS_GRACE_HOURS - 1) })).toBe("coming");
  });

  it("past the class's end plus the grace, with no file, it is overdue", () => {
    expect(materialState({ hasFiles: false, startsAt: start, endsAt: end, now: at(end, MATERIALS_GRACE_HOURS) })).toBe("overdue");
  });

  it("unknown timing keeps the visible 'outstanding' mark rather than guessing 'not due'", () => {
    expect(materialState({ hasFiles: false, now: at(end) })).toBe("outstanding");
    expect(materialState({ hasFiles: false, startsAt: "not a date", endsAt: end, now: at(end) })).toBe("outstanding");
  });

  it("the due-by instant is the end plus the grace", () => {
    expect(materialDueBy(end)).toBe(new Date(at(end, MATERIALS_GRACE_HOURS)).toISOString());
    expect(materialDueBy(null)).toBeNull();
  });
});
