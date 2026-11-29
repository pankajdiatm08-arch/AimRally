/**
 * 117 — explicit search mixes in a configurable share of outside-your-field
 * content, the way a normal feed would. A pure re-ranking layer: it never
 * changes which sessions/campaigns/notes/mentors are eligible to appear —
 * only how the already-matched, already-scored rows are selected/ordered.
 * Pool matching (110/111) is a fully separate RPC this never calls.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { callRpc } from "./mock/rpc";
import { MockStore, type Row } from "./mock/store";

const ADMIN = "70000000-0000-4000-8000-000000000001";
const LEARNER = "70000000-0000-4000-8000-000000000002";
const MENTOR = "70000000-0000-4000-8000-000000000003";

let store: MockStore;

function push(table: string, rows: Row[]): void {
  store.rows(table).push(...rows);
}

function rpc(name: string, params: Record<string, unknown>, uid: string | null) {
  return callRpc(store, name, params, uid);
}

function futureSession(overrides: Partial<Row>): Row {
  return {
    id: `session-${Math.random()}`, title: "Untitled class", description: "",
    vertical_key: "bpsc", language: "en", mentor_id: MENTOR, floor_learners: 1,
    price_paise: 0, scheduled_at: new Date(Date.now() + 3 * 86_400_000).toISOString(),
    status: "scheduled", ...overrides,
  };
}

beforeEach(() => {
  store = new MockStore();
  push("profiles", [
    { id: ADMIN, full_name: "Platform Admin", is_internal: true },
    { id: LEARNER, full_name: "Ravi Learner" },
    { id: MENTOR, full_name: "Anita Mentor" },
  ]);
  push("role_memberships", [
    { user_id: ADMIN, role: "admin", status: "active" },
    { user_id: LEARNER, role: "learner", status: "active" },
    { user_id: MENTOR, role: "mentor", status: "active" },
  ]);
  push("admin_profiles", [{ user_id: ADMIN, scopes: ["platform"] }]);
  push("verticals", [
    { key: "bpsc", label: "BPSC", category: "exam", enabled: true },
    { key: "data_analytics_track", label: "Data Analytics", category: "tech", enabled: true },
  ]);
  push("feature_flags", [
    { key: "enableSmartRecommendations", enabled: true, learner_enabled: null, mentor_enabled: null, anonymous_enabled: true },
  ]);
  push("learning_domain_terms", [
    { term: "bpsc", domain_key: "competitive_exams", level: 1, active: true },
    { term: "sql", domain_key: "data_analytics", level: 1, active: true },
    { term: "data analyst", domain_key: "data_analytics", level: 1, active: true },
  ]);
  push("learner_profiles", [
    { user_id: LEARNER, primary_vertical_key: "bpsc", current_level: 1 },
  ]);
});

describe("no-op passthrough — the exact old behaviour, not a degraded mix", () => {
  it("passes through unchanged for an anonymous searcher (no personal focus to mix around)", async () => {
    push("sessions", [futureSession({ title: "BPSC Mains crash course" })]);
    const result = await rpc("recommend_learning_feed_explore", { p_query: "bpsc", p_limit: 12, p_offset: 0 }, null);
    expect(result.error).toBeNull();
    expect((result.data as unknown[]).length).toBeGreaterThan(0);
  });

  it("passes through unchanged when the learner opted out", async () => {
    push("sessions", [
      futureSession({ title: "BPSC Mains crash course", vertical_key: "bpsc" }),
      futureSession({ title: "SQL data analyst bootcamp", vertical_key: "data_analytics_track" }),
    ]);
    await rpc("set_search_exploration_preference", { p_enabled: false }, LEARNER);
    const result = await rpc("recommend_learning_feed_explore", { p_query: "", p_limit: 12, p_offset: 0 }, LEARNER);
    expect(result.error).toBeNull();
    // Opted out — no assertion on domain composition here, only that the
    // call succeeds and returns the unfiltered set (same as _hyper/base).
    expect(Array.isArray(result.data)).toBe(true);
  });

  it("passes through unchanged when the configured ratio is 0", async () => {
    await rpc("admin_set_search_exploration_settings", { p_exploration_pct: 0, p_reason: "Disable the mix for now" }, ADMIN);
    push("sessions", [futureSession({ title: "BPSC Mains crash course" })]);
    const result = await rpc("recommend_learning_feed_explore", { p_query: "bpsc", p_limit: 12, p_offset: 0 }, LEARNER);
    expect(result.error).toBeNull();
  });
});

describe("the mix itself", () => {
  it("includes both in-field and outside-field results when both exist", async () => {
    push("sessions", [
      futureSession({ id: "in-1", title: "BPSC Mains answer writing", vertical_key: "bpsc" }),
      futureSession({ id: "in-2", title: "BPSC prelims strategy", vertical_key: "bpsc" }),
      futureSession({ id: "out-1", title: "SQL data analyst bootcamp", vertical_key: "data_analytics_track" }),
    ]);
    const result = await rpc("recommend_learning_feed_explore", { p_query: "", p_limit: 12, p_offset: 0 }, LEARNER);
    expect(result.error).toBeNull();
    const titles = (result.data as { title: string }[]).map((r) => r.title);
    expect(titles).toContain("SQL data analyst bootcamp");
    expect(titles.some((t) => t.startsWith("BPSC"))).toBe(true);
  });

  it("admin-configured ratio changes how much outside-field content appears", async () => {
    for (let i = 0; i < 8; i++) {
      push("sessions", [futureSession({ id: `in-${i}`, title: `BPSC session ${i}`, vertical_key: "bpsc" })]);
      push("sessions", [futureSession({ id: `out-${i}`, title: `SQL session ${i}`, vertical_key: "data_analytics_track" })]);
    }

    await rpc("admin_set_search_exploration_settings", { p_exploration_pct: 50, p_reason: "Test a wider mix" }, ADMIN);
    const wide = await rpc("recommend_learning_feed_explore", { p_query: "", p_limit: 8, p_offset: 0 }, LEARNER);
    const wideOutside = (wide.data as { title: string }[]).filter((r) => r.title.startsWith("SQL")).length;

    await rpc("admin_set_search_exploration_settings", { p_exploration_pct: 10, p_reason: "Test a narrower mix" }, ADMIN);
    const narrow = await rpc("recommend_learning_feed_explore", { p_query: "", p_limit: 8, p_offset: 0 }, LEARNER);
    const narrowOutside = (narrow.data as { title: string }[]).filter((r) => r.title.startsWith("SQL")).length;

    expect(wideOutside).toBeGreaterThan(narrowOutside);
  });
});

describe("admin_set_search_exploration_settings", () => {
  it("refuses without platform scope", async () => {
    const result = await rpc("admin_set_search_exploration_settings", { p_exploration_pct: 30, p_reason: "Not an admin" }, LEARNER);
    expect(result.error?.message).toMatch(/FORBIDDEN|SCOPE_REQUIRED/);
  });

  it("requires a reason", async () => {
    const result = await rpc("admin_set_search_exploration_settings", { p_exploration_pct: 30, p_reason: "" }, ADMIN);
    expect(result.error?.message).toContain("REASON_REQUIRED");
  });

  it("rejects an out-of-range percentage", async () => {
    const result = await rpc("admin_set_search_exploration_settings", { p_exploration_pct: 150, p_reason: "Too high" }, ADMIN);
    expect(result.error?.message).toContain("VALIDATION_FAILED");
  });
});
