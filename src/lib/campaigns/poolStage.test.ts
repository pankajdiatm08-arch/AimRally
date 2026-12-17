import { describe, expect, it } from "vitest";
import { poolStage } from "./poolStage";

/**
 * The demand-led story, asserted as a sequence rather than five unrelated
 * cases — because what makes a pool legible is MOVEMENT, and a stage that
 * reads correctly alone can still be wrong in the progression.
 */
const base = {
  status: "gathering_learners",
  learnerCount: 3,
  floorLearners: 8,
  viable: false,
  mentorName: null as string | null,
  scheduledAt: null as string | null,
};

describe("poolStage tells one story, in order", () => {
  it("gathering: says how far off it is, in people", () => {
    const v = poolStage(base);
    expect(v.stage).toBe("gathering");
    expect(v.headline).toBe("3 of 8 learners joined");
    expect(v.shortfall).toBe(5);
    expect(v.nextStep).toContain("5 more people");
  });

  it("…and reads naturally at exactly one short", () => {
    // "1 more people" is the kind of detail that makes a product feel
    // machine-written.
    expect(poolStage({ ...base, learnerCount: 7 }).nextStep).toContain("One more person");
  });

  it("viable: enough people, now it needs somebody to teach it", () => {
    const v = poolStage({ ...base, learnerCount: 8, viable: true });
    expect(v.stage).toBe("viable");
    expect(v.shortfall).toBe(0);
    expect(v.headline).toBe("8 learners ready");
    // Never "we are looking for a mentor" — that sounds like nothing is
    // happening to somebody who has just committed money.
    expect(v.nextStep).toMatch(/can now review and accept it/);
  });

  it("matched: names who accepted", () => {
    const v = poolStage({
      ...base, learnerCount: 8, viable: true,
      status: "mentor_accepted", mentorName: "Ankit Sharma",
    });
    expect(v.stage).toBe("matched");
    // The whole premise is WHICH verified qualifier teaches it.
    expect(v.headline).toContain("Ankit Sharma");
  });

  it("scheduled: a date somebody can plan around", () => {
    const v = poolStage({
      ...base, learnerCount: 8, viable: true, status: "mentor_accepted",
      mentorName: "Ankit Sharma", scheduledAt: "2026-09-20T12:00:00.000Z",
    });
    expect(v.stage).toBe("scheduled");
    expect(v.nextStep).toMatch(/Confirmed/);
  });

  it("expired: says plainly that nobody was charged", () => {
    const v = poolStage({ ...base, status: "expired" });
    expect(v.stage).toBe("expired");
    // The one fact a learner needs on a pool that failed.
    expect(v.nextStep).toContain("Nobody was charged");
  });

  it("cancelled offers no next step at all", () => {
    expect(poolStage({ ...base, status: "cancelled" }).nextStep).toBeNull();
  });
});

describe("the checklist makes progress visible", () => {
  it("marks exactly one step as current — the thing being waited on", () => {
    for (const input of [
      base,
      { ...base, learnerCount: 8, viable: true },
      { ...base, learnerCount: 8, viable: true, mentorName: "A" },
    ]) {
      const current = poolStage(input).steps.filter((s) => s.current);
      expect(current.length, JSON.stringify(input)).toBe(1);
    }
  });

  it("never marks a later step done while an earlier one is not", () => {
    /*
     * A checklist that skips ahead is worse than none: it tells somebody
     * the partner accepted while the pool is still short of people.
     */
    for (const input of [
      base,
      { ...base, learnerCount: 8, viable: true },
      { ...base, learnerCount: 8, viable: true, mentorName: "A" },
      { ...base, learnerCount: 8, viable: true, mentorName: "A", scheduledAt: "2026-09-20T12:00:00Z" },
    ]) {
      const done = poolStage(input).steps.map((s) => s.done);
      const firstFalse = done.indexOf(false);
      if (firstFalse === -1) continue;
      expect(done.slice(firstFalse).every((d) => !d), JSON.stringify(input)).toBe(true);
    }
  });

  it("is fully ticked only once a time is confirmed", () => {
    const v = poolStage({
      ...base, learnerCount: 8, viable: true, status: "mentor_accepted",
      mentorName: "A", scheduledAt: "2026-09-20T12:00:00Z",
    });
    expect(v.steps.every((s) => s.done)).toBe(true);
    expect(v.steps.some((s) => s.current)).toBe(false);
  });
});

describe("copy never invents scarcity or leads with the pot", () => {
  it("says nothing that implies a countdown or a sell-out", () => {
    const inputs = [
      base,
      { ...base, learnerCount: 8, viable: true },
      { ...base, status: "expired" },
      { ...base, status: "cancelled" },
    ];
    for (const input of inputs) {
      const v = poolStage(input);
      const text = `${v.headline} ${v.nextStep ?? ""}`.toLowerCase();
      for (const forbidden of ["sold out", "hurry", "last chance", "only", "₹"]) {
        expect(text, `"${forbidden}" for ${input.status}`).not.toContain(forbidden);
      }
    }
  });
});

/**
 * ⚠️  TWO CONTRADICTIONS REPORTED FROM THE SCREENSHOT SET, BOTH IN THE
 *     CHECKLIST RATHER THAN IN THE STAGE.
 *
 *     The stage resolution was right both times. What was wrong was that
 *     one label had to serve as both a completed fact and a pending one,
 *     and that the "waiting on this now" marker was applied even to pools
 *     that had stopped moving.
 */
describe("the checklist never contradicts the stage", () => {
  const base = { status: "open_to_mentors", learnerCount: 2, floorLearners: 3, viable: false };

  it("a MATCHED pool does not claim a time is confirmed while waiting for one", () => {
    /*
     * Rendered as: headline "Sanjay accepted", next step "A time is being
     * set", and a checklist item reading "A time is confirmed — waiting on
     * this now". The last two cannot both be true.
     */
    const s = poolStage({
      ...base,
      status: "mentor_accepted",
      learnerCount: 3,
      viable: true,
      mentorName: "Sanjay",
      scheduledAt: null,
    });

    expect(s.stage).toBe("matched");
    const current = s.steps.find((x) => x.current);
    expect(current?.label).toBe("Waiting for a time to be confirmed");
    expect(current?.label).not.toContain("is confirmed —");
    expect(current?.done).toBe(false);
  });

  it("…and says a time IS confirmed once one exists", () => {
    const s = poolStage({
      ...base,
      status: "mentor_accepted",
      learnerCount: 3,
      viable: true,
      mentorName: "Sanjay",
      scheduledAt: "2026-10-02T09:30:00.000Z",
    });

    expect(s.stage).toBe("scheduled");
    const last = s.steps[s.steps.length - 1];
    expect(last?.label).toBe("A time is confirmed");
    expect(last?.done).toBe(true);
  });

  it("an EXPIRED pool is not waiting on anything", () => {
    // Rendered "1 of 3 learners joined — waiting on this now" about a pool
    // that had closed.
    const s = poolStage({ ...base, status: "expired", learnerCount: 1 });

    expect(s.stage).toBe("expired");
    expect(s.steps.some((x) => x.current), "nothing is current once it is over").toBe(false);
    for (const step of s.steps) {
      expect(step.label).not.toMatch(/^Waiting for/);
    }
  });

  it("a CANCELLED pool is not waiting on anything either", () => {
    const s = poolStage({ ...base, status: "cancelled", learnerCount: 1 });

    expect(s.stage).toBe("cancelled");
    expect(s.steps.some((x) => x.current)).toBe(false);
  });

  it("a live pool still marks exactly one step as current", () => {
    // The fix must not silence the marker where it is the whole point.
    const s = poolStage({ ...base, status: "gathering_learners", learnerCount: 2 });

    expect(s.stage).toBe("gathering");
    expect(s.steps.filter((x) => x.current)).toHaveLength(1);
    expect(s.steps.find((x) => x.current)?.label).toMatch(/so far$/);
  });

  it("every pending label reads as pending and every done label as done", () => {
    for (const input of [
      { ...base, status: "gathering_learners", learnerCount: 0 },
      { ...base, status: "open_to_mentors", learnerCount: 3, viable: true },
      { ...base, status: "mentor_accepted", learnerCount: 3, viable: true, mentorName: "S" },
    ]) {
      for (const step of poolStage(input).steps) {
        if (step.done) expect(step.label).not.toMatch(/^Waiting for/);
        else if (step.current) expect(step.label).toMatch(/^Waiting for|so far$/);
      }
    }
  });
});
