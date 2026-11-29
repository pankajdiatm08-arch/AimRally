import { beforeEach, describe, expect, it } from "vitest";
import { callRpc } from "./rpc";
import { MockStore, type Row } from "./store";

/**
 * 302 on the mock driver (the default local driver): the same part clock,
 * refusals and server-decided part as Postgres, which
 * pglite/externalContinuation302.test.ts pins.
 */
const MENTOR = "00000000-0000-0000-0000-000000302a01";
const LEARNER = "00000000-0000-0000-0000-000000302c01";
const SESSION = "00000000-0000-0000-0000-000000302f01";
const MEET1 = "https://meet.google.com/abc-defg-hij";
const MEET2 = "https://meet.google.com/klm-nopq-rst";
const MEET3 = "https://meet.google.com/uvw-xyza-bcd";

type R = { data?: unknown; error?: unknown };

let store: MockStore;
const rpc = async (name: string, params: Record<string, unknown>, uid: string | null): Promise<R> =>
  callRpc(store, name, params, uid);
const data = (r: R) => {
  if (r.error) throw new Error(`expected success, got ${JSON.stringify(r.error)}`);
  return r.data as Row;
};
const code = (r: R) => String((r.error as { message?: string } | null)?.message ?? "");
const setParts = (urls: string[], uid: string = MENTOR) =>
  rpc("set_session_external_delivery_parts", { p_session_id: SESSION, p_join_urls: urls }, uid);
const resolve = async (part: number | null = null) =>
  data(await rpc("session_external_delivery_for_server", { p_session_id: SESSION, p_requested_part: part }, null));
const status = async () => data(await rpc("session_external_delivery_status", { p_session_id: SESSION }, LEARNER));
const elapse = (minutes: number) => {
  const room = store.rows("live_rooms").find((r) => r.session_id === SESSION)!;
  room.opened_at = new Date(Date.now() - minutes * 60_000).toISOString();
};

beforeEach(async () => {
  store = new MockStore(false, true);
  const push = (t: string, rows: Row[]) => store.rows(t).push(...rows);
  push("feature_flags", [{
    key: "enableExternalMeetingHandoff", enabled: true, rollout: "all",
    learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, parent_key: null,
  }]);
  push("profiles", [{ id: MENTOR, full_name: "302 Mentor" }, { id: LEARNER, full_name: "302 Learner" }]);
  push("role_memberships", [
    { user_id: MENTOR, role: "mentor", status: "active" },
    { user_id: LEARNER, role: "learner", status: "active" },
  ]);
  push("mentor_profiles", [{ user_id: MENTOR, verified_title: "BPSC 2025 qualifier" }]);
  push("sessions", [{
    id: SESSION, mentor_id: MENTOR, title: "302 class", status: "scheduled",
    scheduled_at: new Date(Date.now() + 10 * 60_000).toISOString(), duration_minutes: 120,
  }]);
  push("session_participants", [{ session_id: SESSION, user_id: LEARNER, seat_status: "confirmed" }]);
  data(await rpc("upsert_session_external_delivery", {
    p_session_id: SESSION, p_provider: "google_meet", p_join_url: MEET1, p_time_limit_minutes: 40,
  }, MENTOR));
});

describe("302 mock — setting continuation meetings", () => {
  it("refuses what Postgres refuses, and writes nothing on a refusal", async () => {
    expect(code(await setParts([MEET2], LEARNER))).toMatch(/FORBIDDEN/);
    expect(code(await setParts(["https://zoom.us/j/1234567"]))).toMatch(/VALIDATION_FAILED/);
    expect(code(await setParts(["https://meet.google.com\t@evil.example/x"]))).toMatch(/VALIDATION_FAILED/);
    expect(code(await setParts([MEET1]))).toMatch(/VALIDATION_FAILED/);
    expect(code(await setParts([MEET2, MEET2]))).toMatch(/VALIDATION_FAILED/);
    expect(store.rows("session_external_delivery_parts")).toHaveLength(0);

    expect(data(await setParts([MEET2, MEET3]))).toMatchObject({ part_count: 3, current_part: 1, next_part: 2, part_interval_minutes: 35 });
    const audit = store.rows("audit_log").filter((a) => a.action === "session.external_delivery_parts_set");
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit[0]!.metadata)).not.toContain("klm-nopq");
  });

  it("removing part 1 removes its continuation meetings", async () => {
    data(await setParts([MEET2]));
    data(await rpc("remove_session_external_delivery", { p_session_id: SESSION }, MENTOR));
    expect(store.rows("session_external_delivery_parts")).toHaveLength(0);
  });
});

describe("305 mock — only real provider destinations may be saved", () => {
  it("matches the database's provider home/create-page refusal", async () => {
    for (const [provider, url] of [
      ["google_meet", "https://meet.google.com/new"],
      ["zoom", "https://zoom.us/meeting/schedule"],
      ["zoom", "https://zoom.us"],
    ]) {
      expect(code(await rpc("upsert_session_external_delivery", {
        p_session_id: SESSION, p_provider: provider, p_join_url: url, p_time_limit_minutes: 40,
      }, MENTOR))).toMatch(/VALIDATION_FAILED/);
    }
    expect(store.rows("session_external_deliveries")[0]!.join_url).toBe(MEET1);
    expect(code(await setParts(["https://meet.google.com/new"]))).toMatch(/VALIDATION_FAILED/);
    expect(store.rows("session_external_delivery_parts")).toHaveLength(0);
  });
});

describe("302 mock — the part clock and the resolver", () => {
  beforeEach(async () => {
    data(await setParts([MEET2, MEET3]));
    // The window opens 30 minutes before the start; the class starts in 10.
    data(await rpc("open_session_external_delivery", { p_session_id: SESSION }, MENTOR));
  });

  it("part 2 from minute 35 and part 3 from minute 70", async () => {
    elapse(10);
    expect(await status()).toMatchObject({ current_part: 1, next_part: 2 });
    elapse(36);
    expect(await status()).toMatchObject({ current_part: 2, next_part: 3 });
    elapse(71);
    expect(await status()).toMatchObject({ current_part: 3, next_part: null, next_part_at: null });
  });

  it("a late joiner lands in the live part; the next part only near its start", async () => {
    elapse(20);
    expect(await resolve(2)).toMatchObject({ join_url: MEET1, part: 1 });
    elapse(34);
    expect(await resolve(2)).toMatchObject({ join_url: MEET2, part: 2 });
    expect(await resolve(3)).toMatchObject({ join_url: MEET1, part: 1 });
    elapse(45);
    expect(await resolve()).toMatchObject({ join_url: MEET2, part: 2, part_count: 3 });
    expect(await resolve(1)).toMatchObject({ join_url: MEET2, part: 2 });
  });
});
