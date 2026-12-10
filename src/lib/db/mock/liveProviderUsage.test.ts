import { beforeEach, describe, expect, it } from "vitest";
import { callRpc } from "./rpc";
import { MockStore, type Row } from "./store";

const MENTOR = "30000000-0000-0000-0000-000000000001";
const LEARNER = "30000000-0000-0000-0000-000000000002";
const SESSION = "40000000-0000-0000-0000-000000000001";
let store: MockStore;

function push(table: string, rows: Row[]): void {
  store.rows(table).push(...rows);
}

function monthKey(): string {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
}

function seed(): void {
  store = new MockStore(false, true);
  push("profiles", [{ id: MENTOR }, { id: LEARNER }]);
  push("role_memberships", [
    { user_id: MENTOR, role: "mentor", status: "active" },
    { user_id: LEARNER, role: "learner", status: "active" },
  ]);
  push("sessions", [{
    id: SESSION,
    mentor_id: MENTOR,
    price_paise: 49900,
    duration_minutes: 60,
    capacity: 10,
    status: "scheduled",
  }]);
}

const reserve = (provider: string) => callRpc(store, "reserve_live_provider_capacity", {
  p_session_id: SESSION,
  p_provider: provider,
}, MENTOR);

beforeEach(seed);

describe("paid provider capacity ledger", () => {
  it("reserves capacity per provider and month, while 100ms uses lifetime", async () => {
    const livekit = await reserve("livekit");
    expect(livekit.data).toMatchObject({ reserved: true, period_key: monthKey(), reserved_minutes: 600 });

    const hundredMs = await reserve("hundred_ms");
    expect(hundredMs.data).toMatchObject({ reserved: true, period_key: "lifetime", reserved_minutes: 600 });
  });

  it("skips a provider when the class would exceed the 9,000-minute cap", async () => {
    push("live_provider_usage_reservations", [{
      id: "used-livekit",
      session_id: "40000000-0000-0000-0000-000000000002",
      provider: "livekit",
      period_key: monthKey(),
      reserved_minutes: 8700,
      actual_minutes: 0,
    }]);
    const result = await reserve("livekit");
    expect(result.data).toMatchObject({
      reserved: false,
      used_minutes: 8700,
      remaining_minutes: 300,
      reason: "provider_capacity_full",
    });
  });

  it("releases a failed room reservation and reconciles usage to attendance", async () => {
    expect((await reserve("zego")).data).toMatchObject({ reserved: true });
    await callRpc(store, "live_heartbeat", { p_session_id: SESSION }, LEARNER);
    push("live_attendance", [{
      session_id: SESSION,
      user_id: LEARNER,
      seconds_present: 121,
      first_joined_at: new Date().toISOString(),
      last_seen_at: new Date().toISOString(),
    }]);
    const reconciled = await callRpc(store, "reconcile_live_provider_usage", { p_session_id: SESSION }, MENTOR);
    expect(reconciled.data).toMatchObject({ reconciled: true, actual_minutes: expect.any(Number) });

    const released = await callRpc(store, "release_live_provider_capacity", {
      p_session_id: SESSION,
      p_provider: "zego",
    }, MENTOR);
    expect(released.data).toMatchObject({ released: true });
    expect(store.rows("live_provider_usage_reservations")).toHaveLength(0);
  });
});
