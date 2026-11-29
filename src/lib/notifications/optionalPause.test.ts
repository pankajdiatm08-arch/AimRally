import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 251 — one switch pauses every OPTIONAL notification, follows included,
 * and never a transactional one. The store is faked so the gate in `notify`
 * is what is under test; `claim` being called is "a notice was created".
 */
const prefsByUser = new Map<string, Record<string, unknown>>();
const claims: { userId: string; eventType: string }[] = [];
const prefsRead: string[] = [];

vi.mock("@/lib/db", () => ({
  serviceStore: () => ({
    notifications: {
      preferences: async (userId: string) => {
        prefsRead.push(userId);
        return { preferredChannel: "email", marketingOptIn: false, feedOptIn: false, optionalPaused: false, ...prefsByUser.get(userId) };
      },
      target: async (userId: string) => ({ userId, email: `${userId}@t.test`, phone: null, activeRole: "learner" }),
      claim: async (c: { userId: string; eventType: string }) => { claims.push(c); return claims.length; },
      mark: async () => undefined,
    },
    // 279's admin master reads ON, as it ships; the channel flags stay off,
    // as they always were here. 279's own tests switch the master.
    config: { flagForUser: async (key: string) => ({ enabled: key === "enableOptionalNotifications" }) },
  }),
}));

process.env.NOTIFICATIONS_DRY_RUN = "true";
const { notify } = await import("./service");

beforeEach(() => {
  prefsByUser.clear();
  claims.length = 0;
  prefsRead.length = 0;
});

describe("251: the person's master pause for optional notifications", () => {
  it("paused: a follow announcement is not created at all — not even in the bell", async () => {
    prefsByUser.set("ravi", { optionalPaused: true });
    const r = await notify({ userId: "ravi", eventType: "mentor_published_note", entityId: "n-1", payload: { title: "t" } });
    expect(r.outcome).toBe("skipped_opted_out");
    expect(claims).toHaveLength(0);
  });

  it("paused: a feed suggestion is not created either, even with the feed opted in", async () => {
    prefsByUser.set("ravi", { optionalPaused: true, feedOptIn: true });
    const r = await notify({ userId: "ravi", eventType: "pool_match_found", entityId: "p-1", payload: {} });
    expect(r.outcome).toBe("skipped_opted_out");
    expect(claims).toHaveLength(0);
  });

  it("paused: a transactional notice still always arrives", async () => {
    prefsByUser.set("ravi", { optionalPaused: true });
    await notify({ userId: "ravi", eventType: "invite_received", entityId: "c-1", payload: {} });
    expect(claims.map((c) => c.eventType)).toEqual(["invite_received"]);
  });

  it("not paused: a follow announcement still arrives with the feed off — following is its own consent (unchanged)", async () => {
    prefsByUser.set("priya", { optionalPaused: false, feedOptIn: false });
    await notify({ userId: "priya", eventType: "mentor_published_note", entityId: "n-1", payload: { title: "t" } });
    expect(claims.map((c) => c.userId)).toEqual(["priya"]);
  });

  it("one person's pause never silences another's — the RECIPIENT's preferences are read", async () => {
    prefsByUser.set("ravi", { optionalPaused: true });
    await notify({ userId: "ravi", eventType: "mentor_published_note", entityId: "n-1", payload: { title: "t" } });
    await notify({ userId: "priya", eventType: "mentor_published_note", entityId: "n-1", payload: { title: "t" } });
    expect(claims.map((c) => c.userId)).toEqual(["priya"]);
    expect(prefsRead).toContain("ravi");
    expect(prefsRead).toContain("priya");
  });
});
