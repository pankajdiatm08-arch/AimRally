import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { callRpc } from "./rpc";
import { MockStore, type Row } from "./store";

const PLATFORM_ADMIN = "00000000-0000-4000-8000-000000000299";

let store: MockStore;

beforeEach(() => {
  store = new MockStore(false, true);
  store.rows("role_memberships").push({
    user_id: PLATFORM_ADMIN, role: "admin", status: "active",
  } satisfies Row);
  store.rows("admin_profiles").push({
    user_id: PLATFORM_ADMIN, scopes: ["platform"],
  } satisfies Row);
  store.rows("analytics_settings").push({ id: 1, retention_days: 365 } satisfies Row);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-26T19:00:00Z"));
});

afterEach(() => vi.useRealTimers());

describe("299 - analytics overview uses the India calendar in the mock too", () => {
  it("does not merge the two sides of an India midnight into the same UTC day", async () => {
    store.rows("product_events").push(
      { id: 1, event_name: "before_india_midnight", actor_id: null, occurred_at: "2026-10-26T18:29:59Z" },
      { id: 2, event_name: "after_india_midnight", actor_id: null, occurred_at: "2026-10-26T18:30:00Z" },
    );

    const result = await callRpc(store, "analytics_overview", { p_days: 1 }, PLATFORM_ADMIN);

    expect(result.error).toBeNull();
    expect((result.data as { daily: Array<{ day: string; count: number }> }).daily).toEqual([
      { day: "2026-10-26", count: 1 },
      { day: "2026-10-27", count: 1 },
    ]);
  });
});
