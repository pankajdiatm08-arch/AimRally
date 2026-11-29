import { describe, expect, it, vi } from "vitest";
import {
  PERSONALIZATION_OFF,
  offerPersonalizationPrompt,
  personalizationActive,
  resolvePersonalizationFrom,
  showPersonalizationSwitch,
  type PersonalizationChoice,
  type PersonalizationSources,
} from "./gate";

/**
 * 227 — two switches, admin wins. Every admin × learner combination,
 * including the never-chosen `null` and every source failing.
 */

const LEARNER = { userId: "u-1", isLearner: true };

function sources(over: Partial<PersonalizationSources> = {}): PersonalizationSources {
  return {
    adminOn: async () => true,
    viewer: async () => LEARNER,
    choice: async () => null,
    ...over,
  };
}

describe("personalizationActive — the whole rule", () => {
  const cases: [boolean, PersonalizationChoice, boolean][] = [
    [false, null, false],
    [false, false, false],
    [false, true, false], // admin wins: a stored yes means nothing while it is off
    [true, null, false], // default OFF: never chosen is classic
    [true, false, false],
    [true, true, true],
  ];
  for (const [adminOn, choice, expected] of cases) {
    it(`admin ${adminOn ? "ON" : "OFF"} × learner ${String(choice)} → ${expected ? "personalized" : "classic"}`, () => {
      expect(personalizationActive(adminOn, choice)).toBe(expected);
    });
  }

  it("only a literal true counts — truthy look-alikes are classic", () => {
    // The stored value crosses a driver boundary; "true" or 1 must not slip through.
    expect(personalizationActive(true, "true" as unknown as boolean)).toBe(false);
    expect(personalizationActive(true, 1 as unknown as boolean)).toBe(false);
    expect(personalizationActive(1 as unknown as boolean, true)).toBe(false);
  });
});

describe("resolvePersonalizationFrom — both switches for one request", () => {
  it("admin OFF reads nothing else at all", async () => {
    const viewer = vi.fn(async () => LEARNER);
    const choice = vi.fn(async () => true as PersonalizationChoice);
    const state = await resolvePersonalizationFrom(sources({ adminOn: async () => false, viewer, choice }));
    expect(state).toEqual(PERSONALIZATION_OFF);
    expect(viewer).not.toHaveBeenCalled();
    expect(choice).not.toHaveBeenCalled();
  });

  it("admin ON + never chosen → classic, switch shown OFF, prompt offered", async () => {
    const state = await resolvePersonalizationFrom(sources());
    expect(state).toEqual({ adminOn: true, signedInLearner: true, choice: null, choiceKnown: true, active: false });
    expect(showPersonalizationSwitch(state)).toBe(true);
    expect(offerPersonalizationPrompt(state)).toBe(true);
  });

  it("admin ON + learner ON → personalized, no prompt", async () => {
    const state = await resolvePersonalizationFrom(sources({ choice: async () => true }));
    expect(state.active).toBe(true);
    expect(showPersonalizationSwitch(state)).toBe(true);
    expect(offerPersonalizationPrompt(state)).toBe(false);
  });

  it("admin ON + learner OFF ('Not now') → classic, and the prompt never returns", async () => {
    const state = await resolvePersonalizationFrom(sources({ choice: async () => false }));
    expect(state.active).toBe(false);
    expect(state.choice).toBe(false);
    expect(offerPersonalizationPrompt(state)).toBe(false);
  });

  it("logged out → classic, no switch, no prompt, and no choice read", async () => {
    const choice = vi.fn(async () => true as PersonalizationChoice);
    const state = await resolvePersonalizationFrom(sources({ viewer: async () => null, choice }));
    expect(state.active).toBe(false);
    expect(showPersonalizationSwitch(state)).toBe(false);
    expect(offerPersonalizationPrompt(state)).toBe(false);
    expect(choice).not.toHaveBeenCalled();
  });

  it("signed in without a learner role → no switch and no prompt", async () => {
    const state = await resolvePersonalizationFrom(sources({ viewer: async () => ({ userId: "u-2", isLearner: false }) }));
    expect(state.signedInLearner).toBe(false);
    expect(showPersonalizationSwitch(state)).toBe(false);
    expect(offerPersonalizationPrompt(state)).toBe(false);
  });

  describe("every failure resolves to classic (fail closed)", () => {
    it("the admin flag read throws → OFF", async () => {
      const state = await resolvePersonalizationFrom(sources({ adminOn: async () => { throw new Error("config down"); } }));
      expect(state).toEqual(PERSONALIZATION_OFF);
    });

    it("a non-boolean admin answer → OFF", async () => {
      const state = await resolvePersonalizationFrom(sources({ adminOn: async () => "yes" as unknown as boolean }));
      expect(state).toEqual(PERSONALIZATION_OFF);
    });

    it("the identity read throws → classic, no switch", async () => {
      const state = await resolvePersonalizationFrom(sources({ viewer: async () => { throw new Error("session"); } }));
      expect(state.active).toBe(false);
      expect(showPersonalizationSwitch(state)).toBe(false);
    });

    it("the preference read throws → classic, and NO prompt (we may already hold an answer)", async () => {
      const state = await resolvePersonalizationFrom(sources({ choice: async () => { throw new Error("read failed"); } }));
      expect(state.active).toBe(false);
      expect(state.choiceKnown).toBe(false);
      expect(offerPersonalizationPrompt(state)).toBe(false);
      // The permanent switch still renders, so the learner can always set it.
      expect(showPersonalizationSwitch(state)).toBe(true);
    });

    it("a stored value that is not a boolean reads as never chosen, not as on", async () => {
      const state = await resolvePersonalizationFrom(sources({ choice: async () => "true" as unknown as boolean }));
      expect(state.choice).toBeNull();
      expect(state.active).toBe(false);
    });
  });
});
