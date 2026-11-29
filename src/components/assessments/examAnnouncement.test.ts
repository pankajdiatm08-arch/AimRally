import { describe, expect, it } from "vitest";
import { timeAnnouncement } from "./ExamRunner";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE EXAM CLOCK ANNOUNCES FIVE TIMES, NOT SIXTY
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  WHAT WAS WRONG. The visible countdown carried
 *      `aria-live={lowTime ? "assertive" : "off"}` with `lowTime` meaning
 *      "under a minute". The text changes every second, so a screen-reader
 *      candidate was interrupted sixty times during the final minute of an
 *      exam — assertive, so each interruption cut off whatever was being
 *      read, which is the question they were trying to answer. The comment
 *      above it said "Announced politely, and only when it matters". Both
 *      halves were false.
 *
 *  ⚠️  WHY A UNIT TEST AND NOT A SCREENSHOT. Nothing about this is visible.
 *      A shot of the exam screen looks identical before and after, and an
 *      axe scan passes either way — `aria-live="assertive"` on a changing
 *      node is valid ARIA, just cruel. The only way this stays fixed is an
 *      assertion that the string does NOT change between ticks.
 */
describe("timeAnnouncement", () => {
  it("says nothing at all with no timer", () => {
    expect(timeAnnouncement(null)).toBe("");
  });

  it("says nothing while there is plenty of time", () => {
    expect(timeAnnouncement(45 * 60_000)).toBe("");
    expect(timeAnnouncement(600_001)).toBe("");
  });

  it("speaks at each threshold, and describes the bucket honestly", () => {
    expect(timeAnnouncement(600_000)).toBe("Less than 10 minutes remaining");
    expect(timeAnnouncement(300_000)).toBe("Less than 5 minutes remaining");
    expect(timeAnnouncement(60_000)).toBe("Less than 1 minute remaining");
    expect(timeAnnouncement(30_000)).toBe("Less than 30 seconds remaining");
    expect(timeAnnouncement(10_000)).toBe("Less than 10 seconds remaining");
  });

  it("never overstates the time left", () => {
    // 6m40s is inside the ten-minute bucket. "10 minutes remaining" would be
    // a lie in the candidate's favour, which is the worst direction to lie
    // in during a timed exam.
    expect(timeAnnouncement(400_000)).toBe("Less than 10 minutes remaining");
    expect(timeAnnouncement(90_000)).toBe("Less than 5 minutes remaining");
  });

  /**
   * The assertion the whole change exists for. A live region announces when
   * its text CHANGES, so identical text across a second of ticking is
   * silence.
   */
  it("is silent between thresholds — the same string on every tick", () => {
    const finalMinute = [59_000, 45_000, 31_000];
    const said = new Set(finalMinute.map(timeAnnouncement));
    expect(said.size).toBe(1);
    expect([...said][0]).toBe("Less than 1 minute remaining");

    // And across a whole exam, second by second, it speaks five times.
    const everySecond: string[] = [];
    for (let ms = 45 * 60_000; ms >= 0; ms -= 1_000) everySecond.push(timeAnnouncement(ms));
    const transitions = everySecond.filter((s, i) => s !== "" && s !== everySecond[i - 1]);
    expect(transitions).toEqual([
      "Less than 10 minutes remaining",
      "Less than 5 minutes remaining",
      "Less than 1 minute remaining",
      "Less than 30 seconds remaining",
      "Less than 10 seconds remaining",
    ]);
  });

  it("keeps speaking as the clock runs out rather than going quiet", () => {
    // Zero still sits in the tightest bucket. Falling silent at the moment
    // of expiry would read as "the page died", not "time is up".
    expect(timeAnnouncement(0)).toBe("Less than 10 seconds remaining");
  });
});
