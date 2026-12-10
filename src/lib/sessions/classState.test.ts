import { describe, expect, it } from "vitest";
import {
  CLASS_STATE_HINT, CLASS_STATE_LABEL, SEARCHABLE_CLASS_STATES,
  LIVE_OVERRUN_GRACE_MS, classState, isRunningLive, isSearchableClassState, type ClassState,
} from "./classState";
import { sellableState, unsellableNotice } from "./sellable";

/**
 * ⚠️  THE INVARIANT THIS FILE EXISTS FOR:
 *
 *         classState → purchasable? → notice → copy
 *
 *     must be ONE story. Every defect in this area has been two surfaces
 *     each correct alone and contradicting each other: `MilestoneProgress`
 *     vs the class page ("11 seats left · will run" on a finished class),
 *     search vs the catalogue (2 enrolled vs 0), the card vs the API.
 *
 *     Requested by the owner's reviewer as a regression matrix rather than
 *     scattered assertions, and they were right to ask for it in one place.
 */
const HOUR = 3_600_000;
const now = new Date("2026-09-13T12:00:00.000Z");
const at = (h: number) => new Date(now.getTime() + h * HOUR).toISOString();

const base = { durationMinutes: 90, status: "scheduled", seatsLeft: 5 };

describe("classState", () => {
  it("is open before it starts with seats free", () => {
    expect(classState({ ...base, scheduledAt: at(24) }, now)).toBe("open");
  });

  it("is full before it starts with no seats", () => {
    expect(classState({ ...base, scheduledAt: at(24), seatsLeft: 0 }, now)).toBe("full");
  });

  it("is in progress once started, even with no seats", () => {
    /*
     * "Full" is a statement about whether you can still BUY. Once a class is
     * running, that question is answered by the late-join window instead, so
     * reporting "Full" there would describe the wrong thing.
     */
    expect(classState({ ...base, scheduledAt: at(-0.5), seatsLeft: 0 }, now)).toBe("in_progress");
  });

  it("does not treat a stale live status as started before the scheduled time", () => {
    expect(classState({ ...base, status: "live", scheduledAt: at(1) }, now)).toBe("open");
  });

  it("is completed once every part has run, whatever `status` says", () => {
    // The defect 186 exists for: a finished class still marked `scheduled`.
    expect(classState({ ...base, scheduledAt: at(-72) }, now)).toBe("completed");
  });

  it("is completed when the mentor declared it so, before its own end", () => {
    expect(classState({ ...base, scheduledAt: at(24), status: "completed" }, now)).toBe("completed");
  });

  it("is cancelled ahead of everything else", () => {
    expect(classState({ ...base, scheduledAt: at(-72), status: "cancelled" }, now)).toBe("cancelled");
  });

  it("uses the LATER of the class duration and its parts", () => {
    expect(classState({
      ...base, scheduledAt: at(-2), durationMinutes: 30,
      milestones: [{ endsAt: at(+1) }],
    }, now)).toBe("in_progress");
  });
});

/**
 * ⚠️  ONE STORY, NOT TWO FUNCTIONS THAT HAPPEN TO AGREE TODAY.
 *
 *     `sellableState` is derived FROM `classState`, so this asserts the
 *     derivation rather than a coincidence. If somebody adds a sixth state,
 *     the exhaustive switch fails the build before this test ever runs —
 *     which is the point.
 */
describe("classState governs purchasability", () => {
  const cases: { label: string; input: Parameters<typeof classState>[0]; state: ClassState }[] = [
    { label: "upcoming with seats", input: { ...base, scheduledAt: at(24) }, state: "open" },
    { label: "upcoming, sold out", input: { ...base, scheduledAt: at(24), seatsLeft: 0 }, state: "full" },
    { label: "under way", input: { ...base, scheduledAt: at(-0.5) }, state: "in_progress" },
    { label: "already run", input: { ...base, scheduledAt: at(-72) }, state: "completed" },
    { label: "cancelled", input: { ...base, scheduledAt: at(24), status: "cancelled" }, state: "cancelled" },
    /*
     * The two failure statuses 015 has carried since scheduling shipped,
     * and which this function ignored until a screenshot review found a
     * no-show badged FINISHED. Both are checked BEFORE the elapsed clock,
     * so an undelivered class does not become a delivered one when its
     * slot passes.
     */
    { label: "mentor did not show", input: { ...base, scheduledAt: at(-72), status: "mentor_no_show" }, state: "did_not_run" },
    { label: "never held", input: { ...base, scheduledAt: at(-72), status: "not_held" }, state: "did_not_run" },
    { label: "no-show before its slot has even passed", input: { ...base, scheduledAt: at(24), status: "mentor_no_show" }, state: "did_not_run" },
  ];

  const PURCHASABLE: Record<ClassState, boolean> = {
    open: true,
    // Under way is purchasable: late joining is a real product (043/119).
    in_progress: true,
    full: false,
    completed: false,
    // Nothing to sell in a class that did not happen — and unlike
    // `completed`, somebody is probably owed a refund.
    did_not_run: false,
    cancelled: false,
  };

  for (const c of cases) {
    it(`${c.label}: state and purchasability agree`, () => {
      const state = classState(c.input, now);
      expect(state, c.label).toBe(c.state);

      const verdict = sellableState({
        scheduledAt: c.input.scheduledAt,
        durationMinutes: c.input.durationMinutes,
        status: c.input.status,
        seatsLeft: c.input.seatsLeft,
        milestones: c.input.milestones,
      }, now);

      expect(verdict.sellable, `${c.label} must be ${PURCHASABLE[state] ? "" : "un"}purchasable`)
        .toBe(PURCHASABLE[state]);

      // A refusal always carries a reason, and a sale never does. A card
      // that cannot explain itself is how "sold out" ends up on a class
      // that simply finished.
      if (verdict.sellable) expect(verdict.reason).toBeNull();
      else expect(verdict.reason).not.toBeNull();
    });
  }

  it("every unsellable reason has copy, and only 'full' implies scarcity", () => {
    for (const reason of ["cancelled", "completed", "finished", "full"] as const) {
      const { heading, detail } = unsellableNotice(reason);
      expect(heading.length, reason).toBeGreaterThan(0);
      expect(detail.length, reason).toBeGreaterThan(0);

      const text = `${heading} ${detail}`.toLowerCase();
      // Never a price on something that cannot be bought, whatever the reason.
      expect(text, reason).not.toContain("₹");

      if (reason === "full") {
        // The one case where a waitlist is a real answer rather than a
        // consolation prize.
        expect(text).toMatch(/seat|waitlist/);
      } else {
        // Scarcity language on a finished class sends somebody away to wait
        // for a seat that will never appear.
        for (const forbidden of ["sold out", "seats left", "hurry", "book now"]) {
          expect(text, `"${forbidden}" in the ${reason} notice`).not.toContain(forbidden);
        }
      }
    }
  });
});

describe("the vocabulary is complete and unambiguous", () => {
  it("labels and hints exist for every state", () => {
    for (const state of Object.keys(CLASS_STATE_LABEL) as ClassState[]) {
      expect(CLASS_STATE_LABEL[state]?.length, state).toBeGreaterThan(0);
      expect(CLASS_STATE_HINT[state]?.length, state).toBeGreaterThan(0);
    }
  });

  it("never calls an in-progress class 'Live'", () => {
    /*
     * `live` is a real and DIFFERENT thing here — a room that is open — and
     * a class can be under way with no room open at all. Two meanings for
     * one word on the same screen is how somebody clicks Join and finds
     * nothing there.
     */
    for (const state of Object.keys(CLASS_STATE_LABEL) as ClassState[]) {
      expect(CLASS_STATE_LABEL[state].toLowerCase(), state).not.toBe("live");
    }
  });

  it("exposes exactly the states a learner can filter by", () => {
    expect([...SEARCHABLE_CLASS_STATES].sort())
      .toEqual(["completed", "full", "in_progress", "open"]);
    // `cancelled` is deliberately absent: nobody browses for cancelled
    // classes, and offering it as a filter advertises our own failures.
    expect(isSearchableClassState("cancelled")).toBe(false);
    expect(isSearchableClassState("open")).toBe(true);
    expect(isSearchableClassState("nonsense")).toBe(false);
  });
});

/**
 * Final review F-03: a QA capture showed "This class has finished" and
 * "Join — the class is live now" on one page. Completing a class does not
 * close its room, and the join link read the room record alone.
 */
describe("finished versus live (F-03)", () => {
  const ended = { ...base, scheduledAt: at(-2) }; // 90 minutes, ended 30 min ago
  const grace = LIVE_OVERRUN_GRACE_MS / HOUR;

  it("a completed class with its room still open is finished and NOT live", () => {
    const input = { ...ended, status: "completed", roomOpen: true };
    expect(classState(input, now)).toBe("completed");
    expect(isRunningLive(input, now)).toBe(false);
  });

  it("a cancelled or did-not-run class with an open room is never live", () => {
    for (const status of ["cancelled", "mentor_no_show", "not_held"]) {
      expect(isRunningLive({ ...ended, status, roomOpen: true }, now), status).toBe(false);
    }
  });

  it("a genuine overrun stays in progress and joinable, in one voice", () => {
    const input = { ...ended, status: "live", roomOpen: true };
    expect(classState(input, now)).toBe("in_progress");
    expect(isRunningLive(input, now)).toBe(true);
  });

  it("a room abandoned past the allowance is stale: finished and not live", () => {
    const stale = { ...base, scheduledAt: at(-(1.5 + grace + 0.1)), status: "live", roomOpen: true };
    expect(classState(stale, now)).toBe("completed");
    expect(isRunningLive(stale, now)).toBe(false);
  });

  it("a closed room is not live, even while the class is `live`", () => {
    expect(isRunningLive({ ...ended, status: "live", roomOpen: false }, now)).toBe(false);
  });

  it("an open room on a class still `scheduled` is not live — the pair is the signal", () => {
    expect(isRunningLive({ ...base, scheduledAt: at(-0.5), roomOpen: true }, now)).toBe(false);
  });

  it("never reports live where the state says the class is over", () => {
    // The page-level invariant, across every status and both room states.
    const statuses = ["scheduled", "confirmed", "live", "completed", "cancelled", "mentor_no_show", "not_held"];
    for (const status of statuses) {
      for (const h of [-0.5, -2, -(1.5 + grace + 1), 3]) {
        const input = { ...base, scheduledAt: at(h), status, roomOpen: true };
        if (isRunningLive(input, now)) {
          expect(classState(input, now), `${status} @ ${h}h`).toBe("in_progress");
        }
      }
    }
  });
});
