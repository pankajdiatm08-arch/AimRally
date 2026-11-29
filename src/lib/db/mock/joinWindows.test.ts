import { beforeEach, describe, expect, it } from "vitest";
import { callRpc } from "./rpc";
import { MockStore, type Row } from "./store";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  LATE JOIN WINDOWS (043)
 * ═══════════════════════════════════════════════════════════════════════
 *  The property worth pinning: `enrol()`'s own "this session has already
 *  started" guard is untouched (never exercised here — these RPCs are a
 *  SEPARATE door). Everything admitted through that door pays the
 *  session's existing price_paise, same as anyone who joined on time —
 *  there is no proration or discount path to test because none exists.
 * ═══════════════════════════════════════════════════════════════════════
 */

const MENTOR = "00000000-0000-0000-0000-0000000000b1";
const LEARNER = "00000000-0000-0000-0000-0000000000c1";
const OTHER_LEARNER = "00000000-0000-0000-0000-0000000000c2";
const OTHER_MENTOR = "00000000-0000-0000-0000-0000000000b2";

const SESSION = "00000000-0000-0000-0000-0000000000d1";
const FREE_SESSION = "00000000-0000-0000-0000-0000000000d2";
const FULL_SESSION = "00000000-0000-0000-0000-0000000000d3";

const MIN = 60_000;
const HOUR = 3600_000;

let store: MockStore;

function seed(): void {
  store = new MockStore();

  store.rows("feature_flags").push({
    key: "enableLateJoinRequests", enabled: true,
    learner_enabled: false, mentor_enabled: false, anonymous_enabled: false,
  } satisfies Row);

  // Started 10 minutes ago — inside the 'auto' 30-minute grace period.
  store.rows("sessions").push({
    id: SESSION, mentor_id: MENTOR, title: "BPSC mains, live",
    vertical_key: "bpsc", price_paise: 50000, status: "scheduled",
    capacity: 5, floor_learners: 1,
    scheduled_at: new Date(Date.now() - 10 * MIN).toISOString(),
    timezone: "Asia/Kolkata", duration_minutes: 60,
  } satisfies Row);

  store.rows("sessions").push({
    id: FREE_SESSION, mentor_id: MENTOR, title: "Free onboarding class",
    vertical_key: "bpsc", price_paise: 0, status: "scheduled",
    capacity: 5, floor_learners: 1,
    scheduled_at: new Date(Date.now() - 10 * MIN).toISOString(),
    timezone: "Asia/Kolkata", duration_minutes: 60,
  } satisfies Row);

  // Capacity 1, already taken — for the SESSION_FULL case.
  store.rows("sessions").push({
    id: FULL_SESSION, mentor_id: MENTOR, title: "One seat only",
    vertical_key: "bpsc", price_paise: 20000, status: "scheduled",
    capacity: 1, floor_learners: 1,
    scheduled_at: new Date(Date.now() - 10 * MIN).toISOString(),
    timezone: "Asia/Kolkata", duration_minutes: 60,
  } satisfies Row);
  store.rows("session_participants").push({
    session_id: FULL_SESSION, user_id: OTHER_LEARNER, seat_status: "confirmed",
    attended: false, joined_at: null, enrolled_at: new Date().toISOString(),
  } satisfies Row);
}

const rpc = (name: string, params: Record<string, unknown> = {}, uid: string | null = null) =>
  callRpc(store, name, params, uid);

function seedWindow(sessionId: string, mode: "auto" | "manual", opensAgoMs: number, closesInMs: number): void {
  store.rows("session_join_windows").push({
    id: `win-${sessionId}`, session_id: sessionId, mode,
    opens_at: new Date(Date.now() - opensAgoMs).toISOString(),
    closes_at: new Date(Date.now() + closesInMs).toISOString(),
    created_by: MENTOR, created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  } satisfies Row);
}

beforeEach(seed);

describe("set_join_window", () => {
  it("lets the session's mentor open an auto window", async () => {
    const r = await rpc("set_join_window", { p_session_id: SESSION, p_mode: "auto" }, MENTOR);
    expect(r.error).toBeNull();
    const d = r.data as { mode: string; opens_at: string; closes_at: string };
    expect(d.mode).toBe("auto");
    expect(new Date(d.closes_at).getTime()).toBeGreaterThan(Date.now());
  });

  it("refuses anyone who is not this session's mentor", async () => {
    const r = await rpc("set_join_window", { p_session_id: SESSION, p_mode: "auto" }, OTHER_MENTOR);
    expect(r.error?.message).toContain("FORBIDDEN");
  });

  it("fails closed when the flag is off", async () => {
    store.rows("feature_flags").find((f) => f.key === "enableLateJoinRequests")!.enabled = false;
    const r = await rpc("set_join_window", { p_session_id: SESSION, p_mode: "auto" }, MENTOR);
    expect(r.error?.message).toContain("FEATURE_DISABLED");
  });

  /**
   * 125's rollout: "listed" plus an on-override must let the LISTED mentor
   * through, not just the master switch. A raw `flag.enabled` read (the bug
   * this exists to catch) is false for a 'listed' rollout regardless of any
   * override, so it would wrongly refuse this mentor too.
   */
  it("lets a mentor through on an ON override while the rollout is 'listed' — not just a raw enabled check", async () => {
    const flag = store.rows("feature_flags").find((f) => f.key === "enableLateJoinRequests")!;
    flag.rollout = "listed";
    flag.enabled = false;
    store.rows("feature_flag_user_overrides").push(
      { flag_key: "enableLateJoinRequests", user_id: MENTOR, enabled: true, reason: "pilot" } satisfies Row
    );

    const r = await rpc("set_join_window", { p_session_id: SESSION, p_mode: "auto" }, MENTOR);
    expect(r.error).toBeNull();
  });

  it("still refuses a mentor NOT on the list while the rollout is 'listed'", async () => {
    const flag = store.rows("feature_flags").find((f) => f.key === "enableLateJoinRequests")!;
    flag.rollout = "listed";
    flag.enabled = false;

    const r = await rpc("set_join_window", { p_session_id: SESSION, p_mode: "auto" }, MENTOR);
    expect(r.error?.message).toContain("FEATURE_DISABLED");
  });

  it("manual mode needs both an open and a close time", async () => {
    const r = await rpc("set_join_window", { p_session_id: SESSION, p_mode: "manual" }, MENTOR);
    expect(r.error?.message).toContain("VALIDATION_FAILED");
  });

  it("refuses an auto window whose 30-minute grace period has already passed", async () => {
    store.rows("sessions").find((s) => s.id === SESSION)!.scheduled_at =
      new Date(Date.now() - 2 * HOUR).toISOString();
    const r = await rpc("set_join_window", { p_session_id: SESSION, p_mode: "auto" }, MENTOR);
    expect(r.error?.message).toContain("VALIDATION_FAILED");
  });

  it("replaces the existing window rather than adding a second one", async () => {
    await rpc("set_join_window", { p_session_id: SESSION, p_mode: "auto" }, MENTOR);
    await rpc("set_join_window", {
      p_session_id: SESSION, p_mode: "manual",
      p_opens_at: new Date().toISOString(), p_closes_at: new Date(Date.now() + HOUR).toISOString(),
    }, MENTOR);
    const rows = store.rows("session_join_windows").filter((w) => w.session_id === SESSION);
    expect(rows.length).toBe(1);
    expect(rows[0]?.mode).toBe("manual");
  });
});

describe("submit_join_request — auto window", () => {
  it("admits a learner immediately, at the session's ordinary price", async () => {
    seedWindow(SESSION, "auto", MIN, HOUR);
    const r = await rpc("submit_join_request", { p_session_id: SESSION }, LEARNER);
    expect(r.error).toBeNull();
    expect((r.data as { status: string }).status).toBe("auto_admitted");

    const seat = store.rows("session_participants")
      .find((p) => p.session_id === SESSION && p.user_id === LEARNER);
    expect(seat?.seat_status).toBe("reserved"); // paid session — still owes payment
  });

  it("confirms a free session's seat outright, with nothing to pay", async () => {
    seedWindow(FREE_SESSION, "auto", MIN, HOUR);
    await rpc("submit_join_request", { p_session_id: FREE_SESSION }, LEARNER);
    const seat = store.rows("session_participants")
      .find((p) => p.session_id === FREE_SESSION && p.user_id === LEARNER);
    expect(seat?.seat_status).toBe("confirmed");
  });

  it("refuses once the window has closed", async () => {
    seedWindow(SESSION, "auto", 2 * HOUR, -HOUR); // closed an hour ago
    const r = await rpc("submit_join_request", { p_session_id: SESSION }, LEARNER);
    expect(r.error?.message).toContain("WINDOW_CLOSED");
  });

  it("refuses before the window opens", async () => {
    seedWindow(SESSION, "auto", -HOUR, 2 * HOUR); // opens an hour from now
    const r = await rpc("submit_join_request", { p_session_id: SESSION }, LEARNER);
    expect(r.error?.message).toContain("WINDOW_CLOSED");
  });

  it("refuses when no window was ever configured", async () => {
    const r = await rpc("submit_join_request", { p_session_id: SESSION }, LEARNER);
    expect(r.error?.message).toContain("WINDOW_CLOSED");
  });

  it("lets a learner through on an ON override while the rollout is 'listed' (125)", async () => {
    seedWindow(SESSION, "auto", MIN, HOUR);
    const flag = store.rows("feature_flags").find((f) => f.key === "enableLateJoinRequests")!;
    flag.rollout = "listed";
    flag.enabled = false;
    store.rows("feature_flag_user_overrides").push(
      { flag_key: "enableLateJoinRequests", user_id: LEARNER, enabled: true, reason: "pilot" } satisfies Row
    );

    const r = await rpc("submit_join_request", { p_session_id: SESSION }, LEARNER);
    expect(r.error).toBeNull();
  });

  it("refuses the session's own mentor", async () => {
    seedWindow(SESSION, "auto", MIN, HOUR);
    const r = await rpc("submit_join_request", { p_session_id: SESSION }, MENTOR);
    expect(r.error?.message).toContain("FORBIDDEN");
  });

  it("refuses someone already holding a seat", async () => {
    seedWindow(SESSION, "auto", MIN, HOUR);
    store.rows("session_participants").push({
      session_id: SESSION, user_id: LEARNER, seat_status: "reserved",
      attended: false, joined_at: null, enrolled_at: new Date().toISOString(),
    } satisfies Row);
    const r = await rpc("submit_join_request", { p_session_id: SESSION }, LEARNER);
    expect(r.error?.message).toContain("ALREADY_JOINED");
  });

  it("still respects capacity during an open window", async () => {
    seedWindow(FULL_SESSION, "auto", MIN, HOUR);
    const r = await rpc("submit_join_request", { p_session_id: FULL_SESSION }, LEARNER);
    expect(r.error?.message).toContain("SESSION_FULL");
  });
});

describe("submit_join_request — manual window", () => {
  it("queues a pending request rather than admitting outright", async () => {
    seedWindow(SESSION, "manual", MIN, HOUR);
    const r = await rpc("submit_join_request", { p_session_id: SESSION }, LEARNER);
    expect(r.error).toBeNull();
    expect((r.data as { status: string }).status).toBe("pending");

    const seat = store.rows("session_participants")
      .find((p) => p.session_id === SESSION && p.user_id === LEARNER);
    expect(seat).toBeUndefined(); // not admitted yet — waiting on the mentor
  });

  it("refuses a second request while one is already pending", async () => {
    seedWindow(SESSION, "manual", MIN, HOUR);
    await rpc("submit_join_request", { p_session_id: SESSION }, LEARNER);
    const second = await rpc("submit_join_request", { p_session_id: SESSION }, LEARNER);
    expect(second.error?.message).toContain("JOIN_REQUEST_ALREADY_PENDING");
  });
});

describe("decide_join_request", () => {
  async function fileRequest(): Promise<string> {
    seedWindow(SESSION, "manual", MIN, HOUR);
    const r = await rpc("submit_join_request", { p_session_id: SESSION }, LEARNER);
    return (r.data as { id: string }).id;
  }

  it("approval admits the learner in the same call", async () => {
    const id = await fileRequest();
    const r = await rpc("decide_join_request", { p_request_id: id, p_decision: "approve" }, MENTOR);
    expect(r.error).toBeNull();
    expect((r.data as { status: string }).status).toBe("approved");

    const seat = store.rows("session_participants")
      .find((p) => p.session_id === SESSION && p.user_id === LEARNER);
    expect(seat?.seat_status).toBe("reserved");
  });

  it("decline records the reason and admits nobody", async () => {
    const id = await fileRequest();
    const r = await rpc(
      "decide_join_request",
      { p_request_id: id, p_decision: "decline", p_reason: "class is at its safe limit" },
      MENTOR
    );
    expect(r.error).toBeNull();
    expect((r.data as { status: string }).status).toBe("declined");

    const req = store.rows("session_join_requests").find((x) => x.id === id);
    expect(req?.decline_reason).toBe("class is at its safe limit");
    const seat = store.rows("session_participants")
      .find((p) => p.session_id === SESSION && p.user_id === LEARNER);
    expect(seat).toBeUndefined();
  });

  it("refuses anyone who is not this session's mentor", async () => {
    const id = await fileRequest();
    const r = await rpc("decide_join_request", { p_request_id: id, p_decision: "approve" }, OTHER_MENTOR);
    expect(r.error?.message).toContain("FORBIDDEN");
  });

  it("refuses to decide the same request twice", async () => {
    const id = await fileRequest();
    await rpc("decide_join_request", { p_request_id: id, p_decision: "approve" }, MENTOR);
    const again = await rpc("decide_join_request", { p_request_id: id, p_decision: "decline" }, MENTOR);
    expect(again.error?.message).toContain("JOIN_REQUEST_ALREADY_DECIDED");
  });
});
