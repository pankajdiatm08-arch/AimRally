import { beforeEach, describe, expect, it } from "vitest";
import { callRpc } from "./rpc";
import { seededStore, type MockStore } from "./store";

const MENTOR = "v22-mentor";
const LEARNER_A = "v22-learner-a";
const LEARNER_B = "v22-learner-b";
const SESSION = "v22-session";
let store: MockStore;

function flag(key: string, enabled: boolean) {
  const row = store.rows("feature_flags").find((r) => r.key === key);
  if (!row) throw new Error(`missing flag ${key}`);
  Object.assign(row, { enabled, rollout: enabled ? "all" : "none", learner_enabled: null, mentor_enabled: null });
}

function seed() {
  store.rows("profiles").push(
    { id: MENTOR, full_name: "Available Expert" },
    { id: LEARNER_A, full_name: "Learner A" },
    { id: LEARNER_B, full_name: "Learner B" },
  );
  store.rows("role_memberships").push(
    { user_id: MENTOR, role: "mentor", status: "active" },
    { user_id: LEARNER_A, role: "learner", status: "active" },
    { user_id: LEARNER_B, role: "learner", status: "active" },
  );
  store.rows("mentor_profiles").push({ user_id: MENTOR, verified_title: "Senior Engineer" });
  store.rows("sessions").push({
    id: SESSION, mentor_id: MENTOR, title: "System design clinic", vertical_key: "tech",
    status: "scheduled", price_paise: 50000, capacity: 10, scheduled_at: new Date().toISOString(),
  });
  store.rows("session_participants").push(
    { session_id: SESSION, user_id: LEARNER_A, seat_status: "confirmed", attended: false },
    { session_id: SESSION, user_id: LEARNER_B, seat_status: "confirmed", attended: false },
  );
}

beforeEach(() => {
  store = seededStore();
  seed();
});

describe("V22 flags OFF", () => {
  /**
   * ⚠️  TURN THEM OFF EXPLICITLY — DO NOT INHERIT IT FROM THE SEED.
   *
   *     This block relied on the mock seed shipping these flags `false`. The
   *     moment they were switched on for offline development — so a
   *     developer could actually SEE the scratchpad and action plans that
   *     had been built — every assertion here inverted, and a suite named
   *     "flags OFF" was exercising the ON path.
   *
   *     A test that asserts disabled behaviour has to ESTABLISH disabled
   *     behaviour. Otherwise it is not testing the kill switch; it is
   *     testing today's default, and it will lie the day that changes.
   */
  beforeEach(() => {
    for (const key of ["enableInstantPartnerAvailability", "enableAvailabilityQueue",
                       "enableSharedSessionScratchpad", "enableSessionActionPlans"]) {
      const flag = store.rows("feature_flags").find((f) => f.key === key);
      if (flag) Object.assign(flag, { enabled: false, rollout: "none" });
    }
  });

  it("blocks availability, queue, scratchpad writes and action assignment", async () => {
    expect((await callRpc(store, "set_partner_live_availability", { p_available: true }, MENTOR)).error?.message).toBe("FEATURE_DISABLED");
    expect((await callRpc(store, "join_partner_availability_queue", { p_mentor_id: MENTOR }, LEARNER_A)).error?.message).toBe("FEATURE_DISABLED");
    expect((await callRpc(store, "save_session_scratchpad", { p_session_id: SESSION, p_body: "notes", p_expected_version: 0 }, LEARNER_A)).error?.message).toBe("FEATURE_DISABLED");
    expect((await callRpc(store, "assign_session_action_item", { p_session_id: SESSION, p_title: "Solve 10 problems" }, MENTOR)).error?.message).toBe("FEATURE_DISABLED");
    expect(store.rows("partner_live_availability")).toHaveLength(0);
    expect(store.rows("session_action_items")).toHaveLength(0);
  });
});

describe("V22 flags ON", () => {
  it("supports opted-in availability and notifies a queued learner idempotently", async () => {
    flag("enableInstantPartnerAvailability", true);
    flag("enableAvailabilityQueue", true);
    const set = await callRpc(store, "set_partner_live_availability", {
      p_available: true, p_window_minutes: 30, p_quick_call_minutes: 30, p_note: "Can help with deployment debugging",
    }, MENTOR);
    expect(set.error).toBeNull();
    // Force stale/offline for the queue request, then heartbeat after restoring presence.
    store.rows("partner_live_availability")[0]!.last_heartbeat_at = new Date(Date.now() - 120_000).toISOString();
    const queued = await callRpc(store, "join_partner_availability_queue", { p_mentor_id: MENTOR, p_expiry_hours: 24 }, LEARNER_A);
    expect((queued.data as { status: string }).status).toBe("waiting");
    expect((await callRpc(store, "heartbeat_partner_live_availability", {}, MENTOR)).error).toBeNull();
    const q = store.rows("partner_availability_queue")[0]!;
    expect(q.status).toBe("notified");
    expect(store.rows("notification_log").filter((n) => n.event_type === "partner_available")).toHaveLength(1);
    await callRpc(store, "heartbeat_partner_live_availability", {}, MENTOR);
    expect(store.rows("notification_log").filter((n) => n.event_type === "partner_available")).toHaveLength(1);
  });

  it("suppresses available-now exposure and queue notification while the partner is already live", async () => {
    flag("enableInstantPartnerAvailability", true);
    flag("enableAvailabilityQueue", true);
    expect((await callRpc(store, "set_partner_live_availability", { p_available: true, p_window_minutes: 30, p_quick_call_minutes: 30 }, MENTOR)).error).toBeNull();
    store.rows("sessions").find((s) => s.id === SESSION)!.status = "live";
    const specific = await callRpc(store, "partner_live_availability_for", { p_mentor_id: MENTOR }, LEARNER_A);
    expect((specific.data as { available: boolean; busy?: boolean }).available).toBe(false);
    expect((specific.data as { busy?: boolean }).busy).toBe(true);
    const queued = await callRpc(store, "join_partner_availability_queue", { p_mentor_id: MENTOR, p_expiry_hours: 24 }, LEARNER_A);
    expect((queued.data as { status: string }).status).toBe("waiting");
    await callRpc(store, "heartbeat_partner_live_availability", {}, MENTOR);
    expect(store.rows("partner_availability_queue")[0]!.status).toBe("waiting");
    store.rows("sessions").find((s) => s.id === SESSION)!.status = "completed";
    await callRpc(store, "heartbeat_partner_live_availability", {}, MENTOR);
    expect(store.rows("partner_availability_queue")[0]!.status).toBe("notified");
  });


  it("closes an available-now race without creating a duplicate queue row", async () => {
    flag("enableInstantPartnerAvailability", true);
    flag("enableAvailabilityQueue", true);
    expect((await callRpc(store, "set_partner_live_availability", { p_available: true, p_window_minutes: 30, p_quick_call_minutes: 30 }, MENTOR)).error).toBeNull();
    const direct = await callRpc(store, "join_partner_availability_queue", { p_mentor_id: MENTOR, p_expiry_hours: 24 }, LEARNER_A);
    expect(direct.error).toBeNull();
    expect((direct.data as { availableNow: boolean; id: string | null }).availableNow).toBe(true);
    expect((direct.data as { id: string | null }).id).toBeNull();
    expect(store.rows("partner_availability_queue")).toHaveLength(0);
  });

  it("respects the partner-side rollout kill switch immediately", async () => {
    flag("enableInstantPartnerAvailability", true);
    flag("enableAvailabilityQueue", true);
    expect((await callRpc(store, "set_partner_live_availability", { p_available: true, p_window_minutes: 30, p_quick_call_minutes: 30 }, MENTOR)).error).toBeNull();
    const availabilityFlag = store.rows("feature_flags").find((r) => r.key === "enableInstantPartnerAvailability")!;
    Object.assign(availabilityFlag, { enabled: false, rollout: "none" });
    const specific = await callRpc(store, "partner_live_availability_for", { p_mentor_id: MENTOR }, LEARNER_A);

    /**
     * ⚠️  THE KILL SWITCH REFUSES OUTRIGHT — IT DOES NOT ANSWER "not
     *     available". This assertion used to read `.available` straight off
     *     `specific.data`, which is `null` on a refusal, so the test died
     *     with `Cannot read properties of null` and proved nothing about the
     *     switch it was named after.
     *
     *     Refusing is the STRONGER behaviour and both drivers agree on it:
     *     the mock returns FEATURE_DISABLED, and 142's SQL raises the same
     *     exception at line 262. So the contract asserted here is "no answer
     *     and no data", not "an answer of false" — and the absence of a
     *     payload is the part worth pinning, because a leaked
     *     `availableUntil` or partner name would survive an `available:false`
     *     check.
     */
    expect(specific.error?.message).toBe("FEATURE_DISABLED");
    expect(specific.data, "a disabled feature must not return a payload").toBeNull();
  });

  it("version-controls scratchpad writes and preserves read-only history after OFF", async () => {
    flag("enableSharedSessionScratchpad", true);
    const first = await callRpc(store, "save_session_scratchpad", { p_session_id: SESSION, p_body: "Start with caching tradeoffs", p_expected_version: 0 }, LEARNER_A);
    expect(first.error).toBeNull();
    expect((first.data as { version: number }).version).toBe(1);
    const stale = await callRpc(store, "save_session_scratchpad", { p_session_id: SESSION, p_body: "stale overwrite", p_expected_version: 0 }, MENTOR);
    expect(stale.error?.message).toBe("VERSION_CONFLICT");
    flag("enableSharedSessionScratchpad", false);
    const read = await callRpc(store, "session_scratchpad", { p_session_id: SESSION }, LEARNER_A);
    expect(read.error).toBeNull();
    expect((read.data as { body: string; editable: boolean }).body).toContain("caching");
    expect((read.data as { editable: boolean }).editable).toBe(false);
  });

  it("assigns one action to each enrolled learner, isolates learner views, and keeps history after OFF", async () => {
    flag("enableSessionActionPlans", true);
    const assigned = await callRpc(store, "assign_session_action_item", {
      p_session_id: SESSION, p_learner_id: null, p_title: "Write one architecture tradeoff", p_note: "Bring it to the next session",
    }, MENTOR);
    expect(assigned.data).toBe(2);
    expect(store.rows("session_action_items")).toHaveLength(2);
    const mine = await callRpc(store, "session_action_plan", { p_session_id: SESSION }, LEARNER_A);
    expect(mine.error).toBeNull();
    expect((mine.data as unknown[])).toHaveLength(1);
    const item = (mine.data as { id: string }[])[0]!;
    expect((await callRpc(store, "set_session_action_item_completed", { p_item_id: item.id, p_completed: true }, LEARNER_A)).error).toBeNull();
    flag("enableSessionActionPlans", false);
    const retained = await callRpc(store, "my_open_action_items", { p_limit: 50 }, LEARNER_A);
    expect(retained.error).toBeNull();
    expect((retained.data as unknown[])).toHaveLength(1);
    expect((await callRpc(store, "set_session_action_item_completed", { p_item_id: item.id, p_completed: false }, LEARNER_A)).error?.message).toBe("FEATURE_DISABLED");
  });
});
