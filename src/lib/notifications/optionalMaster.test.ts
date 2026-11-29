import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EVENT_CATEGORY, type NotificationEventType } from "./types";

/**
 * 279 — the admin's master switch for OPTIONAL notifications.
 *
 *     admin OFF               off for everybody
 *     admin ON  + person OFF  off for that person (251)
 *     admin ON  + person ON   eligible optional notices arrive
 *
 * The store is faked so the gate in `notify` is what is under test; `claim`
 * being called is "a notice was created". The master is the only flag this
 * fake can switch — the channel flags stay off, so delivery is in-app.
 */
type Master = "on" | "off" | "throws";
let master: Master = "on";
const prefsByUser = new Map<string, Record<string, unknown>>();
const claims: { userId: string; eventType: string }[] = [];
const flagReads: string[] = [];
const prefsRead: string[] = [];

vi.mock("@/lib/db", () => ({
  serviceStore: () => ({
    notifications: {
      preferences: async (userId: string) => {
        prefsRead.push(userId);
        return { preferredChannel: "email", marketingOptIn: true, feedOptIn: true, optionalPaused: false, ...prefsByUser.get(userId) };
      },
      target: async (userId: string) => ({ userId, email: `${userId}@t.test`, phone: null, activeRole: "learner" }),
      claim: async (c: { userId: string; eventType: string }) => { claims.push(c); return claims.length; },
      mark: async () => undefined,
    },
    config: {
      flagForUser: async (key: string) => {
        flagReads.push(key);
        if (key !== "enableOptionalNotifications") return { enabled: false, source: "master_off" };
        if (master === "throws") throw new Error("feature_flag_for_user unavailable");
        return { enabled: master === "on", source: master === "on" ? "master" : "master_off" };
      },
    },
  }),
}));

process.env.NOTIFICATIONS_DRY_RUN = "true";
const { notify, OPTIONAL_NOTIFICATIONS_FLAG } = await import("./service");

const ALL = Object.keys(EVENT_CATEGORY) as NotificationEventType[];
const OPTIONAL = ALL.filter((e) => EVENT_CATEGORY[e] !== "transactional");
const TRANSACTIONAL = ALL.filter((e) => EVENT_CATEGORY[e] === "transactional");
const masterReads = () => flagReads.filter((k) => k === OPTIONAL_NOTIFICATIONS_FLAG).length;

let errorSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  master = "on";
  prefsByUser.clear();
  claims.length = 0;
  flagReads.length = 0;
  prefsRead.length = 0;
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "info").mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe("279: the admin's master switch for optional notifications", () => {
  it("reads the flag the migration creates", () => {
    expect(OPTIONAL_NOTIFICATIONS_FLAG).toBe("enableOptionalNotifications");
  });

  it("there is something on each side of the line, so the scans below are not vacuous", () => {
    expect(OPTIONAL.length).toBeGreaterThanOrEqual(5);
    expect(TRANSACTIONAL).toEqual(expect.arrayContaining(["payment_due", "refund_processed", "waitlist_offer"]));
  });

  it("master ON (as it ships): an optional notice is sent", async () => {
    const r = await notify({ userId: "priya", eventType: "mentor_published_note", entityId: "n-1", payload: { noteTitle: "t" } });
    expect(r.outcome).toBe("dry_run");
    expect(claims.map((c) => c.eventType)).toEqual(["mentor_published_note"]);
    expect(masterReads()).toBe(1);
  });

  it("master OFF: no optional notice is created for anybody — not even in the bell", async () => {
    master = "off";
    for (const eventType of OPTIONAL) {
      const r = await notify({ userId: "priya", eventType, entityId: `${eventType}-1`, payload: {} });
      expect(r.outcome, eventType).toBe("skipped_platform_off");
    }
    expect(claims).toHaveLength(0);
    // The admin decides first: nothing about the person is even read.
    expect(prefsRead).toHaveLength(0);
  });

  it("master OFF: a transactional notice still arrives", async () => {
    master = "off";
    for (const eventType of ["payment_due", "refund_processed", "waitlist_offer", "session_rescheduled"] as const) {
      await notify({ userId: "priya", eventType, entityId: `${eventType}-1`, payload: {} });
    }
    expect(claims.map((c) => c.eventType)).toEqual(["payment_due", "refund_processed", "waitlist_offer", "session_rescheduled"]);
  });

  it("master ON + the person paused (251): not sent, and the person's own switch is what says so", async () => {
    prefsByUser.set("ravi", { optionalPaused: true });
    const r = await notify({ userId: "ravi", eventType: "mentor_published_note", entityId: "n-1", payload: {} });
    expect(r.outcome).toBe("skipped_opted_out");
    expect(claims).toHaveLength(0);
  });

  it("master ON + the person not paused: their category choices still decide (unchanged)", async () => {
    prefsByUser.set("ravi", { feedOptIn: false });
    const r = await notify({ userId: "ravi", eventType: "pool_match_found", entityId: "p-1", payload: {} });
    expect(r.outcome).toBe("skipped_opted_out");
    prefsByUser.set("priya", { feedOptIn: true });
    await notify({ userId: "priya", eventType: "pool_match_found", entityId: "p-1", payload: {} });
    expect(claims.map((c) => c.userId)).toEqual(["priya"]);
  });

  it("the flag cannot be read: optional is withheld (fail closed) and the failure is logged", async () => {
    master = "throws";
    const r = await notify({ userId: "priya", eventType: "mentor_published", entityId: "s-1", payload: {} });
    expect(r.outcome).toBe("skipped_platform_off");
    expect(claims).toHaveLength(0);
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining("enableOptionalNotifications unreadable"), expect.any(Error));
  });

  it("the flag cannot be read: a transactional notice is still sent", async () => {
    master = "throws";
    await notify({ userId: "priya", eventType: "refund_processed", entityId: "r-1", payload: {} });
    expect(claims.map((c) => c.eventType)).toEqual(["refund_processed"]);
  });

  it("no transactional notice is ever routed through the master — every one, with the flag unreadable", async () => {
    master = "throws";
    for (const eventType of TRANSACTIONAL) {
      await notify({ userId: "priya", eventType, entityId: `${eventType}-1`, payload: {} });
    }
    expect(masterReads()).toBe(0);
    expect(claims.map((c) => c.eventType)).toEqual(TRANSACTIONAL);
  });
});
