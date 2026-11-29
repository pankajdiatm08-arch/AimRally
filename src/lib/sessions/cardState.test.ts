import { describe, expect, it } from "vitest";
import { classState, CLASS_STATE_LABEL, type ClassStateInput } from "./classState";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  A TERMINAL CLASS NEVER SHOWS RECRUITMENT OR CAPACITY
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  REGRESSION TEST FOR A DEFECT FOUND IN THE SCREENSHOT SET:
 *
 *          CANCELLED: BHU entrance clinic
 *          NEEDS LEARNERS · 0 joined · 10 seats left
 *          Needs 2 more to run.                       Open →
 *
 *      `SessionCard.stateOf` re-derived the state with its own ladder —
 *      live → completed → full → !meetsFloor → upcoming — and had NO
 *      `cancelled` branch, so a called-off class fell through to "needs
 *      learners". A mentor no-show did the same. A FINISHED class printed
 *      "7 seats left" because the capacity line sat outside the state check
 *      altogether.
 *
 *      `classState` exists precisely so surfaces stop deciding separately,
 *      and the card was the surface still deciding separately. These cases
 *      assert the rule that made it wrong, so the next person to add a
 *      branch has to keep it.
 */

const AN_HOUR = 3_600_000;
const NOW = new Date("2026-09-14T12:00:00.000Z");

function input(over: Partial<ClassStateInput> = {}): ClassStateInput {
  return {
    scheduledAt: new Date(NOW.getTime() + 24 * AN_HOUR).toISOString(),
    durationMinutes: 60,
    status: "scheduled",
    seatsLeft: 10,
    ...over,
  };
}

/** The card's rule, stated once: capacity is a fact only while on sale. */
const recruiting = (i: ClassStateInput) => {
  const s = classState(i, NOW);
  return s === "open" || s === "full";
};

describe("terminal classes stop selling", () => {
  it("a CANCELLED class is cancelled, not 'needs learners'", () => {
    // The reported card: cancelled, below floor, seats nominally free.
    const i = input({ status: "cancelled", seatsLeft: 10 });

    expect(classState(i, NOW)).toBe("cancelled");
    expect(recruiting(i), "no seats, no 'needs N more to run', no 'Open'").toBe(false);
  });

  it("a cancelled class stays cancelled even once its slot has passed", () => {
    const i = input({
      status: "cancelled",
      scheduledAt: new Date(NOW.getTime() - 48 * AN_HOUR).toISOString(),
    });

    // Not "completed" — it never ran, and telling a learner it finished is
    // a different and worse lie than telling them it is open.
    expect(classState(i, NOW)).toBe("cancelled");
    expect(CLASS_STATE_LABEL[classState(i, NOW)]).toBe("Cancelled");
  });

  it("a FINISHED class shows no seats — the '7 seats left' defect", () => {
    const i = input({
      scheduledAt: new Date(NOW.getTime() - 5 * AN_HOUR).toISOString(),
      durationMinutes: 90,
      seatsLeft: 7,
    });

    expect(classState(i, NOW)).toBe("completed");
    expect(recruiting(i)).toBe(false);
  });

  it("a class marked completed while its clock says otherwise is still finished", () => {
    const i = input({ status: "completed", seatsLeft: 7 });

    expect(classState(i, NOW)).toBe("completed");
    expect(recruiting(i)).toBe(false);
  });

  it("a class UNDER WAY does not ask for two more learners", () => {
    /*
     * The mentor no-show case renders here too: the class started, nobody
     * turned up, and the card was still recruiting for it.
     */
    const i = input({
      scheduledAt: new Date(NOW.getTime() - 30 * 60_000).toISOString(),
      durationMinutes: 120,
      seatsLeft: 9,
    });

    expect(classState(i, NOW)).toBe("in_progress");
    expect(recruiting(i), "'needs 1 more to run' is false once it is running").toBe(false);
  });

  it("still recruits for a class that has not started and has seats", () => {
    // The fix must not silence the states where capacity IS the point.
    const i = input({ seatsLeft: 4 });

    expect(classState(i, NOW)).toBe("open");
    expect(recruiting(i)).toBe(true);
  });

  it("still shows a full upcoming class as full", () => {
    const i = input({ seatsLeft: 0 });

    expect(classState(i, NOW)).toBe("full");
    expect(recruiting(i)).toBe(true);
  });

  it("cancellation outranks every other signal", () => {
    /*
     * The ladder's order was the bug. Whatever else is true — full, below
     * floor, already elapsed — cancelled wins.
     */
    for (const over of [
      { seatsLeft: 0 },
      { seatsLeft: 10 },
      { scheduledAt: new Date(NOW.getTime() - 100 * AN_HOUR).toISOString() },
      { status: "cancelled", durationMinutes: 0 },
    ]) {
      expect(classState(input({ ...over, status: "cancelled" }), NOW)).toBe("cancelled");
    }
  });

  it("every state resolves to exactly one label", () => {
    // A card that renders a state with no word for it shows a bare colour,
    // which is the thing the card's own header forbids.
    for (const i of [
      input(),
      input({ seatsLeft: 0 }),
      input({ status: "cancelled" }),
      input({ status: "completed" }),
      input({ scheduledAt: new Date(NOW.getTime() - 10 * 60_000).toISOString() }),
    ]) {
      expect(CLASS_STATE_LABEL[classState(i, NOW)]).toBeTruthy();
    }
  });
});
