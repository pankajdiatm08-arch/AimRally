/**
 * 227 on the mock driver: `set_recommendation_personalization` and
 * `recommend_learning_feed_explore_classic`. The same sequence runs against
 * real Postgres in `pglite/personalizationGate.test.ts`, which also compares
 * the two drivers directly.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { callRpc } from "./rpc";
import { MockStore, type Row } from "./store";

const LEARNER = "72270000-0000-4000-8000-000000000001";
const OTHER = "72270000-0000-4000-8000-000000000002";
const PARTNER_ONLY = "72270000-0000-4000-8000-000000000003";
const MENTOR = "72270000-0000-4000-8000-000000000004";

let store: MockStore;
const rpc = (name: string, params: Record<string, unknown>, uid: string | null) => callRpc(store, name, params, uid);
const prefOf = (uid: string) => store.rows("recommendation_preferences").find((r) => r.user_id === uid);

function setHyperFlag(on: boolean): void {
  const rows = store.rows("feature_flags");
  const existing = rows.find((r) => r.key === "enableHyperPersonalRecommendations");
  const value = { key: "enableHyperPersonalRecommendations", enabled: on, rollout: on ? "all" : "none", learner_enabled: on ? true : false, mentor_enabled: false, anonymous_enabled: false };
  if (existing) Object.assign(existing, value);
  else rows.push(value);
}

function session(over: Partial<Row>): Row {
  return {
    id: `s-${Math.random()}`, title: "Untitled", description: "", vertical_key: "bpsc", language: "en",
    mentor_id: MENTOR, floor_learners: 1, price_paise: 0, visibility: "public",
    scheduled_at: new Date(Date.now() + 3 * 86_400_000).toISOString(), status: "scheduled", ...over,
  };
}

beforeEach(() => {
  store = new MockStore(false, true);
  store.rows("profiles").push(
    { id: LEARNER, full_name: "Ravi" }, { id: OTHER, full_name: "Priya" },
    { id: PARTNER_ONLY, full_name: "Gita" }, { id: MENTOR, full_name: "Anita" },
  );
  store.rows("role_memberships").push(
    { user_id: LEARNER, role: "learner", status: "active" },
    { user_id: OTHER, role: "learner", status: "active" },
    { user_id: PARTNER_ONLY, role: "mentor", status: "active" },
    { user_id: MENTOR, role: "mentor", status: "active" },
  );
  store.rows("verticals").push(
    { key: "bpsc", label: "BPSC", category: "exam", enabled: true },
    { key: "data_analytics_track", label: "Data Analytics", category: "tech", enabled: true },
  );
  store.rows("feature_flags").push(
    { key: "enableSmartRecommendations", enabled: true, rollout: "all", learner_enabled: null, mentor_enabled: null, anonymous_enabled: true },
  );
  store.rows("learning_domain_terms").push(
    { term: "bpsc", domain_key: "competitive_exams", level: 1, active: true },
    { term: "sql", domain_key: "data_analytics", level: 1, active: true },
  );
  store.rows("learner_profiles").push({ user_id: LEARNER, primary_vertical_key: "bpsc", current_level: 1 });
  setHyperFlag(true);
});

describe("set_recommendation_personalization (mock)", () => {
  it("never chosen is no row at all — read as null", () => {
    expect(prefOf(LEARNER)).toBeUndefined();
  });

  it("stores true, false and null for the caller, and returns what it stored", async () => {
    for (const value of [true, false, null] as const) {
      const r = await rpc("set_recommendation_personalization", { p_personalized: value }, LEARNER);
      expect(r.error).toBeNull();
      expect(r.data).toBe(value);
      expect(prefOf(LEARNER)?.personalized).toBe(value);
    }
  });

  it("writes only the caller's row", async () => {
    await rpc("set_recommendation_personalization", { p_personalized: true }, OTHER);
    await rpc("set_recommendation_personalization", { p_personalized: false }, LEARNER);
    expect(prefOf(OTHER)?.personalized).toBe(true);
    expect(prefOf(LEARNER)?.personalized).toBe(false);
  });

  it("refuses anonymous, non-learner and admin-off callers, in that order, writing nothing", async () => {
    expect((await rpc("set_recommendation_personalization", { p_personalized: true }, null)).error?.message).toBe("UNAUTHENTICATED");
    expect((await rpc("set_recommendation_personalization", { p_personalized: true }, PARTNER_ONLY)).error?.message).toBe("ROLE_NOT_HELD");
    setHyperFlag(false);
    expect((await rpc("set_recommendation_personalization", { p_personalized: true }, LEARNER)).error?.message).toBe("FEATURE_DISABLED");
    expect(store.rows("recommendation_preferences")).toHaveLength(0);
  });

  it("the digest-settings writer does not clobber the choice, and this writer does not clobber them", async () => {
    await rpc("set_search_exploration_preference", { p_enabled: false }, LEARNER);
    await rpc("set_recommendation_personalization", { p_personalized: true }, LEARNER);
    expect(prefOf(LEARNER)?.explore_outside_focus).toBe(false);
    await rpc("set_recommendation_preferences", { p_enabled: true, p_behavior: true, p_cadence: "weekly", p_max_cards: 4, p_quiet: true }, LEARNER);
    expect(prefOf(LEARNER)?.personalized).toBe(true);
    expect(prefOf(LEARNER)?.digest_cadence).toBe("weekly");
  });
});

describe("recommend_learning_feed_explore_classic (mock)", () => {
  beforeEach(() => {
    store.rows("sessions").push(
      session({ id: "in-1", title: "BPSC Mains answer writing", vertical_key: "bpsc" }),
      session({ id: "in-2", title: "BPSC prelims strategy", vertical_key: "bpsc" }),
      session({ id: "out-1", title: "SQL data analyst bootcamp", vertical_key: "data_analytics_track" }),
    );
  });

  const ids = (r: { data: unknown }) => (r.data as { entity_id: string }[]).map((x) => x.entity_id);

  it("with the admin flag OFF it returns exactly what the existing explore returns", async () => {
    setHyperFlag(false);
    for (const [query, uid] of [["", LEARNER], ["bpsc", LEARNER], ["sql", null], ["", OTHER]] as const) {
      const existing = await rpc("recommend_learning_feed_explore", { p_query: query, p_limit: 12, p_offset: 0 }, uid);
      const classic = await rpc("recommend_learning_feed_explore_classic", { p_query: query, p_limit: 12, p_offset: 0 }, uid);
      expect(classic).toEqual(existing);
    }
  });

  it("with the admin flag ON it still returns the flag-OFF ranking — it ignores the admin flag", async () => {
    setHyperFlag(false);
    const before = await rpc("recommend_learning_feed_explore", { p_query: "bpsc", p_limit: 12, p_offset: 0 }, OTHER);
    setHyperFlag(true);
    const classic = await rpc("recommend_learning_feed_explore_classic", { p_query: "bpsc", p_limit: 12, p_offset: 0 }, OTHER);
    expect(classic).toEqual(before);
  });

  it("still mixes outside-field results for a learner with a focus (the exploration mix is classic)", async () => {
    const r = await rpc("recommend_learning_feed_explore_classic", { p_query: "", p_limit: 12, p_offset: 0 }, LEARNER);
    expect(r.error).toBeNull();
    expect(ids(r)).toEqual(expect.arrayContaining(["in-1", "in-2", "out-1"]));
  });
});
