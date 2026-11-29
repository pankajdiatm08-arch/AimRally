import { beforeEach, describe, expect, it, vi } from "vitest";
import { callRpc } from "@/lib/db/mock/rpc";
import { MockQuery } from "@/lib/db/mock/query";
import { DUAL_ROLE_ID, LEARNER_ID, seededStore, type MockStore } from "@/lib/db/mock/store";
import { configRepo } from "@/lib/db/repositories/config";
import { notificationsRepo } from "@/lib/db/repositories/notifications";
import type { Client } from "@/lib/db/repositories/support";

/**
 * 279 end to end on the mock driver: the SEEDED flag row, the mock's real
 * `feature_flag_for_user`, the real notifications repository and its
 * `notification_log` unique constraint. The faked-store tests beside this
 * one pin the gate; these pin that the shipped seed resolves ON and that the
 * kill switch the console writes (`rollout = 'none'`) actually stops
 * optional notices while transactional ones keep arriving.
 */
let store: MockStore;

function serviceClient() {
  return async () => ({
    from: (table: string) => new MockQuery(store, table),
    rpc: (name: string, params: Record<string, unknown>) => callRpc(store, name, params, null),
  }) as unknown as Client;
}

vi.mock("@/lib/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/db")>();
  const svc = () => ({ driver: "mock" as const, config: configRepo(serviceClient()), notifications: notificationsRepo(serviceClient()) });
  return { ...actual, store: svc, serviceStore: svc };
});

process.env.NOTIFICATIONS_DRY_RUN = "true";
const { notify } = await import("./service");

const KEY = "enableOptionalNotifications";
const flagRow = () => store.rows("feature_flags").find((f) => f.key === KEY);
const logFor = (eventType: string) => store.rows("notification_log").filter((n) => n.event_type === eventType);

beforeEach(() => {
  store = seededStore();
  // Neither recipient has paused (251), whatever the demo dataset says.
  for (const p of store.rows("notification_preferences")) p.optional_paused = false;
  vi.spyOn(console, "info").mockImplementation(() => undefined);
});

describe("279 — the seeded master, on the mock driver's real resolver", () => {
  it("the seed row ships the way the migration does: ON, connected, audiences inherited, no parent", () => {
    const row = flagRow();
    expect(row).toBeDefined();
    expect(row).toMatchObject({
      rollout: "all", enabled: true, category: "support", is_connected: true,
      learner_enabled: null, mentor_enabled: null, anonymous_enabled: null,
    });
    expect(row!.parent_key ?? null).toBeNull();
  });

  it("resolves ON for a learner and for a partner, with nobody's session", async () => {
    for (const userId of [LEARNER_ID, DUAL_ROLE_ID]) {
      expect(await configRepo(serviceClient()).flagForUser(KEY, userId, null)).toEqual({ enabled: true, source: "master" });
    }
  });

  it("ON: a follow announcement is written once, and a repeat is deduped (idempotency unchanged)", async () => {
    const send = () => notify({ userId: LEARNER_ID, eventType: "mentor_published_note", entityId: "279-note-1", payload: { noteTitle: "t" } });
    expect((await send()).outcome).toBe("dry_run");
    expect((await send()).outcome).toBe("deduped");
    expect(logFor("mentor_published_note").filter((n) => n.entity_id === "279-note-1")).toHaveLength(1);
  });

  it("rollout 'none': no optional row for anybody, and the transactional rows still land", async () => {
    Object.assign(flagRow()!, { rollout: "none", enabled: false });
    for (const userId of [LEARNER_ID, DUAL_ROLE_ID]) {
      const r = await notify({ userId, eventType: "mentor_published_note", entityId: "279-note-2", payload: {} });
      expect(r.outcome).toBe("skipped_platform_off");
    }
    expect(logFor("mentor_published_note").filter((n) => n.entity_id === "279-note-2")).toHaveLength(0);

    await notify({ userId: LEARNER_ID, eventType: "refund_processed", entityId: "279-refund-1", payload: {} });
    await notify({ userId: LEARNER_ID, eventType: "waitlist_offer", entityId: "279-offer-1", payload: {} });
    expect(logFor("refund_processed").filter((n) => n.entity_id === "279-refund-1")).toHaveLength(1);
    expect(logFor("waitlist_offer").filter((n) => n.entity_id === "279-offer-1")).toHaveLength(1);
  });

  it("switched back on, the next optional notice arrives — nothing was lost but what was withheld", async () => {
    Object.assign(flagRow()!, { rollout: "none", enabled: false });
    await notify({ userId: LEARNER_ID, eventType: "mentor_published_note", entityId: "279-note-3", payload: {} });
    Object.assign(flagRow()!, { rollout: "all", enabled: true });
    expect((await notify({ userId: LEARNER_ID, eventType: "mentor_published_note", entityId: "279-note-4", payload: {} })).outcome).toBe("dry_run");
    expect(logFor("mentor_published_note").map((n) => n.entity_id)).toContain("279-note-4");
    expect(logFor("mentor_published_note").map((n) => n.entity_id)).not.toContain("279-note-3");
  });
});
