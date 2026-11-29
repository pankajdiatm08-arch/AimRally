import { describe, expect, it } from "vitest";
import { formatIndiaCalendarDay, indiaCalendarDay, indianFinancialYear } from "./financialYear";

/**
 * Pinned to the same instants as migration 264's PROOF 1 and 266's PROOF 4,
 * so the screen and the database cannot disagree about which year it is.
 */
describe("indianFinancialYear — the year turns when 1 April begins in India", () => {
  it("turns at 18:30 UTC on 31 March, not at midnight UTC", () => {
    expect(indianFinancialYear(Date.parse("2027-03-31T18:29:59Z"))).toBe("2026-27");
    expect(indianFinancialYear(Date.parse("2027-03-31T18:30:00Z"))).toBe("2027-28");
    expect(indianFinancialYear(Date.parse("2027-03-31T19:00:00Z"))).toBe("2027-28");
  });

  it("places 266's two statement payouts either side of the boundary", () => {
    expect(indianFinancialYear(new Date("2027-03-31T18:00:00Z"))).toBe("2026-27");
    expect(indianFinancialYear(new Date("2027-03-31T18:45:00Z"))).toBe("2027-28");
  });

  it("is ordinary away from the boundary", () => {
    expect(indianFinancialYear(Date.parse("2026-10-09T12:00:00Z"))).toBe("2026-27");
    expect(indianFinancialYear(Date.parse("2026-03-31T18:29:59Z"))).toBe("2025-26");
    expect(indianFinancialYear(Date.parse("2099-12-31T20:00:00Z"))).toBe("2099-00");
  });
});

describe("India calendar helpers", () => {
  it("keeps the two sides of an India midnight in their distinct days", () => {
    expect(indiaCalendarDay(new Date("2026-10-26T18:29:59Z"))).toBe("2026-10-26");
    expect(indiaCalendarDay(new Date("2026-10-26T18:30:00Z"))).toBe("2026-10-27");
  });

  it("formats a database calendar day in India, not in the browser's timezone", () => {
    expect(formatIndiaCalendarDay("2026-10-27")).toBe("27 Oct");
    expect(formatIndiaCalendarDay("not-a-day")).toBe("not-a-day");
  });
});
