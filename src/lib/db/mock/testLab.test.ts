import { describe, expect, it } from "vitest";
import { DataError } from "../types";
import { MockStore } from "./store";
import { createTestPersona } from "./testLab";

function create(store: MockStore, overrides: Partial<Parameters<typeof createTestPersona>[0]> = {}) {
  return createTestPersona({
    username: "test-persona",
    fullName: "Test Persona",
    role: "learner",
    learnerState: "none",
    mentorState: "none",
    ...overrides,
  }, store);
}

describe("Test Lab persona factory", () => {
  it("enforces case-insensitive username uniqueness like production", () => {
    const store = new MockStore();
    create(store, { username: "Case-Sensitive" });

    try {
      create(store, { username: " case-sensitive " });
      throw new Error("expected duplicate username to be refused");
    } catch (error) {
      expect(error).toBeInstanceOf(DataError);
      expect((error as DataError).code).toBe("CONFLICT");
    }
  });

  it("gives a pending mentor a real learner role and the mentor verification destination", () => {
    const store = new MockStore();
    const result = create(store, {
      username: "pending-mentor",
      role: "mentor",
      learnerState: "none",
      mentorState: "pending",
    });

    const profile = store.rows("profiles").find((row) => row.id === result.userId)!;
    const memberships = store.rows("role_memberships").filter((row) => row.user_id === result.userId);

    expect(profile.active_role).toBe("learner");
    expect(memberships).toEqual(expect.arrayContaining([
      expect.objectContaining({ role: "learner", status: "active" }),
      expect.objectContaining({ role: "mentor", status: "pending" }),
    ]));
    expect(store.rows("learner_profiles").some((row) => row.user_id === result.userId)).toBe(true);
    expect(result.redirectTo).toBe("/mentor/verify");
  });

  it("activates a verified mentor without inventing a learner membership", () => {
    const store = new MockStore();
    const result = create(store, {
      username: "verified-mentor",
      role: "mentor",
      learnerState: "none",
      mentorState: "verified",
    });

    const profile = store.rows("profiles").find((row) => row.id === result.userId)!;
    const memberships = store.rows("role_memberships").filter((row) => row.user_id === result.userId);

    expect(profile.active_role).toBe("mentor");
    expect(memberships).toEqual([
      expect.objectContaining({ role: "mentor", status: "active" }),
    ]);
    expect(store.rows("learner_profiles").some((row) => row.user_id === result.userId)).toBe(false);
    expect(result.redirectTo).toBe("/mentor");
  });
});
