import { beforeEach, describe, expect, it } from "vitest";
import { callRpc } from "./rpc";
import { MockStore, type Row } from "./store";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  WHO MAY REFUND, AND UNDER WHOSE TERMS (157)
 * ═══════════════════════════════════════════════════════════════════════
 *  A refund could be started only by the payer or by platform staff. A
 *  mentor who cancelled, or a college whose student was in hospital, had to
 *  ask us. 157 adds both — and the negatives are the point, because every
 *  one of these functions moves somebody else's money.
 *
 *  ⚠️  WHAT THESE CANNOT PROVE. Authority here is application logic
 *      restating a policy; RLS lives in Postgres, where no migration has
 *      run. These prove the app refuses the right people, not that a
 *      hand-crafted SQL statement would be refused too.
 */

const MENTOR = "00000000-0000-0000-0000-0000000000b1";
const OTHER_MENTOR = "00000000-0000-0000-0000-0000000000b2";
const LEARNER = "00000000-0000-0000-0000-0000000000c1";
const STRANGER = "00000000-0000-0000-0000-0000000000c3";
const OWNER = "00000000-0000-0000-0000-0000000000a1";
const COORD = "00000000-0000-0000-0000-0000000000a2";
const OUTSIDE_OWNER = "00000000-0000-0000-0000-0000000000a4";

const INSTITUTION = "aaaa0000-aaaa-4aaa-8aaa-000000000001";
const OTHER_INSTITUTION = "aaaa0000-aaaa-4aaa-8aaa-000000000002";
const COHORT = "bbbb0000-bbbb-4bbb-8bbb-00000000000a";
const SESSION = "11111111-1111-4111-8111-00000000000a";
const ORDER = "33333333-3333-4333-8333-00000000000a";

let store: MockStore;

beforeEach(() => {
  store = new MockStore();

  store.rows("profiles").push(
    { id: MENTOR, full_name: "Anita Qualifier" },
    { id: OTHER_MENTOR, full_name: "Somebody Else" },
    { id: LEARNER, full_name: "Arjun Das" },
    { id: STRANGER, full_name: "Passer By" },
    { id: OWNER, full_name: "Registrar" },
    { id: COORD, full_name: "Coordinator" },
    { id: OUTSIDE_OWNER, full_name: "Other Registrar" },
  );
  store.rows("verticals").push({ key: "fde", label: "FDE", category: "tech", enabled: true, sort_order: 1 });
  store.rows("refund_policy_settings").push({
    id: true, default_tier: "standard", allowed_tiers: ["flexible", "standard", "strict"],
  });
  store.rows("institutions").push(
    { id: INSTITUTION, name: "Durgapur Institute", kind: "college" },
    { id: OTHER_INSTITUTION, name: "Elsewhere", kind: "college" },
  );
  store.rows("institution_admins").push(
    { institution_id: INSTITUTION, user_id: OWNER, admin_role: "owner" },
    { institution_id: INSTITUTION, user_id: COORD, admin_role: "staff" },
    { institution_id: OTHER_INSTITUTION, user_id: OUTSIDE_OWNER, admin_role: "owner" },
  );
  store.rows("cohorts").push({
    id: COHORT, institution_id: INSTITUTION, name: "2026 placement batch",
    vertical_key: "fde", status: "active", created_by: OWNER,
  });
  store.rows("cohort_admins").push({
    cohort_id: COHORT, user_id: COORD, assigned_by: OWNER, created_at: "2026-08-01T00:00:00.000Z",
  });
  store.rows("cohort_members").push({
    cohort_id: COHORT, user_id: LEARNER, member_role: "learner", status: "active",
  });
  store.rows("sessions").push({
    id: SESSION, mentor_id: MENTOR, title: "Interview prep", vertical_key: "fde",
    price_paise: 50000, status: "scheduled", capacity: 10, floor_learners: 2,
    scheduled_at: new Date(Date.now() + 5 * 86400_000).toISOString(), timezone: "Asia/Kolkata",
  });
  store.rows("cohort_sessions").push({
    cohort_id: COHORT, session_id: SESSION, attached_by: OWNER, attached_at: "2026-08-01T00:00:00.000Z",
  });
  store.rows("payment_orders").push({
    id: ORDER, session_id: SESSION, campaign_id: null, learner_id: LEARNER,
    mentor_id: MENTOR, gateway_order_id: "mock_order_test_0001", gateway: "mock",
    amount_paise: 50000, refunded_paise: 0, status: "paid_held",
  });
});

const refundsFor = (orderId: string) =>
  store.rows("refunds").filter((r) => r.order_id === orderId);

const mentorRefund = (as: string, amount = 10000, reason = "I cancelled the class at short notice") =>
  callRpc(store, "mentor_request_refund",
    { p_order_id: ORDER, p_amount_paise: amount, p_reason: reason }, as);

const institutionRefund = (as: string, over: Record<string, unknown> = {}) =>
  callRpc(store, "institution_request_refund", {
    p_order_id: ORDER, p_cohort_id: COHORT, p_amount_paise: 10000,
    p_reason: "Student withdrew from the programme on medical advice", ...over,
  }, as);

describe("a mentor refunding their own learner", () => {
  it("is allowed on their own class", async () => {
    const r = await mentorRefund(MENTOR);
    expect(r.error).toBeNull();
    expect(refundsFor(ORDER)).toHaveLength(1);
  });

  it("records that a PARTNER initiated it, not merely who clicked", async () => {
    await mentorRefund(MENTOR);
    const entry = store.rows("audit_log").find((a) => a.action === "refund.requested_by_partner");
    expect(entry).toBeTruthy();
    expect(entry?.metadata).toMatchObject({ learnerId: LEARNER });
  });

  it("REFUSES another partner's class", async () => {
    const r = await mentorRefund(OTHER_MENTOR);
    expect(r.error?.message).toContain("FORBIDDEN");
    expect(refundsFor(ORDER)).toHaveLength(0);
  });

  it("REFUSES a stranger", async () => {
    const r = await mentorRefund(STRANGER);
    expect(r.error?.message).toContain("FORBIDDEN");
  });

  it("REFUSES anonymous", async () => {
    const r = await mentorRefund(null as unknown as string);
    expect(r.error?.message).toContain("UNAUTHENTICATED");
  });

  it("demands a real reason — ten characters, not three", async () => {
    // Higher than the payer's bar on purpose: the learner reads this one.
    const r = await mentorRefund(MENTOR, 10000, "cancelled");
    expect(r.error?.message).toContain("REASON_REQUIRED");
    expect(refundsFor(ORDER)).toHaveLength(0);
  });

  it("REFUSES an order whose funds are no longer held", async () => {
    store.rows("payment_orders")[0]!.status = "released";
    const r = await mentorRefund(MENTOR);
    expect(r.error?.message).toContain("CONFLICT");
  });

  it("allows a SMALL goodwill amount — no floor is imposed", async () => {
    /**
     * Deliberate. A partial refund from a mentor does not extinguish the
     * learner's policy claim, because the quote is computed against the
     * remaining balance. A floor would only stop a mentor being generous in
     * small amounts.
     */
    const r = await mentorRefund(MENTOR, 1);
    expect(r.error).toBeNull();
  });
});

describe("an institution refunding a learner on its cohort", () => {
  it("is allowed for the owner", async () => {
    const r = await institutionRefund(OWNER);
    expect(r.error).toBeNull();
    expect(refundsFor(ORDER)).toHaveLength(1);
  });

  it("is allowed for the coordinator assigned to that batch", async () => {
    const r = await institutionRefund(COORD);
    expect(r.error).toBeNull();
  });

  it("REFUSES an owner of a DIFFERENT institution", async () => {
    const r = await institutionRefund(OUTSIDE_OWNER);
    expect(r.error?.message).toContain("FORBIDDEN");
    expect(refundsFor(ORDER)).toHaveLength(0);
  });

  it("REFUSES when the class is not attached to that cohort", async () => {
    // All three conditions, not any of them — otherwise a college could
    // refund an order that merely involves one of its students.
    store.rows("cohort_sessions").length = 0;
    const r = await institutionRefund(OWNER);
    expect(r.error?.message).toContain("not attached");
  });

  it("REFUSES when the learner is not on the roster", async () => {
    store.rows("cohort_members").length = 0;
    const r = await institutionRefund(OWNER);
    expect(r.error?.message).toContain("not on your roster");
  });

  it("REFUSES an invited-but-not-joined learner", async () => {
    // An invitation is not membership — the same rule the roster uses
    // everywhere else.
    store.rows("cohort_members")[0]!.status = "invited";
    const r = await institutionRefund(OWNER);
    expect(r.error?.message).toContain("not on your roster");
  });

  it("records the cohort it was done under", async () => {
    await institutionRefund(OWNER);
    const entry = store.rows("audit_log").find((a) => a.action === "refund.requested_by_institution");
    expect(entry?.metadata).toMatchObject({ cohortId: COHORT, learnerId: LEARNER });
  });
});

describe("an institution's own refund terms", () => {
  const setPolicy = (as: string, over: Record<string, unknown> = {}) =>
    callRpc(store, "set_institution_refund_policy", {
      p_institution_id: INSTITUTION,
      p_allowed_tiers: ["flexible"],
      p_required_tier: null,
      p_reason: "Our published fee rules promise a full refund up to 48 hours",
      ...over,
    }, as);

  it("an owner can set it", async () => {
    const r = await setPolicy(OWNER);
    expect(r.error).toBeNull();
    expect(store.rows("institution_refund_policy")).toHaveLength(1);
  });

  it("REFUSES a coordinator — this is an institution-wide setting", async () => {
    const r = await setPolicy(COORD);
    expect(r.error?.message).toContain("FORBIDDEN");
  });

  it("REFUSES a tier the platform does not offer", async () => {
    // An institution narrows the platform's list and never widens it.
    const r = await setPolicy(OWNER, { p_allowed_tiers: ["flexible", "made_up"] });
    expect(r.error?.message).toContain("VALIDATION_FAILED");
  });

  it("REFUSES a required tier that is not among the allowed ones", async () => {
    const r = await setPolicy(OWNER, { p_allowed_tiers: ["flexible"], p_required_tier: "strict" });
    expect(r.error?.message).toContain("VALIDATION_FAILED");
  });

  it("demands a reason", async () => {
    const r = await setPolicy(OWNER, { p_reason: "because" });
    expect(r.error?.message).toContain("REASON_REQUIRED");
  });
});

describe("does a class meet the institution's terms", () => {
  const meets = async () => {
    const r = await callRpc(store, "session_meets_institution_policy",
      { p_session_id: SESSION, p_institution_id: INSTITUTION }, OWNER);
    return r.data as boolean;
  };

  it("says yes when the institution has set no policy", async () => {
    // Silence is not a refusal: a college that never opened the setting
    // should not find its cohorts unable to accept anything.
    expect(await meets()).toBe(true);
  });

  it("falls back to the platform default when the class has no explicit tier", async () => {
    store.rows("institution_refund_policy").push({
      institution_id: INSTITUTION, allowed_tiers: ["standard"], required_tier: null,
      set_by: OWNER, reason: "matches our published terms", created_at: "", updated_at: "",
    });
    // No session_refund_policy row → platform default `standard` → allowed.
    expect(await meets()).toBe(true);
  });

  it("says no when the class is sold under a tier the institution refuses", async () => {
    store.rows("institution_refund_policy").push({
      institution_id: INSTITUTION, allowed_tiers: ["flexible"], required_tier: null,
      set_by: OWNER, reason: "we promise a full refund up to 48 hours", created_at: "", updated_at: "",
    });
    store.rows("session_refund_policy").push({
      session_id: SESSION, tier: "strict", policy_id: "p1", set_by: MENTOR,
    });
    expect(await meets()).toBe(false);
  });

  it("honours a REQUIRED tier, not merely the allowed list", async () => {
    store.rows("institution_refund_policy").push({
      institution_id: INSTITUTION, allowed_tiers: ["flexible", "standard"],
      required_tier: "flexible", set_by: OWNER,
      reason: "our fee rules require the most generous tier", created_at: "", updated_at: "",
    });
    store.rows("session_refund_policy").push({
      session_id: SESSION, tier: "standard", policy_id: "p1", set_by: MENTOR,
    });
    // Allowed, but not the required one.
    expect(await meets()).toBe(false);
  });
});
