import { describe, expect, it } from "vitest";
import { MockStore } from "./store";
import { callRpc } from "./rpc";

/**
 * 239 + 245 on the mock driver: the four functions that had no twin until
 * the full suite's contract test found them. Same refusals as the SQL.
 */
const LEARNER = "7239f000-0000-4000-8000-000000000001";
const ADMIN = "7239f000-0000-4000-8000-000000000002";
const SESSION = "7239f000-0000-4000-8000-0000000000aa";

function store(opts: { optedIn?: boolean; flags?: boolean; ai?: boolean } = {}) {
  const s = new MockStore(false, true);
  s.rows("profiles").push(
    { id: LEARNER, full_name: "Feedback learner", timezone: "Asia/Kolkata" },
    { id: ADMIN, full_name: "Staff", is_internal: true },
  );
  s.rows("role_memberships").push(
    { user_id: LEARNER, role: "learner", status: "active" },
    { user_id: ADMIN, role: "admin", status: "active" },
  );
  s.rows("admin_profiles").push({ user_id: ADMIN, scopes: ["platform"] });
  if (opts.optedIn !== false) s.rows("recommendation_preferences").push({ user_id: LEARNER, behavior_signals_enabled: true });
  for (const key of ["enableRecommendationBehaviorSignals", "enableHyperPersonalRecommendations"]) {
    s.rows("feature_flags").push({ key, enabled: opts.flags !== false, rollout: opts.flags === false ? "none" : "all", learner_enabled: opts.flags !== false });
  }
  // 250: storing an AI concept also needs AI search understanding on.
  const ai = opts.ai !== false && opts.flags !== false;
  s.rows("feature_flags").push({ key: "enableAiUnderstanding", enabled: ai, rollout: ai ? "all" : "none", learner_enabled: ai });
  s.rows("feature_flags").push({ key: "enableAiSearchUnderstanding", enabled: ai, rollout: ai ? "all" : "none", learner_enabled: ai, parent_key: "enableAiUnderstanding" });
  // Wed 21 Oct 2026, 14:00 IST — a weekday afternoon.
  s.rows("sessions").push({ id: SESSION, title: "Afternoon class", scheduled_at: "2026-10-21T08:30:00.000Z", status: "scheduled" });
  return s;
}

const dismiss = (reason: string | null, over: Record<string, unknown> = {}) => ({
  p_kind: "session", p_entity_id: SESSION, p_action: "dismiss", p_reason: reason,
  p_position: 3, p_surface: "search", p_query_fingerprint: null, ...over,
});

describe("record_recommendation_feedback_detail (mock)", () => {
  it("stores the reason, position and surface for an opted-in learner", async () => {
    const s = store();
    expect((await callRpc(s, "record_recommendation_feedback_detail", dismiss("already_know"), LEARNER)).data).toBe(true);
    expect(s.rows("recommendation_feedback")).toEqual([
      expect.objectContaining({ user_id: LEARNER, action: "dismiss", reason: "already_know", shown_position: 3, surface: "search" }),
    ]);
  });

  it("'wrong_time' records the slot the class runs in, in the learner's zone (245)", async () => {
    const s = store();
    await callRpc(s, "record_recommendation_feedback_detail", dismiss("wrong_time"), LEARNER);
    await callRpc(s, "record_recommendation_feedback_detail", dismiss("wrong_time"), LEARNER);
    expect(s.rows("learner_schedule_preferences")).toEqual([
      expect.objectContaining({ user_id: LEARNER, day_kind: "weekday", daypart: "afternoon", signals: 2 }),
    ]);
  });

  it("writes nothing for a signed-out caller, with the flag off, or without the opt-in", async () => {
    for (const [s, who] of [[store(), null], [store({ flags: false }), LEARNER], [store({ optedIn: false }), LEARNER]] as const) {
      expect((await callRpc(s, "record_recommendation_feedback_detail", dismiss("not_now"), who)).data).toBe(false);
      expect(s.rows("recommendation_feedback")).toHaveLength(0);
    }
  });

  it("refuses a reason on anything but a dismissal, and an unknown reason or surface", async () => {
    const s = store();
    const err = async (p: Record<string, unknown>) => (await callRpc(s, "record_recommendation_feedback_detail", p, LEARNER)).error?.message ?? null;
    expect(await err(dismiss("already_know", { p_action: "open" }))).toMatch(/^VALIDATION_FAILED: recommendation_feedback=reason/);
    expect(await err(dismiss("bored"))).toMatch(/=reason/);
    expect(await err(dismiss(null, { p_surface: "elsewhere" }))).toMatch(/=surface/);
    expect(await err(dismiss(null, { p_position: 0 }))).toMatch(/=position/);
    expect(await err(dismiss(null, { p_kind: "planet" }))).toBe("VALIDATION_FAILED");
  });
});

describe("remember_query_expansion (mock)", () => {
  it("keeps up to eight cleaned, distinct concepts, never the query itself", async () => {
    const s = store();
    // Normalised first, as `hyper_text_normalized` does: "Data-Viz!" is "data viz".
    const out = await callRpc(s, "remember_query_expansion", { p_query: "SQL case interviews", p_related: ["Product Analytics", "product analytics", "sql case interviews", "x", "Data-Viz!"], p_provider: "gemini" }, LEARNER);
    expect(out.data).toBe(true);
    const [row] = s.rows("hyper_query_expansions");
    expect(row).toMatchObject({ user_id: LEARNER, provider: "gemini" });
    expect(row?.related).toContain("product analytics");
    expect(row?.related).not.toContain("sql case interviews");
    expect(row?.related).not.toContain("x");
    expect((row?.related as string[]).filter((t) => t === "product analytics")).toHaveLength(1);
  });

  it("does nothing signed out or with the hyper path off", async () => {
    expect((await callRpc(store(), "remember_query_expansion", { p_query: "sql", p_related: ["data"] }, null)).data).toBe(false);
    expect((await callRpc(store({ flags: false }), "remember_query_expansion", { p_query: "sql", p_related: ["data"] }, LEARNER)).data).toBe(false);
  });

  it("250: stores nothing with AI search understanding off, Hyper still on", async () => {
    const s = store({ ai: false });
    expect((await callRpc(s, "remember_query_expansion", { p_query: "sql", p_related: ["data"] }, LEARNER)).data).toBe(false);
    expect(s.rows("hyper_query_expansions")).toHaveLength(0);
  });
});

describe("admin_upsert / admin_delete_hyper_lexicon (mock)", () => {
  const entry = { p_kind: "concept_link", p_term: "SQL  Case", p_value: "product analytics", p_note: null, p_active: true, p_reason: "seed" };

  it("platform scope, reason required, value shape checked, every change audited", async () => {
    const s = store();
    expect((await callRpc(s, "admin_upsert_hyper_lexicon", entry, LEARNER)).error?.message).toBe("FORBIDDEN");
    expect((await callRpc(s, "admin_upsert_hyper_lexicon", { ...entry, p_reason: " " }, ADMIN)).error?.message).toBe("REASON_REQUIRED");
    expect((await callRpc(s, "admin_upsert_hyper_lexicon", { ...entry, p_kind: "day", p_value: "someday" }, ADMIN)).error?.message).toBe("VALIDATION_FAILED");
    const id = (await callRpc(s, "admin_upsert_hyper_lexicon", entry, ADMIN)).data;
    expect(s.rows("hyper_lexicon")).toEqual([expect.objectContaining({ id, term: "sql case", value: "product analytics" })]);
    // The same entry again updates it in place.
    expect((await callRpc(s, "admin_upsert_hyper_lexicon", { ...entry, p_active: false }, ADMIN)).data).toBe(id);
    expect(s.rows("hyper_lexicon")).toHaveLength(1);
    expect((await callRpc(s, "admin_delete_hyper_lexicon", { p_id: id, p_reason: "gone" }, ADMIN)).error).toBeNull();
    expect((await callRpc(s, "admin_delete_hyper_lexicon", { p_id: id, p_reason: "again" }, ADMIN)).error?.message).toBe("NOT_FOUND");
    expect(s.rows("audit_log").map((a) => a.action)).toEqual(["hyper_lexicon.upserted", "hyper_lexicon.upserted", "hyper_lexicon.deleted"]);
  });
});
