/**
 * The date-rollover case, stated as a question from a real user:
 *
 *   "someone from USA can pay in dollar and it would be 2nd july instead of
 *    3rd july depending how much hours +/- it is"
 *
 * The second half of that is a scheduling question, and it is the one that
 * actually causes no-shows: a class at 08:00 on 3 July in Kolkata is 22:30 on
 * 2 JULY in New York. If the product shows only the canonical date, a learner
 * in the US reads "3 July", puts it in their calendar for their own 3 July,
 * and misses it by a day.
 *
 * These tests assert the arithmetic the UI depends on, so the guarantee is
 * pinned independently of how the component happens to render.
 */
import { describe, expect, it } from "vitest";

/** The same formatting contract `SessionTime` uses. */
function format(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
    timeZoneName: "short",
  }).format(instant);
}

const dayIn = (instant: Date, timeZone: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" })
    .format(instant);

describe("a class instant across timezones", () => {
  /**
   * 3 July 2026, 08:00 Asia/Kolkata. Kolkata is UTC+05:30, so that instant is
   * 02:30 UTC — and 22:30 on 2 July in New York (UTC-04:00 in July, EDT).
   */
  const instant = new Date("2026-07-03T02:30:00.000Z");

  it("is a DIFFERENT CALENDAR DAY in New York than in Kolkata", () => {
    expect(dayIn(instant, "Asia/Kolkata")).toBe("2026-07-03");
    expect(dayIn(instant, "America/New_York")).toBe("2026-07-02");
  });

  it("renders both, so neither party has to do the arithmetic", () => {
    const canonical = format(instant, "Asia/Kolkata");
    const viewer = format(instant, "America/New_York");
    expect(canonical).not.toBe(viewer);
    // The zone abbreviation is part of the output: "IST" / "EDT". Without it,
    // two times side by side are just confusing.
    expect(canonical).toMatch(/GMT\+5:30|IST/);
    expect(viewer).toMatch(/GMT-4|EDT/);
  });

  it("survives the US daylight-saving boundary, which India does not have", () => {
    /**
     * India has no DST; the US does. So the OFFSET between them changes twice
     * a year — 9.5 hours in winter, 10.5 in summer (Kolkata ahead). Any code
     * that stores an offset instead of an IANA name gets this wrong for half
     * the year, which is why the rule is "store IANA names, never offsets".
     */
    const january = new Date("2026-01-15T02:30:00.000Z");
    const july = new Date("2026-07-15T02:30:00.000Z");

    const offsetHours = (d: Date) => {
      const kolkata = new Date(d.toLocaleString("en-US", { timeZone: "Asia/Kolkata" }));
      const newYork = new Date(d.toLocaleString("en-US", { timeZone: "America/New_York" }));
      return Math.round(((kolkata.getTime() - newYork.getTime()) / 3_600_000) * 2) / 2;
    };

    expect(offsetHours(january)).toBe(10.5);  // EST
    expect(offsetHours(july)).toBe(9.5);      // EDT
  });

  it("puts a late-evening US learner on the previous day, not merely a different hour", () => {
    // The failure mode is a DATE error, not an hour error — an hour error is
    // survivable, a date error is a missed class.
    const cases: Array<[string, string]> = [
      ["America/Los_Angeles", "2026-07-02"],
      ["America/New_York", "2026-07-02"],
      ["Europe/London", "2026-07-03"],
      ["Asia/Kolkata", "2026-07-03"],
      ["Australia/Sydney", "2026-07-03"],
    ];
    for (const [zone, expected] of cases) {
      expect(dayIn(instant, zone), zone).toBe(expected);
    }
  });
});
