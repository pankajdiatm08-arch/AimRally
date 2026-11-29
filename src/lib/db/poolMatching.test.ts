/**
 * 110 — standing search-to-pool requests. Pins the properties that matter
 * most: matching requires MUTUAL consent (both sides must separately hold
 * a request, not just the anchor), a request only matches a genuinely
 * different searcher, matching is idempotent, a cancelled or disabled
 * request stops matching, and the match window is admin-configurable
 * rather than a code constant.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { callRpc } from "./mock/rpc";
import { MockStore, type Row } from "./mock/store";

const ADMIN = "10000000-0000-4000-8000-000000000000";
const ANCHOR = "10000000-0000-4000-8000-000000000001";
const PARTICIPANT = "10000000-0000-4000-8000-000000000002";
const OUTSIDER = "10000000-0000-4000-8000-000000000003";
const THIRD = "10000000-0000-4000-8000-000000000004";

let store: MockStore;

function push(table: string, rows: Row[]): void {
  store.rows(table).push(...rows);
}

function rpc(name: string, params: Record<string, unknown>, uid: string | null) {
  return callRpc(store, name, params, uid);
}

async function search(uid: string, query: string): Promise<string> {
  const result = await rpc("record_learning_search_signal", { p_query: query, p_vertical: "bpsc", p_share_with_circles: false }, uid);
  expect(result.error).toBeNull();
  return String(result.data);
}

/** Search AND hold in one step — the mutual-consent action both sides must separately take. */
async function searchAndHold(uid: string, query: string, expiryDays: number | null = null): Promise<string> {
  const signalId = await search(uid, query);
  const held = await rpc("hold_pool_request", { p_signal_id: signalId, p_expiry_days: expiryDays }, uid);
  expect(held.error).toBeNull();
  return signalId;
}

beforeEach(() => {
  store = new MockStore();
  push("profiles", [
    { id: ADMIN, full_name: "Platform Admin", is_internal: true },
    { id: ANCHOR, full_name: "Anchor Learner" },
    { id: PARTICIPANT, full_name: "Participant Learner" },
    { id: OUTSIDER, full_name: "Outsider Learner" },
    { id: THIRD, full_name: "Third Learner" },
  ]);
  push("role_memberships", [
    { user_id: ADMIN, role: "admin", status: "active" },
    { user_id: ANCHOR, role: "learner", status: "active" },
    { user_id: PARTICIPANT, role: "learner", status: "active" },
    { user_id: OUTSIDER, role: "learner", status: "active" },
    { user_id: THIRD, role: "learner", status: "active" },
  ]);
  push("admin_profiles", [{ user_id: ADMIN, scopes: ["platform"] }]);
  push("verticals", [{ key: "bpsc", label: "BPSC", category: "exam", enabled: true }]);
  push("feature_flags", [
    { key: "enableSmartRecommendations", enabled: true, learner_enabled: null, mentor_enabled: null, anonymous_enabled: false },
    { key: "enableStandingPoolRequests", enabled: true, learner_enabled: null, mentor_enabled: false, anonymous_enabled: false },
  ]);
});

describe("standing search-to-pool requests", () => {
  it("refuses to hold a request while the feature is disabled", async () => {
    store.rows("feature_flags").find((f) => f.key === "enableStandingPoolRequests")!.enabled = false;
    const signalId = await search(ANCHOR, "GATE CSE mock interview");
    const held = await rpc("hold_pool_request", { p_signal_id: signalId }, ANCHOR);
    expect(held.error?.message).toContain("FEATURE_DISABLED");
  });

  it("refuses to check for matches on a plain search that was never held — mutual consent, not a one-sided sweep-in", async () => {
    await searchAndHold(ANCHOR, "GATE CSE mock interview");
    const participantSignal = await search(PARTICIPANT, "GATE CSE mock interview");
    const matched = await rpc("check_pool_matches", { p_signal_id: participantSignal }, PARTICIPANT);
    expect(matched.error?.message).toContain("hold this search first");
  });

  it("matches only once BOTH sides have separately held their own request", async () => {
    const anchorSignal = await searchAndHold(ANCHOR, "GATE CSE mock interview");
    const participantSignal = await searchAndHold(PARTICIPANT, "GATE CSE mock interview");

    const matched = await rpc("check_pool_matches", { p_signal_id: participantSignal }, PARTICIPANT);
    expect(matched.error).toBeNull();
    expect(matched.data).toEqual([{ anchor_signal_id: anchorSignal, anchor_user_id: ANCHOR }]);

    const status = await rpc("pool_request_status", { p_signal_id: anchorSignal }, ANCHOR);
    const row = (Array.isArray(status.data) ? status.data[0] : status.data) as { match_count: number };
    expect(row.match_count).toBe(1);
  });

  it("matches three or more people, and every one of them sees the SAME group size regardless of who held first", async () => {
    const first = await searchAndHold(ANCHOR, "GATE CSE mock interview");
    const second = await searchAndHold(PARTICIPANT, "GATE CSE mock interview");
    const third = await searchAndHold(THIRD, "GATE CSE mock interview");

    // Each hold triggers a check from that person's own perspective — the
    // real app calls this right after hold_pool_request succeeds.
    await rpc("check_pool_matches", { p_signal_id: second }, PARTICIPANT);
    await rpc("check_pool_matches", { p_signal_id: third }, THIRD);

    const firstStatus = await rpc("pool_request_status", { p_signal_id: first }, ANCHOR);
    const secondStatus = await rpc("pool_request_status", { p_signal_id: second }, PARTICIPANT);
    const thirdStatus = await rpc("pool_request_status", { p_signal_id: third }, THIRD);
    const count = (r: typeof firstStatus) => ((Array.isArray(r.data) ? r.data[0] : r.data) as { match_count: number }).match_count;

    // The person who held FIRST is not privileged with a bigger count, and
    // the person who held LAST is not penalised with a smaller one — the
    // match predicate is symmetric, so the group size is the same for all.
    expect(count(firstStatus)).toBe(2);
    expect(count(secondStatus)).toBe(2);
    expect(count(thirdStatus)).toBe(2);
  });

  it("never matches the anchor's own repeat search", async () => {
    await searchAndHold(ANCHOR, "GATE CSE mock interview");
    // The anchor holds the identical query again from a fresh signal context.
    const secondSignal = await searchAndHold(ANCHOR, "GATE CSE mock interview");
    const matched = await rpc("check_pool_matches", { p_signal_id: secondSignal }, ANCHOR);
    expect(matched.error).toBeNull();
    expect(matched.data).toEqual([]);
  });

  it("is idempotent — re-checking the same signal never double-matches", async () => {
    await searchAndHold(ANCHOR, "GATE CSE mock interview");
    const participantSignal = await searchAndHold(PARTICIPANT, "GATE CSE mock interview");

    const first = await rpc("check_pool_matches", { p_signal_id: participantSignal }, PARTICIPANT);
    expect(first.data).toHaveLength(1);
    const second = await rpc("check_pool_matches", { p_signal_id: participantSignal }, PARTICIPANT);
    expect(second.data).toEqual([]);
    expect(store.rows("pool_match_participants")).toHaveLength(1);
  });

  it("stops matching once the anchor cancels", async () => {
    const anchorSignal = await searchAndHold(ANCHOR, "GATE CSE mock interview");
    const cancelled = await rpc("cancel_pool_request", { p_signal_id: anchorSignal }, ANCHOR);
    expect(cancelled.error).toBeNull();

    const participantSignal = await searchAndHold(PARTICIPANT, "GATE CSE mock interview");
    const matched = await rpc("check_pool_matches", { p_signal_id: participantSignal }, PARTICIPANT);
    expect(matched.data).toEqual([]);
  });

  it("does not match across unrelated searches", async () => {
    await searchAndHold(ANCHOR, "GATE CSE mock interview");
    const outsiderSignal = await searchAndHold(OUTSIDER, "spoken English fluency practice");
    const matched = await rpc("check_pool_matches", { p_signal_id: outsiderSignal }, OUTSIDER);
    expect(matched.data).toEqual([]);
  });

  it("marks a request converted once linked to a real campaign the caller owns", async () => {
    const anchorSignal = await searchAndHold(ANCHOR, "GATE CSE mock interview");
    store.rows("campaigns").push({
      id: "40000000-0000-4000-8000-000000000001", originator_id: ANCHOR, title: "GATE CSE mock interview",
      vertical_key: "bpsc", per_learner_paise: 10000, viability_paise: 30000, floor_learners: 3,
      status: "gathering_learners", expires_at: new Date(Date.now() + 7 * 86_400_000).toISOString(),
    });
    const linked = await rpc("link_pool_request_campaign", { p_signal_id: anchorSignal, p_campaign_id: "40000000-0000-4000-8000-000000000001" }, ANCHOR);
    expect(linked.error).toBeNull();
    const status = await rpc("pool_request_status", { p_signal_id: anchorSignal }, ANCHOR);
    const row = (Array.isArray(status.data) ? status.data[0] : status.data) as { pool_status: string; converted_campaign_id: string };
    expect(row.pool_status).toBe("converted");
    expect(row.converted_campaign_id).toBe("40000000-0000-4000-8000-000000000001");
  });

  it("refuses to link a campaign the caller does not own", async () => {
    const anchorSignal = await searchAndHold(ANCHOR, "GATE CSE mock interview");
    store.rows("campaigns").push({
      id: "40000000-0000-4000-8000-000000000002", originator_id: OUTSIDER, title: "Somebody else's pool",
      vertical_key: "bpsc", per_learner_paise: 10000, viability_paise: 30000, floor_learners: 3,
      status: "gathering_learners", expires_at: new Date(Date.now() + 7 * 86_400_000).toISOString(),
    });
    const linked = await rpc("link_pool_request_campaign", { p_signal_id: anchorSignal, p_campaign_id: "40000000-0000-4000-8000-000000000002" }, ANCHOR);
    expect(linked.error?.message).toContain("FORBIDDEN");
  });
});

describe("configurable match window", () => {
  it("defaults to 30 days and lets a learner override it within 1-90", async () => {
    const signalId = await search(ANCHOR, "GATE CSE mock interview");
    await rpc("hold_pool_request", { p_signal_id: signalId, p_expiry_days: 5 }, ANCHOR);
    const status = await rpc("pool_request_status", { p_signal_id: signalId }, ANCHOR);
    const row = (Array.isArray(status.data) ? status.data[0] : status.data) as { pool_expires_at: string };
    const daysAhead = (Date.parse(row.pool_expires_at) - Date.now()) / 86_400_000;
    expect(daysAhead).toBeGreaterThan(4.9);
    expect(daysAhead).toBeLessThan(5.1);
  });

  it("rejects an out-of-range learner override", async () => {
    const signalId = await search(ANCHOR, "GATE CSE mock interview");
    const held = await rpc("hold_pool_request", { p_signal_id: signalId, p_expiry_days: 500 }, ANCHOR);
    expect(held.error?.message).toContain("VALIDATION_FAILED");
  });

  it("an admin can lock the window so a learner's requested override is silently ignored", async () => {
    const locked = await rpc("admin_set_pool_request_settings", { p_default_expiry_days: 10, p_allow_learner_override: false, p_reason: "Pilot: keep windows short" }, ADMIN);
    expect(locked.error).toBeNull();

    const signalId = await search(ANCHOR, "GATE CSE mock interview");
    const held = await rpc("hold_pool_request", { p_signal_id: signalId, p_expiry_days: 60 }, ANCHOR);
    expect(held.error).toBeNull();
    const status = await rpc("pool_request_status", { p_signal_id: signalId }, ANCHOR);
    const row = (Array.isArray(status.data) ? status.data[0] : status.data) as { pool_expires_at: string };
    const daysAhead = (Date.parse(row.pool_expires_at) - Date.now()) / 86_400_000;
    expect(daysAhead).toBeGreaterThan(9.9);
    expect(daysAhead).toBeLessThan(10.1);
  });

  it("refuses to change the settings without platform scope", async () => {
    const denied = await rpc("admin_set_pool_request_settings", { p_default_expiry_days: 10, p_allow_learner_override: false, p_reason: "Not an admin" }, ANCHOR);
    expect(denied.error?.message).toMatch(/FORBIDDEN|SCOPE_REQUIRED/);
  });

  it("requires a reason to change the settings", async () => {
    const noReason = await rpc("admin_set_pool_request_settings", { p_default_expiry_days: 10, p_allow_learner_override: true, p_reason: "" }, ADMIN);
    expect(noReason.error?.message).toContain("REASON_REQUIRED");
  });
});

describe("domain synonym thesaurus (111)", () => {
  it("canonicalises a synonym before tokenising, so a CV search matches a resume search", async () => {
    push("search_synonyms", [{ id: "20000000-0000-4000-8000-000000000001", term: "cv", canonical: "resume" }]);
    const anchorSignal = await searchAndHold(ANCHOR, "CV review");
    const participantSignal = await searchAndHold(PARTICIPANT, "resume feedback");
    const matched = await rpc("check_pool_matches", { p_signal_id: participantSignal }, PARTICIPANT);
    expect(matched.error).toBeNull();
    expect(matched.data).toEqual([{ anchor_signal_id: anchorSignal, anchor_user_id: ANCHOR }]);
  });

  it("applies a multi-word phrase synonym, longest match first", async () => {
    push("search_synonyms", [
      { id: "20000000-0000-4000-8000-000000000002", term: "interview prep", canonical: "mock interview" },
    ]);
    const anchorSignal = await searchAndHold(ANCHOR, "GATE mock interview");
    const participantSignal = await searchAndHold(PARTICIPANT, "GATE interview prep");
    const matched = await rpc("check_pool_matches", { p_signal_id: participantSignal }, PARTICIPANT);
    expect(matched.data).toEqual([{ anchor_signal_id: anchorSignal, anchor_user_id: ANCHOR }]);
  });

  it("tolerates a typo via trigram similarity even with no shared whole word", async () => {
    const anchorSignal = await searchAndHold(ANCHOR, "interview");
    const participantSignal = await searchAndHold(PARTICIPANT, "intervew");
    const matched = await rpc("check_pool_matches", { p_signal_id: participantSignal }, PARTICIPANT);
    expect(matched.data).toEqual([{ anchor_signal_id: anchorSignal, anchor_user_id: ANCHOR }]);
  });

  it("does not match two genuinely unrelated single-word searches", async () => {
    await searchAndHold(ANCHOR, "interview");
    const participantSignal = await searchAndHold(PARTICIPANT, "cooking");
    const matched = await rpc("check_pool_matches", { p_signal_id: participantSignal }, PARTICIPANT);
    expect(matched.data).toEqual([]);
  });

  it("lets a platform admin add a synonym", async () => {
    const added = await rpc("admin_upsert_search_synonym", { p_term: "gs", p_canonical: "general studies", p_reason: "Learners abbreviate general studies as GS" }, ADMIN);
    expect(added.error).toBeNull();
    expect(store.rows("search_synonyms").find((r) => r.term === "gs")?.canonical).toBe("general studies");
  });

  it("refuses to add a synonym without platform scope", async () => {
    const denied = await rpc("admin_upsert_search_synonym", { p_term: "gs", p_canonical: "general studies", p_reason: "Not an admin" }, ANCHOR);
    expect(denied.error?.message).toMatch(/FORBIDDEN|SCOPE_REQUIRED/);
  });

  it("requires a reason to add a synonym", async () => {
    const noReason = await rpc("admin_upsert_search_synonym", { p_term: "gs", p_canonical: "general studies", p_reason: "" }, ADMIN);
    expect(noReason.error?.message).toContain("REASON_REQUIRED");
  });

  it("rejects a term containing characters outside lower-case words and spaces", async () => {
    const invalid = await rpc("admin_upsert_search_synonym", { p_term: "c.v", p_canonical: "resume", p_reason: "Testing validation" }, ADMIN);
    expect(invalid.error?.message).toContain("VALIDATION_FAILED");
  });

  it("rejects a synonym that maps a term to itself", async () => {
    const selfMap = await rpc("admin_upsert_search_synonym", { p_term: "resume", p_canonical: "resume", p_reason: "Testing validation" }, ADMIN);
    expect(selfMap.error?.message).toContain("VALIDATION_FAILED");
  });

  it("lets a platform admin delete a synonym", async () => {
    push("search_synonyms", [{ id: "20000000-0000-4000-8000-000000000003", term: "sop", canonical: "statement of purpose" }]);
    const removed = await rpc("admin_delete_search_synonym", { p_term: "sop", p_reason: "No longer needed" }, ADMIN);
    expect(removed.error).toBeNull();
    expect(store.rows("search_synonyms").some((r) => r.term === "sop")).toBe(false);
  });

  it("fails to delete a synonym that does not exist", async () => {
    const removed = await rpc("admin_delete_search_synonym", { p_term: "does-not-exist", p_reason: "Testing" }, ADMIN);
    expect(removed.error?.message).toContain("NOT_FOUND");
  });
});
