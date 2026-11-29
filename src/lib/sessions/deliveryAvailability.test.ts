import { describe, expect, it } from "vitest";
import { deliveryAvailability } from "./deliveryAvailability";

const part = "2026-10-11T12:40:00.000Z";
const t = (iso: string) => Date.parse(iso);

describe("deliveryAvailability — the same branches as part_delivery_verdict (258)", () => {
  it("before the part starts: not yet, and says when", () => {
    expect(deliveryAvailability({ status: "scheduled", startsAt: part, partnerLastSeenAt: null, now: t("2026-10-09T10:00:00Z") }))
      .toEqual({ state: "not_started", startsAt: part });
  });
  it("a class that did not run can never be marked, even later", () => {
    for (const status of ["cancelled", "mentor_no_show", "not_held"]) {
      expect(deliveryAvailability({ status, startsAt: part, partnerLastSeenAt: null, now: t("2026-10-12T00:00:00Z") }).state).toBe("did_not_run");
    }
  });
  it("after the start but the room was never opened: teach it first", () => {
    expect(deliveryAvailability({ status: "scheduled", startsAt: part, partnerLastSeenAt: null, now: t("2026-10-11T13:00:00Z") }).state).toBe("never_opened");
  });
  it("the room ran but no partner was in it after the part began", () => {
    expect(deliveryAvailability({ status: "live", startsAt: part, partnerLastSeenAt: "2026-10-11T12:30:00Z", now: t("2026-10-11T13:00:00Z") }).state).toBe("not_present");
    expect(deliveryAvailability({ status: "completed", startsAt: part, partnerLastSeenAt: null, now: t("2026-10-11T13:00:00Z") }).state).toBe("not_present");
  });
  it("ready once the part began, the class ran and a partner was present after it began", () => {
    expect(deliveryAvailability({ status: "live", startsAt: part, partnerLastSeenAt: "2026-10-11T12:50:00Z", now: t("2026-10-11T13:00:00Z") }).state).toBe("ready");
    expect(deliveryAvailability({ status: "completed", startsAt: part, partnerLastSeenAt: "2026-10-11T14:00:00Z", now: t("2026-10-13T00:00:00Z") }).state).toBe("ready");
  });
  it("per part: Part 1 of a long course is ready while Part 2 is not", () => {
    const now = t("2026-10-11T13:30:00Z"), seen = "2026-10-11T13:20:00Z";
    expect(deliveryAvailability({ status: "live", startsAt: "2026-10-11T12:40:00Z", partnerLastSeenAt: seen, now }).state).toBe("ready");
    expect(deliveryAvailability({ status: "live", startsAt: "2026-10-18T12:40:00Z", partnerLastSeenAt: seen, now }).state).toBe("not_started");
  });
});
