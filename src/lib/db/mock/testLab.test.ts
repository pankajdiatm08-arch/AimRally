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

  it.each([
    ["enrolled_paid", "confirmed", "paid_held"],
    ["unpaid", "reserved", "created"],
    ["refunded", "released", "refunded"],
    ["expired", "released", "cancelled"],
  ] as const)("creates an isolated %s payment fixture without gateway side effects", (state, seatStatus, orderStatus) => {
    const store = new MockStore();
    const result = create(store, { username: `fixture-${state}`, learnerState: state });
    const seat = store.rows("session_participants").find((row) => row.user_id === result.userId)!;
    const order = store.rows("payment_orders").find((row) => row.learner_id === result.userId)!;

    expect(seat.seat_status).toBe(seatStatus);
    expect(order.status).toBe(orderStatus);
    expect(order.gateway).toBe("mock");
    expect(order.gateway_payment_id).toBeUndefined();
    if (state === "unpaid") expect(seat.reserved_until).toBeTruthy();
    if (state === "expired") expect(new Date(String(seat.reserved_until)).getTime()).toBeLessThan(Date.now());
  });

  it("derives legacy saved payment personas from seat and order state", async () => {
    const store = new MockStore();
    create(store, { username: "legacy-unpaid", learnerState: "unpaid" });
    create(store, { username: "legacy-expired", learnerState: "expired" });

    // Simulate rows written before the explicit Test Lab state column existed.
    for (const profile of store.rows("profiles")) delete profile.test_lab_state;

    const { listTestPersonas } = await import("./testLab");
    const byName = new Map(listTestPersonas(store).map((p) => [p.username, p.learnerState]));
    expect(byName.get("legacy-unpaid")).toBe("unpaid");
    expect(byName.get("legacy-expired")).toBe("expired");
  });
});
