import { beforeEach, describe, expect, it } from "vitest";
import { callRpc } from "./rpc";
import { MockStore, type Row } from "./store";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE SPRINT 5 MONEY RULES, EXERCISED
 * ═══════════════════════════════════════════════════════════════════════
 *  These run against the MOCK, on a store built fresh per test, so they
 *  never touch mock-data/ and never depend on the demo dataset.
 *
 *  What they can prove: state machines, arithmetic, idempotency, ordering
 *  of checks. That is most of the Part 7 regression register.
 *
 *  What they CANNOT prove: RLS. Row Level Security lives in Postgres and
 *  the mock has none — the access-control half of every rule below still
 *  belongs in the cucumber suite against real Postgres, which is why those
 *  scenarios are tagged @pending rather than deleted.
 * ═══════════════════════════════════════════════════════════════════════
 */

const ADMIN = "00000000-0000-0000-0000-0000000000a1";
const OUTSIDE_ADMIN = "00000000-0000-0000-0000-0000000000a2";
/** An admin hired to clear the verification queue, and nothing else. */
const VERIFIER_ONLY = "00000000-0000-0000-0000-0000000000a3";
const MENTOR = "00000000-0000-0000-0000-0000000000b1";
/** A SECOND verified partner in the same track — the substitute (130). */
const MENTOR3 = "00000000-0000-0000-0000-0000000000b3";
const L1 = "00000000-0000-0000-0000-0000000000c1";
const L2 = "00000000-0000-0000-0000-0000000000c2";
/** Signed in, but party to nothing — the "stranger" case. */
const L3 = "00000000-0000-0000-0000-0000000000c3";
const SESSION = "00000000-0000-0000-0000-0000000000d1";
const DEL1 = "00000000-0000-0000-0000-0000000000e1";
const DEL2 = "00000000-0000-0000-0000-0000000000e2";

const HOUR = 3600_000;
const ago = (h: number) => new Date(Date.now() - h * HOUR).toISOString();

let store: MockStore;

/** A completed, fully paid, two-milestone session. The interesting shape. */
function seed(): void {
  store = new MockStore();

  const push = (table: string, rows: Row[]) => store.rows(table).push(...rows);

  push("dispute_settings", [
    { id: true, window_hours: 72, majority_bps: 5000, escalate_after_hours: 168 },
  ]);
  // Everyone who is looked up by id needs a profile row: several RPCs
  // resolve a display name or check existence before doing anything.
  push("profiles", [
    { id: ADMIN, full_name: "Staff Admin", email: "admin@staff.local", is_internal: true },
    { id: OUTSIDE_ADMIN, full_name: "Other Admin", email: "other@staff.local", is_internal: true },
    { id: VERIFIER_ONLY, full_name: "Queue Clearer", email: "vikas@staff.local", is_internal: true },
    { id: MENTOR, full_name: "Anita Qualifier", email: "anita@example.com" },
    { id: MENTOR3, full_name: "Sanjay Qualifier", email: "sanjay@example.com" },
    { id: L1, full_name: "Ravi Learner", email: "ravi@example.com" },
    { id: L2, full_name: "Priya Sharma", email: "priya@example.com" },
    { id: L3, full_name: "Unrelated Person", email: "nobody@example.com" },
  ]);
  push("role_memberships", [
    { user_id: ADMIN, role: "admin", status: "active" },
    { user_id: OUTSIDE_ADMIN, role: "admin", status: "active" },
    // A followable mentor needs BOTH an active role and a verified title.
    { user_id: MENTOR, role: "mentor", status: "active" },
    // The substitute needs an ACTIVE role and a verified title in the same
    // track, or `is_verified_in_domain` refuses him and 130's candidate
    // list is correctly empty.
    { user_id: MENTOR3, role: "mentor", status: "active" },
    { user_id: L1, role: "learner", status: "active" },
    { user_id: L2, role: "learner", status: "active" },
  ]);
  push("mentor_profiles", [
    { user_id: MENTOR, verified_title: "BPSC 2024 Mains Qualifier", domain: "bpsc" },
    { user_id: MENTOR3, verified_title: "BPSC 2023 Mains Qualifier", domain: "bpsc" },
  ]);
  push("sessions", [
    { id: SESSION, mentor_id: MENTOR, title: "BPSC intensive", status: "completed",
      vertical_key: "bpsc", price_paise: 60000,
      completed_at: ago(200), updated_at: ago(200),
      scheduled_at: ago(200), timezone: "Asia/Kolkata", capacity: 10 },
  ]);
  push("session_participants", [
    { session_id: SESSION, user_id: L1, seat_status: "confirmed", attended: true },
    { session_id: SESSION, user_id: L2, seat_status: "confirmed", attended: true },
    // The admin who IS a party to the session — the separation-of-duties case.
    { session_id: SESSION, user_id: ADMIN, seat_status: "confirmed", attended: true },
  ]);
  push("session_deliverables", [
    { id: DEL1, session_id: SESSION, label: "Plan", sort_order: 0, tranche: 1,
      completed_at: ago(200), completed_by: MENTOR },
    { id: DEL2, session_id: SESSION, label: "Feedback", sort_order: 1, tranche: 2,
      completed_at: ago(2), completed_by: MENTOR },
  ]);
  push("payment_orders", [
    { id: "o1", session_id: SESSION, learner_id: L1, mentor_id: MENTOR,
      gateway_order_id: "gw_1", gateway: "mock", amount_paise: 60000,
      platform_fee_paise: 0, mentor_amount_paise: 60000, status: "paid_held",
      refunded_paise: 0, created_at: ago(300) },
    { id: "o2", session_id: SESSION, learner_id: L2, mentor_id: MENTOR,
      gateway_order_id: "gw_2", gateway: "mock", amount_paise: 60000,
      platform_fee_paise: 0, mentor_amount_paise: 60000, status: "paid_held",
      refunded_paise: 0, created_at: ago(300) },
  ]);
  push("payout_accounts", [
    { user_id: MENTOR, gateway_account_ref: "acc_1", gateway: "mock",
      kyc_status: "verified", payouts_held: false },
  ]);
  push("learner_profiles", [
    { user_id: L1, upheld_chargebacks: 0, enrolment_requires_approval: false },
    { user_id: L2, upheld_chargebacks: 0, enrolment_requires_approval: false },
  ]);
  push("tax_rates", [
    { id: "r1", kind: "gst", code: "999293", label: "GST", rate_bps: 1800,
      threshold_paise: null, effective_from: "2020-04-01", effective_to: null },
    { id: "r2", kind: "tds", code: "194J", label: "TDS", rate_bps: 1000,
      threshold_paise: 3000000, effective_from: "2020-04-01", effective_to: null },
  ]);
  push("tax_identity", [{ id: true, gstin: null }]);

  // ── Sprint 6: refund tiers and admin scopes ───────────────────────
  push("admin_scopes", [
    { scope: "verification" }, { scope: "finance" },
    { scope: "safety" }, { scope: "platform" },
  ]);
  push("admin_profiles", [
    { user_id: ADMIN, granted_by: ADMIN, scopes: ["verification", "finance", "safety", "platform"] },
    { user_id: OUTSIDE_ADMIN, granted_by: ADMIN, scopes: ["verification", "finance", "safety", "platform"] },
    // Hired to clear the verification queue. Nothing else.
    { user_id: VERIFIER_ONLY, granted_by: ADMIN, scopes: ["verification"] },
  ]);
  push("role_memberships", [
    { user_id: VERIFIER_ONLY, role: "admin", status: "active" },
  ]);
  push("refund_policies", [
    { id: "pol-flex", tier: "flexible", label: "Flexible", description: "",
      far_hours: 168, near_hours: 48,
      refund_bps_far: 10000, refund_bps_mid: 10000, refund_bps_near: 5000,
      refund_bps_no_show: 0, non_delivery_bps: 10000, version: 1,
      effective_from: "2026-04-01", effective_to: null },
    { id: "pol-std", tier: "standard", label: "Standard", description: "",
      far_hours: 168, near_hours: 48,
      refund_bps_far: 10000, refund_bps_mid: 5000, refund_bps_near: 0,
      refund_bps_no_show: 0, non_delivery_bps: 10000, version: 1,
      effective_from: "2026-04-01", effective_to: null },
    { id: "pol-strict", tier: "strict", label: "Strict", description: "",
      far_hours: 168, near_hours: 48,
      refund_bps_far: 5000, refund_bps_mid: 0, refund_bps_near: 0,
      refund_bps_no_show: 0, non_delivery_bps: 10000, version: 1,
      effective_from: "2026-04-01", effective_to: null },
  ]);
  push("refund_policy_settings", [
    { id: true, default_tier: "standard", allowed_tiers: ["flexible", "standard", "strict"] },
  ]);
}

/** Moves the session's start so a refund band can be selected. */
function startsIn(hours: number): void {
  const s = store.rows("sessions").find((x) => x.id === SESSION)!;
  s.scheduled_at = new Date(Date.now() + hours * HOUR).toISOString();
  s.status = "confirmed";
}

/** Sells order o1 under a given tier. */
function soldUnder(tier: string): void {
  const policy = store.rows("refund_policies").find((p) => p.tier === tier)!;
  store.rows("order_refund_policy").push({
    order_id: "o1", tier, policy_id: policy.id,
    acknowledged_at: ago(300), created_at: ago(300),
  });
}

const rpc = (name: string, params: Record<string, unknown> = {}, uid: string | null = null) =>
  callRpc(store, name, params, uid);

/**
 * Switch a flag on for everybody, creating the row if the seed did not
 * include it.
 *
 * `rollout` matters as much as `enabled` since migration 125: a flag with
 * `enabled = true` and `rollout = 'none'` is OFF. Setting only `enabled`
 * in a test therefore proves nothing about the code path it is meant to
 * open.
 */
function turnFlagOn(key: string): void {
  const existing = store.rows("feature_flags").find((f) => f.key === key);
  if (existing) {
    existing.enabled = true;
    existing.rollout = "all";
    return;
  }
  store.rows("feature_flags").push({
    key, enabled: true, rollout: "all", description: `test: ${key}`,
    label: key, category: "trust", risk_level: "medium", lifecycle: "beta",
    is_guardrail: false, is_connected: true,
    learner_enabled: null, mentor_enabled: null, anonymous_enabled: null,
  } satisfies Row);
}

/** Followers who would actually be notified — blocks excluded. */
const followerCount = (mentorId: string) =>
  store.rows("mentor_follows").filter((f) => {
    if (f.mentor_id !== mentorId) return false;
    return !store.rows("user_blocks").some(
      (b) => (b.blocker_id === f.follower_id && b.blocked_id === mentorId)
          || (b.blocker_id === mentorId && b.blocked_id === f.follower_id));
  }).length;

beforeEach(seed);

describe("disputes", () => {
  it("one complaint out of two payers is NOT a majority... ", async () => {
    // ...but with two payers a simple majority is one, so this one DOES
    // open. Seed a third payer to get a genuine "gathering" state.
    store.rows("payment_orders").push({
      id: "o3", session_id: SESSION, learner_id: "someone-else", mentor_id: MENTOR,
      gateway_order_id: "gw_3", amount_paise: 60000, mentor_amount_paise: 60000,
      status: "paid_held", refunded_paise: 0,
    });

    const r = await rpc("raise_dispute",
      { p_session_id: SESSION, p_tranche: 2, p_reason: "The feedback was never sent." }, L1);

    expect(r.error).toBeNull();
    const d = r.data as { votes: number; needed: number; tranche_held: boolean; status: string };
    expect(d.votes).toBe(1);
    expect(d.needed).toBe(2);           // ceil(3 * 0.5)
    expect(d.tranche_held).toBe(false);
    expect(d.status).toBe("gathering");
  });

  it("a majority opens the dispute and holds the tranche", async () => {
    const r = await rpc("raise_dispute",
      { p_session_id: SESSION, p_tranche: 2, p_reason: "The feedback was never sent." }, L1);
    const d = r.data as { needed: number; tranche_held: boolean };
    expect(d.needed).toBe(1);           // ceil(2 * 0.5)
    expect(d.tranche_held).toBe(true);
  });

  it("HOLDS ONLY ITS OWN TRANCHE — tranche 1 still releases", async () => {
    await rpc("raise_dispute",
      { p_session_id: SESSION, p_tranche: 2, p_reason: "The feedback was never sent." }, L1);

    const held = await rpc("release_payout", { p_order_id: "o1", p_tranche: 2 }, ADMIN);
    expect(held.error?.message).toContain("DISPUTE_OPEN");

    const free = await rpc("release_payout", { p_order_id: "o1", p_tranche: 1 }, ADMIN);
    expect(free.error).toBeNull();
    // ⚠️  040. Half the order, not all of it — SESSION has two declared
    // tranches, tranche 2 is still disputed and unpaid, so releasing
    // tranche 1 alone is not the FINAL release and takes only its own share.
    expect((free.data as { amount_paise: number }).amount_paise).toBe(30000);
  });

  it("blocks a later milestone while an earlier one is disputed", async () => {
    // Tranche 1 must still be INSIDE its window for it to be disputable at
    // all; the seed puts it 200 hours back, past the 72-hour bound.
    const del1 = store.rows("session_deliverables").find((d) => d.id === DEL1)!;
    del1.completed_at = ago(2);
    const del2 = store.rows("session_deliverables").find((d) => d.id === DEL2)!;
    del2.completed_at = null;

    const raised = await rpc("raise_dispute",
      { p_session_id: SESSION, p_tranche: 1, p_reason: "The plan was never shared." }, L1);
    expect((raised.data as { tranche_held: boolean }).tranche_held).toBe(true);

    const r = await rpc("mark_milestone_complete", { p_deliverable_id: DEL2 }, MENTOR);
    expect(r.error?.message).toContain("DISPUTE_OPEN");
  });

  it("bounds the window — past it, disputing is refused", async () => {
    // Tranche 1 was delivered 200 hours ago; the window is 72.
    const r = await rpc("raise_dispute",
      { p_session_id: SESSION, p_tranche: 1, p_reason: "Far too late to say this." }, L1);
    expect(r.error?.message).toContain("WINDOW_CLOSED");
  });

  it("refuses a dispute from someone who never paid", async () => {
    const r = await rpc("raise_dispute",
      { p_session_id: SESSION, p_tranche: 2, p_reason: "I heard it was bad." }, "a-stranger");
    expect(r.error?.message).toContain("NOT_A_PAYER");
  });

  it("counts one vote per learner, however many times they press it", async () => {
    await rpc("raise_dispute", { p_session_id: SESSION, p_tranche: 2, p_reason: "Not delivered at all." }, L1);
    await rpc("raise_dispute", { p_session_id: SESSION, p_tranche: 2, p_reason: "Not delivered at all." }, L1);
    const r = await rpc("raise_dispute", { p_session_id: SESSION, p_tranche: 2, p_reason: "Not delivered at all." }, L1);
    expect((r.data as { votes: number }).votes).toBe(1);
  });

  describe("separation of duties", () => {
    it("REFUSES an admin who is a party to the session", async () => {
      const raised = await rpc("raise_dispute",
        { p_session_id: SESSION, p_tranche: 2, p_reason: "The feedback was never sent." }, L1);
      const id = (raised.data as { dispute_id: string }).dispute_id;

      const r = await rpc("resolve_dispute",
        { p_dispute_id: id, p_direction: "mentor", p_reason: "I was there, it was fine." }, ADMIN);
      expect(r.error?.message).toContain("SEPARATION_OF_DUTIES");
    });

    it("allows an admin who is not", async () => {
      const raised = await rpc("raise_dispute",
        { p_session_id: SESSION, p_tranche: 2, p_reason: "The feedback was never sent." }, L1);
      const id = (raised.data as { dispute_id: string }).dispute_id;

      const r = await rpc("resolve_dispute",
        { p_dispute_id: id, p_direction: "mentor", p_reason: "Attendance and materials both check out." },
        OUTSIDE_ADMIN);
      expect(r.error).toBeNull();
      expect((r.data as { status: string }).status).toBe("upheld_mentor");
    });
  });

  it("resolving for the learners refunds the balance and cancels", async () => {
    const raised = await rpc("raise_dispute",
      { p_session_id: SESSION, p_tranche: 2, p_reason: "Nothing at all was delivered." }, L1);
    const id = (raised.data as { dispute_id: string }).dispute_id;

    const r = await rpc("resolve_dispute",
      { p_dispute_id: id, p_direction: "learners", p_reason: "No materials exist for this session." },
      OUTSIDE_ADMIN);

    expect(r.error).toBeNull();
    // Both held orders, in full.
    expect((r.data as { refunded_paise: number }).refunded_paise).toBe(120000);
    expect(store.rows("refunds")).toHaveLength(2);
  });
});

describe("acceptance-gated campaign control handoff", () => {
  const campaignId = "00000000-0000-0000-0000-0000000007c1";
  beforeEach(() => {
    seed();
    turnFlagOn("enableCampaignOwnershipTransfer");
    store.rows("campaigns").push({ id: campaignId, originator_id: L1, campaign_owner_id: L1, teaching_lead_id: null, mentor_id: null, status: "gathering_learners", title: "Control handoff", updated_at: new Date().toISOString() });
    store.rows("campaign_members").push({ campaign_id: campaignId, user_id: L1 }, { campaign_id: campaignId, user_id: L2 });
    store.rows("payment_orders").push({ id: "00000000-0000-0000-0000-0000000007c2", campaign_id: campaignId, learner_id: L2, status: "paid_held", paid_at: ago(2), created_at: ago(2) });
  });

  it("does not transfer learner ownership until the paid learner accepts", async () => {
    const left = await rpc("opt_out_campaign_control", { p_campaign_id: campaignId, p_reason: "I can no longer coordinate this pool." }, L1);
    expect(left.error).toBeNull();
    expect(store.rows("campaigns").find((r) => r.id === campaignId)?.campaign_owner_id).toBeNull();
    const offer = store.rows("campaign_control_offers")[0]!;
    expect(offer.to_user_id).toBe(L2);
    const accepted = await rpc("respond_campaign_control_offer", { p_offer_id: offer.id, p_decision: "accept" }, L2);
    expect(accepted.error).toBeNull();
    expect(store.rows("campaigns").find((r) => r.id === campaignId)?.campaign_owner_id).toBe(L2);
  });

  it("removes a mentor lead immediately and offers accepted co-mentor control", async () => {
    turnFlagOn("enableCampaignMentorReplacement");
    store.rows("campaigns").find((r) => r.id === campaignId)!.teaching_lead_id = MENTOR;
    store.rows("campaigns").find((r) => r.id === campaignId)!.mentor_id = MENTOR;
    store.rows("campaign_partner_offers").push({ id: "offer", campaign_id: campaignId, partner_id: MENTOR3, status: "accepted", created_at: ago(1) });
    const left = await rpc("opt_out_campaign_control", { p_campaign_id: campaignId, p_reason: "I need to step away from teaching." }, MENTOR);
    expect(left.error).toBeNull();
    expect(store.rows("campaigns").find((r) => r.id === campaignId)?.teaching_lead_id).toBeNull();
    const offer = store.rows("campaign_control_offers")[0]!;
    const accepted = await rpc("respond_campaign_control_offer", { p_offer_id: offer.id, p_decision: "accept" }, MENTOR3);
    expect(accepted.error).toBeNull();
    expect(store.rows("campaigns").find((r) => r.id === campaignId)?.teaching_lead_id).toBe(MENTOR3);
  });
});

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  255 — A MILESTONE CANNOT BE DELIVERED BEFORE ITS CLASS RUNS
 * ═══════════════════════════════════════════════════════════════════════
 *  An outside reviewer found three parts "Marked delivered" on a class
 *  "not started yet". `mark_milestone_complete` checked only who was
 *  asking. An early mark starts the dispute clock early (020), shrinks a
 *  partial-delivery refund (213, 139), and — once the class is completed
 *  early — feeds a release.
 *
 *  These pin the MOCK. Postgres enforces the same rule twice more, in
 *  `mark_milestone_complete` and in a trigger on `session_deliverables`
 *  that REST cannot go around; the 255 proof block pins that copy.
 */
describe("255 — a milestone is delivered only after its class has run", () => {
  const sessionRow = () => store.rows("sessions").find((s) => s.id === SESSION)!;
  const del2 = () => store.rows("session_deliverables").find((d) => d.id === DEL2)!;
  const mark = () => rpc("mark_milestone_complete", { p_deliverable_id: DEL2 }, MENTOR);
  /** The partner's own presence record — written only by the live-room RPCs in Postgres. */
  const inTheRoom = (who: string, lastSeenHoursAgo: number) =>
    store.rows("live_attendance").push({
      session_id: SESSION, user_id: who,
      first_joined_at: ago(lastSeenHoursAgo + 1), last_seen_at: ago(lastSeenHoursAgo),
      seconds_present: 3600,
    } satisfies Row);
  const marked = () => store.rows("audit_log").filter(
    (a) => a.action === "milestone.completed" && a.entity_id === DEL2);

  beforeEach(() => {
    // DEL2 starts undelivered; the class (scheduled 200h ago) is completed.
    del2().completed_at = null;
    del2().completed_by = null;
  });

  it("refuses a class that has not started — the reviewer's exact case", async () => {
    const s = sessionRow();
    s.scheduled_at = new Date(Date.now() + 48 * HOUR).toISOString();
    s.status = "confirmed";
    inTheRoom(MENTOR, 72);   // presence days before the class proves nothing

    const r = await mark();
    expect(r.error?.message).toMatch(/^TOO_EARLY/);
    expect(del2().completed_at).toBeNull();
    expect(marked()).toHaveLength(0);
  });

  it("refuses a class that never ran: cancelled, a partner no-show, or not held", async () => {
    for (const status of ["cancelled", "mentor_no_show", "not_held"]) {
      sessionRow().status = status;
      inTheRoom(MENTOR, 199);
      const r = await mark();
      expect(r.error?.message, status).toMatch(/^CLASS_DID_NOT_RUN/);
    }
    expect(del2().completed_at).toBeNull();
  });

  it("refuses a class whose time came but whose room was never opened", async () => {
    sessionRow().status = "confirmed";   // start passed 200h ago, never went live
    const r = await mark();
    expect(r.error?.message).toMatch(/^NO_DELIVERY_EVIDENCE/);
  });

  it("refuses a completed class with no record of its partner in the room", async () => {
    // `completed` alone is not evidence: the partner can write `status`
    // through `sessions_owner_update`, and `complete_session` needs only
    // the START to have passed.
    const r = await mark();
    expect(r.error?.message).toMatch(/^NO_DELIVERY_EVIDENCE/);
    expect(marked()).toHaveLength(0);
  });

  it("does not count presence from BEFORE the start, or a learner's presence", async () => {
    inTheRoom(MENTOR, 201);   // the class began 200h ago
    inTheRoom(L1, 199);
    const r = await mark();
    expect(r.error?.message).toMatch(/^NO_DELIVERY_EVIDENCE/);
  });

  it("allows it once the partner was in the room after the start — audited, and idempotent", async () => {
    inTheRoom(MENTOR, 199);
    const r = await mark();
    expect(r.error).toBeNull();
    expect((r.data as { changed: boolean }).changed).toBe(true);
    expect(del2().completed_at).not.toBeNull();
    expect(marked()).toHaveLength(1);

    const again = await mark();
    expect((again.data as { changed: boolean }).changed).toBe(false);
    expect(marked()).toHaveLength(1);
  });

  it("counts an ACCEPTED co-mentor's presence, not a pending one's", async () => {
    store.rows("session_co_mentors").push({
      session_id: SESSION, mentor_id: MENTOR3, share_bps: 3000,
      accepted_at: null, declined_at: null, created_at: ago(300),
    } satisfies Row);
    inTheRoom(MENTOR3, 199);
    expect((await mark()).error?.message).toMatch(/^NO_DELIVERY_EVIDENCE/);

    store.rows("session_co_mentors")[0]!.accepted_at = ago(250);
    expect((await mark()).error).toBeNull();
  });

  it("keeps DISPUTE_OPEN ahead of the new refusal — existing order unchanged", async () => {
    const del1 = store.rows("session_deliverables").find((d) => d.id === DEL1)!;
    del1.completed_at = ago(2);
    await rpc("raise_dispute",
      { p_session_id: SESSION, p_tranche: 1, p_reason: "The plan was never shared." }, L1);
    // No presence at all, so both rules refuse; the dispute is named first.
    expect((await mark()).error?.message).toContain("DISPUTE_OPEN");
  });
});

describe("255 — nothing is released before the class is over", () => {
  const sessionRow = () => store.rows("sessions").find((s) => s.id === SESSION)!;

  it("refuses a completed class whose scheduled end is still ahead", async () => {
    // `complete_session` needs only the start to have passed, so a five-hour
    // class can be 'completed' one minute in. Release waits for its end.
    const s = sessionRow();
    s.scheduled_at = ago(1);
    s.duration_minutes = 300;

    const r = await rpc("release_payout", { p_order_id: "o1", p_tranche: 1 }, ADMIN);
    expect(r.error?.message).toMatch(/^CLASS_NOT_OVER/);
    expect(store.rows("payouts")).toHaveLength(0);
    expect(store.rows("payment_orders").find((o) => o.id === "o1")!.status).toBe("paid_held");
  });

  it("counts the parts: a class outlasts its own duration when its parts add up to more", async () => {
    const s = sessionRow();
    s.scheduled_at = ago(2);
    s.duration_minutes = 60;   // the class row says one hour...
    store.rows("session_chapters").push(
      { id: "ch1", session_id: SESSION, title: "Part 1", sort_order: 1, price_paise: 30000, duration_minutes: 120 },
      { id: "ch2", session_id: SESSION, title: "Part 2", sort_order: 2, price_paise: 30000, duration_minutes: 120 },
    );                          // ...its parts run four
    const r = await rpc("release_payout", { p_order_id: "o1", p_tranche: 1 }, ADMIN);
    expect(r.error?.message).toMatch(/^CLASS_NOT_OVER/);
  });

  it("holds a tranche whose milestone was marked before its class began, and only that tranche", async () => {
    const del1 = store.rows("session_deliverables").find((d) => d.id === DEL1)!;
    del1.completed_at = ago(201);   // the class began 200h ago

    const held = await rpc("release_payout", { p_order_id: "o1", p_tranche: 1 }, ADMIN);
    expect(held.error?.message).toMatch(/^DELIVERY_UNPROVEN/);

    const other = await rpc("release_payout", { p_order_id: "o1", p_tranche: 2 }, ADMIN);
    expect(other.error).toBeNull();
    expect((other.data as { amount_paise: number }).amount_paise).toBe(30000);
  });

  it("a no-show finding blocks release of a tranche already marked", async () => {
    sessionRow().status = "mentor_no_show";
    const r = await rpc("release_payout", { p_order_id: "o1", p_tranche: 1 }, ADMIN);
    expect(r.error?.message).toContain("SESSION_NOT_COMPLETED");
    expect(store.rows("payouts")).toHaveLength(0);
  });

  it("the auto-release sweep is held to the same rule", async () => {
    const s = sessionRow();
    s.scheduled_at = ago(1);
    s.duration_minutes = 300;
    const r = await rpc("auto_release_undisputed_tranches", {}, null);
    expect((r.data as { released: number }).released).toBe(0);
    expect(store.rows("payouts")).toHaveLength(0);
  });
});

/**
 * 257. The mock used to release here as the first active admin while
 * Postgres released nothing. Both now do the one thing 127 decided: no
 * automatic release outside `sweep_due_payouts`.
 */
describe("257 — the old auto-release sweep moves no money, on either driver", () => {
  it("releases nothing even with every flag on and a tranche long past its window", async () => {
    turnFlagOn("enableAutomaticPayoutRelease");
    turnFlagOn("enableDisputes");
    // DEL1 was delivered 200h ago on a completed, undisputed class with two
    // held orders — exactly what the old sweep released.
    const r = await rpc("auto_release_undisputed_tranches", {}, null);
    expect(r.error).toBeNull();
    expect(r.data).toMatchObject({ released: 0, skipped: 0, superseded: true });
    expect(store.rows("payouts")).toHaveLength(0);
    expect(store.rows("payment_orders").every((o) => o.status === "paid_held")).toBe(true);
  });
});

/**
 * 258. A milestone may name the part it covers; then it is delivered only
 * after THAT part began, with the partner in the room since.
 */
describe("258 — a milestone that names its part is delivered only after that part began", () => {
  const CH1 = "00000000-0000-0000-0000-0000000000f1";
  const CH2 = "00000000-0000-0000-0000-0000000000f2";
  const sessionRow = () => store.rows("sessions").find((s) => s.id === SESSION)!;
  const del = (id: string) => store.rows("session_deliverables").find((d) => d.id === id)!;
  const mark = (id: string) => rpc("mark_milestone_complete", { p_deliverable_id: id }, MENTOR);
  const seenAt = (hoursAgo: number) => {
    store.rows("live_attendance").splice(0);
    store.rows("live_attendance").push({
      session_id: SESSION, user_id: MENTOR, first_joined_at: ago(hoursAgo + 1),
      last_seen_at: ago(hoursAgo), seconds_present: 3600,
    } satisfies Row);
  };

  beforeEach(() => {
    // Two one-hour parts; the class began 30 minutes ago, so Part 1 is
    // running and Part 2 begins in 30 minutes.
    const s = sessionRow();
    s.scheduled_at = ago(0.5);
    s.status = "live";
    store.rows("session_chapters").push(
      { id: CH1, session_id: SESSION, title: "Part 1", sort_order: 1, price_paise: 30000, duration_minutes: 60 },
      { id: CH2, session_id: SESSION, title: "Part 2", sort_order: 2, price_paise: 30000, duration_minutes: 60 },
    );
    Object.assign(del(DEL1), { completed_at: null, completed_by: null, chapter_id: CH1 });
    Object.assign(del(DEL2), { completed_at: null, completed_by: null, chapter_id: CH2 });
    seenAt(0);
  });

  it("Part 1's milestone can be marked once Part 1 has begun", async () => {
    const r = await mark(DEL1);
    expect(r.error).toBeNull();
    expect(del(DEL1).completed_at).not.toBeNull();
  });

  it("Part 2's milestone cannot be marked while Part 1 runs — 255 alone would have allowed it", async () => {
    const r = await mark(DEL2);
    expect(r.error?.message).toMatch(/^TOO_EARLY: this part starts at /);
    expect(del(DEL2).completed_at).toBeNull();
  });

  it("a milestone that names no part keeps 255's per-class rule", async () => {
    del(DEL2).chapter_id = null;
    expect((await mark(DEL2)).error).toBeNull();
  });

  it("presence that ended before a part began does not count for that part", async () => {
    // Part 1: -2h to -1h. Part 2: -1h to now. The partner left at -1.5h.
    sessionRow().scheduled_at = ago(2);
    seenAt(1.5);
    expect((await mark(DEL1)).error).toBeNull();
    expect((await mark(DEL2)).error?.message)
      .toBe("NO_DELIVERY_EVIDENCE: no partner of this class was in its live room after this part began");
  });

  it("a part from another class is refused", async () => {
    store.rows("session_chapters").find((c) => c.id === CH2)!.session_id = "some-other-class";
    expect((await mark(DEL2)).error?.message).toMatch(/^PART_NOT_IN_CLASS/);
  });

  it("release holds a tranche whose part was marked before THAT part began, and only that one", async () => {
    // Part 1: -10h to -9h. Part 2: -9h to -8h. The class is over.
    const s = sessionRow();
    s.scheduled_at = ago(10);
    s.status = "completed";
    del(DEL1).completed_at = ago(9.5);   // during Part 1 — honest
    del(DEL2).completed_at = ago(9.5);   // also during Part 1 — before Part 2 began

    const held = await rpc("release_payout", { p_order_id: "o1", p_tranche: 2 }, ADMIN);
    expect(held.error?.message).toMatch(/^DELIVERY_UNPROVEN: this milestone was marked delivered before the teaching it covers began/);

    const fine = await rpc("release_payout", { p_order_id: "o1", p_tranche: 1 }, ADMIN);
    expect(fine.error).toBeNull();
    expect((fine.data as { amount_paise: number }).amount_paise).toBe(30000);
  });
});

describe("releasing a pooled session", () => {
  /**
   * REGRESSION. `release_payout` in 019 counted prior payouts per SESSION,
   * so in a pooled group — the entire product — the first learner's
   * release consumed the whole allowance and every other order raised
   * "nothing left to release on this order". The mentor got paid for one
   * learner out of five, and it looked like a conflict rather than a bug.
   *
   * SESSION has two declared tranches (DEL1, DEL2), so each order's
   * mentor_amount_paise (60000) now releases as two 30000 shares — proving
   * per-order accounting AND per-milestone gating (040) at once.
   */
  it("pays the mentor for EVERY learner, not just the first — and per milestone", async () => {
    const a1 = await rpc("release_payout", { p_order_id: "o1", p_tranche: 1 }, ADMIN);
    const b1 = await rpc("release_payout", { p_order_id: "o2", p_tranche: 1 }, ADMIN);

    expect(a1.error).toBeNull();
    expect(b1.error, "the second learner's order must also release").toBeNull();
    expect((a1.data as { amount_paise: number }).amount_paise).toBe(30000);
    expect((b1.data as { amount_paise: number }).amount_paise).toBe(30000);

    // Neither order is done — tranche 2 has not been released on either —
    // so both must still be `paid_held`, not `released`.
    expect(store.rows("payment_orders").find((o) => o.id === "o1")!.status).toBe("paid_held");
    expect(store.rows("payment_orders").find((o) => o.id === "o2")!.status).toBe("paid_held");

    const a2 = await rpc("release_payout", { p_order_id: "o1", p_tranche: 2 }, ADMIN);
    const b2 = await rpc("release_payout", { p_order_id: "o2", p_tranche: 2 }, ADMIN);
    expect((a2.data as { amount_paise: number }).amount_paise).toBe(30000);
    expect((b2.data as { amount_paise: number }).amount_paise).toBe(30000);

    // Now both orders are fully paid out and flip to `released`.
    expect(store.rows("payment_orders").find((o) => o.id === "o1")!.status).toBe("released");
    expect(store.rows("payment_orders").find((o) => o.id === "o2")!.status).toBe("released");

    const total = store.rows("payouts").reduce((s, p) => s + Number(p.amount_paise), 0);
    expect(total).toBe(120000);
  });

  /**
   * ⚠️  040. Releasing tranche 2 a second time after tranche 1 must still
   *     be ALLOWED — that is the whole point of the fix. What is refused is
   *     releasing the SAME milestone twice.
   */
  it("refuses to release the SAME milestone twice", async () => {
    await rpc("release_payout", { p_order_id: "o1", p_tranche: 1 }, ADMIN);

    // The SAME tranche again must not, WHILE the order is still open —
    // tranche 2 is unpaid, so this is not merely "the order is done".
    const again = await rpc("release_payout", { p_order_id: "o1", p_tranche: 1 }, ADMIN);
    expect(again.error?.message).toContain("TRANCHE_ALREADY_RELEASED");

    // A different, not-yet-paid tranche on the same order must still
    // succeed — this is the behaviour the old one-release-per-order bug
    // prevented, and completes the order.
    const different = await rpc("release_payout", { p_order_id: "o1", p_tranche: 2 }, ADMIN);
    expect(different.error, "a genuinely new milestone must still release").toBeNull();
    expect(store.rows("payment_orders").find((o) => o.id === "o1")!.status).toBe("released");
  });

  it("does not re-release money that is sitting in a FAILED payout", async () => {
    await rpc("release_payout", { p_order_id: "o1", p_tranche: 1 }, ADMIN);
    const id = String(store.rows("payouts")[0]!.id);
    await rpc("record_payout_failure", { p_payout_id: id, p_reason: "account closed" });

    // The amount is still attributable to the mentor and will be retried.
    // Releasing again would pay them twice for the same milestone.
    const again = await rpc("release_payout", { p_order_id: "o1", p_tranche: 1 }, ADMIN);
    expect(again.error?.message).toContain("TRANCHE_ALREADY_RELEASED");
  });
});

describe("chargebacks", () => {
  it("before release: marks the order and frees the seat, no recovery case", async () => {
    const r = await rpc("record_chargeback", {
      p_gateway_chargeback_id: "cb_1", p_gateway_order_id: "gw_1",
      p_amount_paise: 60000, p_reason: "Not recognised",
    });

    expect(r.error).toBeNull();
    const d = r.data as { after_release: boolean; recovery_case_id: string | null };
    expect(d.after_release).toBe(false);
    expect(d.recovery_case_id).toBeNull();

    expect(store.rows("payment_orders").find((o) => o.id === "o1")!.status).toBe("charged_back");
    expect(store.rows("session_participants")
      .find((p) => p.user_id === L1)!.seat_status).toBe("released");
    expect(store.rows("recovery_cases")).toHaveLength(0);
  });

  it("AFTER release: opens a recovery case and holds the mentor's payouts", async () => {
    await rpc("release_payout", { p_order_id: "o1", p_tranche: 1 }, ADMIN);
    store.rows("payouts")[0]!.status = "paid";

    const r = await rpc("record_chargeback", {
      p_gateway_chargeback_id: "cb_2", p_gateway_order_id: "gw_1",
      p_amount_paise: 60000, p_reason: "Services not rendered",
    });

    const d = r.data as { after_release: boolean; recovery_case_id: string };
    expect(d.after_release).toBe(true);
    expect(d.recovery_case_id).toBeTruthy();

    const kase = store.rows("recovery_cases")[0]!;
    expect(kase.mentor_id).toBe(MENTOR);
    expect(kase.exposure_paise).toBe(60000);
    expect(store.rows("payout_accounts")[0]!.payouts_held).toBe(true);
  });

  it("is idempotent on the aggregator's id", async () => {
    await rpc("record_chargeback", {
      p_gateway_chargeback_id: "cb_3", p_gateway_order_id: "gw_1",
      p_amount_paise: 60000, p_reason: "Not recognised",
    });
    const again = await rpc("record_chargeback", {
      p_gateway_chargeback_id: "cb_3", p_gateway_order_id: "gw_1",
      p_amount_paise: 60000, p_reason: "Not recognised",
    });

    expect((again.data as { created: boolean }).created).toBe(false);
    expect(store.rows("chargebacks")).toHaveLength(1);
  });

  it("assembles evidence at intake", async () => {
    await rpc("record_chargeback", {
      p_gateway_chargeback_id: "cb_4", p_gateway_order_id: "gw_1",
      p_amount_paise: 60000, p_reason: "Not recognised",
    });

    const evidence = store.rows("chargebacks")[0]!.evidence as Record<string, unknown>;
    expect(evidence.session_status).toBe("completed");
    expect(evidence.learner_attended).toBe(true);
    expect(evidence.attendance_count).toBe(3);
    expect(evidence.deliverables_declared).toBe(2);
    expect(evidence.deliverables_completed).toBe(2);
  });

  it("flags a learner after two upheld chargebacks", async () => {
    await rpc("record_chargeback", {
      p_gateway_chargeback_id: "cb_5", p_gateway_order_id: "gw_1",
      p_amount_paise: 60000, p_reason: "First",
    });
    const second = await rpc("record_chargeback", {
      p_gateway_chargeback_id: "cb_6", p_gateway_order_id: "gw_1",
      p_amount_paise: 60000, p_reason: "Second",
    });

    expect((second.data as { learner_flagged: boolean }).learner_flagged).toBe(true);
    expect(store.rows("learner_profiles")
      .find((l) => l.user_id === L1)!.enrolment_requires_approval).toBe(true);
  });

  it("blocks a release while a recovery case is open, and unblocks on close", async () => {
    await rpc("release_payout", { p_order_id: "o1", p_tranche: 1 }, ADMIN);
    store.rows("payouts")[0]!.status = "paid";
    await rpc("record_chargeback", {
      p_gateway_chargeback_id: "cb_7", p_gateway_order_id: "gw_1",
      p_amount_paise: 60000, p_reason: "Services not rendered",
    });

    const blocked = await rpc("release_payout", { p_order_id: "o2", p_tranche: 1 }, ADMIN);
    expect(blocked.error?.message).toContain("PAYOUTS_HELD");

    const kase = store.rows("recovery_cases")[0]!;
    const closed = await rpc("resolve_recovery_case",
      { p_case_id: kase.id, p_outcome: "recovered", p_note: "Mentor repaid in full." }, ADMIN);
    expect((closed.data as { payouts_unheld: boolean }).payouts_unheld).toBe(true);

    const now = await rpc("release_payout", { p_order_id: "o2", p_tranche: 1 }, ADMIN);
    expect(now.error).toBeNull();
  });
});

describe("payout failures", () => {
  async function aFailedPayout(): Promise<string> {
    await rpc("release_payout", { p_order_id: "o1", p_tranche: 1 }, ADMIN);
    return String(store.rows("payouts")[0]!.id);
  }

  it("keeps the amount attributable and schedules a bounded retry", async () => {
    const id = await aFailedPayout();
    const r = await rpc("record_payout_failure",
      { p_payout_id: id, p_reason: "Beneficiary account closed" });

    const d = r.data as { attempt: number; final: boolean; next_retry_at: string | null };
    expect(d.attempt).toBe(1);
    expect(d.final).toBe(false);
    expect(d.next_retry_at).toBeTruthy();

    const payout = store.rows("payouts")[0]!;
    expect(payout.status).toBe("failed");
    // SESSION has two tranches; tranche 1 alone is half the order (040).
    expect(payout.amount_paise).toBe(30000);   // still theirs
    expect(payout.mentor_id).toBe(MENTOR);
  });

  it("stops retrying after the bound and SURFACES the payout rather than losing it", async () => {
    const id = await aFailedPayout();
    await rpc("record_payout_failure", { p_payout_id: id, p_reason: "x" });
    await rpc("record_payout_failure", { p_payout_id: id, p_reason: "x" });
    const third = await rpc("record_payout_failure", { p_payout_id: id, p_reason: "x" });

    expect((third.data as { final: boolean }).final).toBe(true);
    expect(store.rows("payouts")[0]!.next_retry_at).toBeNull();

    // Exhausted, but STILL IN THE QUEUE — flagged, not forgotten.
    const due = (await rpc("payouts_due_for_retry")).data as { id: string; exhausted: boolean }[];
    expect(due.map((p) => p.id)).toContain(id);
    expect(due.find((p) => p.id === id)!.exhausted).toBe(true);
  });

  it("does not retry a mentor whose payouts are held", async () => {
    const id = await aFailedPayout();
    await rpc("record_payout_failure", { p_payout_id: id, p_reason: "x" });
    store.rows("payout_accounts")[0]!.payouts_held = true;

    const due = (await rpc("payouts_due_for_retry")).data as unknown[];
    expect(due).toHaveLength(0);
  });
});

describe("tax", () => {
  it("decomposes an invoice inclusively and exactly", async () => {
    // 264: GST is only on an invoice while the switch is on.
    turnFlagOn("enableTaxOnInvoices");
    const r = await rpc("issue_invoice", { p_order_id: "o1" });
    const d = r.data as {
      taxable_value_paise: number; tax_amount_paise: number; tax_rate_bps: number;
    };

    expect(d.tax_rate_bps).toBe(1800);
    expect(d.taxable_value_paise + d.tax_amount_paise).toBe(60000);
    expect(d.taxable_value_paise).toBe(50847);
  });

  /**
   * 263. A freshly issued invoice and its credit note are numbered
   * brand-neutrally and within GST rule 46(b)'s 16 characters. Historical
   * `MP/…` rows are never renumbered; only new documents change.
   */
  it("263 — numbers a fresh invoice IN/<yyyy>/<7 digits> and its credit note CN/…, both within 16 characters", async () => {
    const issued = await rpc("issue_invoice", { p_order_id: "o1" });
    const label = (issued.data as { invoice_number: string }).invoice_number;
    expect(label).toMatch(/^IN\/\d{4}\/\d{7}$/);
    expect(label.length).toBeLessThanOrEqual(16);
    expect(label).not.toMatch(/MP/);
    expect(store.rows("invoices")[0]!.invoice_number).toBe(label);

    // Staff discretion with a reason (264: a learner cannot choose an amount).
    const r = await rpc("request_refund",
      { p_order_id: "o1", p_amount_paise: 20000, p_reason: "Third milestone missing" }, ADMIN);
    const note = (r.data as { credit_note: string }).credit_note;
    expect(note).toMatch(/^CN\/\d{4}\/\d{7}$/);
    expect(note.length).toBeLessThanOrEqual(16);
    // Same year digits on both: the note is numbered in its invoice's year.
    expect(note.split("/")[1]).toBe(label.split("/")[1]);
  });

  it("263 — continues the year's counter after historical MP/ numbers instead of restarting it", async () => {
    await rpc("issue_invoice", { p_order_id: "o1" });
    const series = store.rows("invoice_series")[0]!;
    const year = String(series.financial_year);           // e.g. 2026-27
    // As if MP/<year>/000041 had been the last invoice issued before 263.
    series.last_number = 41;

    await rpc("issue_invoice", { p_order_id: "o2" });
    const next = store.rows("invoices").find((i) => i.order_id === "o2")!;
    expect(next.number).toBe(42);
    expect(next.invoice_number).toBe(`IN/${year.slice(2, 4)}${year.slice(5, 7)}/0000042`);
    // The earlier document is untouched.
    expect(store.rows("invoices").find((i) => i.order_id === "o1")!.number).toBe(1);
  });

  /**
   * With `enableTaxOnInvoices` ON a freshly issued invoice carries the GSTIN,
   * the SAC code, the rate and the tax, and taxable + tax is the amount
   * charged, exactly, in integer paise.
   */
  it("with enableTaxOnInvoices ON a fresh invoice carries GSTIN, SAC, rate and tax, and taxable + tax = total exactly", async () => {
    turnFlagOn("enableTaxOnInvoices");
    store.rows("tax_identity")[0]!.gstin = "29AAAAA0000A1Z5";

    await rpc("issue_invoice", { p_order_id: "o1" });
    const invoice = store.rows("invoices").find((i) => i.order_id === "o1")!;

    expect(invoice.gstin).toBe("29AAAAA0000A1Z5");
    expect(invoice.sac_code).toBe(store.rows("tax_rates").find((t) => t.kind === "gst")!.code);
    expect(invoice.tax_rate_bps).toBe(1800);
    expect(Number(invoice.tax_amount_paise)).toBeGreaterThan(0);
    expect(Number.isInteger(invoice.taxable_value_paise)).toBe(true);
    expect(Number.isInteger(invoice.tax_amount_paise)).toBe(true);
    expect(Number(invoice.taxable_value_paise) + Number(invoice.tax_amount_paise)).toBe(invoice.amount_paise);
  });

  /**
   * 264. This was `it.fails("KNOWN DEFECT …")`: the issuer (019/021/024/263,
   * and this mirror) never read `enableTaxOnInvoices`, so with the flag OFF
   * — exactly the state docs/GO_LIVE.md 8.4 switches `enableInvoices` on in
   * — every invoice carried the PLACEHOLDER 18% and SAC, and the invoice
   * page printed "Tax invoice" and a GST line. The owner decided: "GST
   * should not show now as it is off". 264's `issue_invoice` reads the
   * switch (fail closed) and stores no tax while it is off; issued invoices
   * are untouched.
   */
  it("with enableTaxOnInvoices OFF a fresh invoice carries no GST, SAC, rate or GSTIN", async () => {
    store.rows("tax_identity")[0]!.gstin = "29AAAAA0000A1Z5";
    // No flag row at all: off, the fail-closed default.
    await rpc("issue_invoice", { p_order_id: "o1" });
    const invoice = store.rows("invoices").find((i) => i.order_id === "o1")!;

    expect(invoice.tax_rate_bps ?? null).toBeNull();
    expect(invoice.tax_amount_paise ?? null).toBeNull();
    expect(invoice.sac_code ?? null).toBeNull();
    expect(invoice.gstin ?? null).toBeNull();
    expect(invoice.taxable_value_paise ?? invoice.amount_paise).toBe(invoice.amount_paise);
  });

  it("reverses tax PROPORTIONALLY on a partial refund", async () => {
    turnFlagOn("enableTaxOnInvoices");
    await rpc("issue_invoice", { p_order_id: "o1" });
    const r = await rpc("request_refund",
      { p_order_id: "o1", p_amount_paise: 20000, p_reason: "Third milestone missing" }, ADMIN);

    const note = store.rows("credit_notes")[0]!;
    expect(note.amount_paise).toBe(20000);
    expect(Number(note.tax_amount_paise)).toBe(20000 - 16949);
    // A third of the invoice refunded reverses roughly a third of its tax,
    // not all of it.
    expect(Number(note.tax_amount_paise)).toBeLessThan(9153);
    expect((r.data as { tax_reversed_paise: number }).tax_reversed_paise).toBe(3051);
  });


  /*
   * The primitive's own guarantees, driven through staff discretion: since
   * 264 the order's learner can no longer name an amount, so these use the
   * one caller who still may (an admin who is not a party, with a reason).
   */
  it("pending refund intents cannot overcommit one order before webhooks arrive", async () => {
    const first = await rpc("request_refund",
      { p_order_id: "o1", p_amount_paise: 40000, p_reason: "First partial refund" }, ADMIN);
    expect(first.error).toBeNull();
    // refunded_paise is intentionally still zero until the provider webhook,
    // but the pending 40,000 is already reserved and cannot be spent twice.
    expect(Number(store.rows("payment_orders").find((o) => o.id === "o1")!.refunded_paise)).toBe(0);

    const overcommit = await rpc("request_refund",
      { p_order_id: "o1", p_amount_paise: 30000, p_reason: "Second partial refund" }, ADMIN);
    expect(overcommit.error?.message).toContain("unreserved refundable balance");

    const exactRemainder = await rpc("request_refund",
      { p_order_id: "o1", p_amount_paise: 20000, p_reason: "Exact remaining refund" }, ADMIN);
    expect(exactRemainder.error).toBeNull();
    expect(store.rows("refunds").filter((r) => r.order_id === "o1" && r.status === "pending")
      .reduce((sum, r) => sum + Number(r.amount_paise), 0)).toBe(60000);
  });

  it("a transient gateway failure keeps the balance reserved until the bounded retry budget is exhausted", async () => {
    const first = await rpc("request_refund",
      { p_order_id: "o1", p_amount_paise: 50000, p_reason: "Refund attempt" }, ADMIN);
    const refundId = String((first.data as { refund_id: string }).refund_id);
    const failed = await rpc("record_refund_gateway_result", {
      p_refund_id: refundId, p_gateway_refund_id: null, p_success: false,
      p_error: "provider unavailable",
    }, null);
    expect(failed.error).toBeNull();
    const intent = store.rows("refunds").find((r) => r.id === refundId)!;
    expect(intent.status).toBe("pending");
    expect(intent.gateway_submit_state).toBe("retry_due");

    const overcommit = await rpc("request_refund",
      { p_order_id: "o1", p_amount_paise: 50000, p_reason: "Second intent while retrying" }, ADMIN);
    expect(overcommit.error?.message).toContain("unreserved refundable balance");

    // Attempts 2..5. Only the fifth failure is terminal and releases the
    // reservation for a genuinely new operator/user decision.
    for (let attempt = 2; attempt <= 5; attempt += 1) {
      await rpc("record_refund_gateway_result", {
        p_refund_id: refundId, p_gateway_refund_id: null, p_success: false,
        p_error: `provider unavailable ${attempt}`,
      }, null);
    }
    expect(intent.status).toBe("failed");
    expect(intent.gateway_submit_state).toBe("exhausted");

    const newIntent = await rpc("request_refund",
      { p_order_id: "o1", p_amount_paise: 50000, p_reason: "New intent after retry exhaustion" }, ADMIN);
    expect(newIntent.error).toBeNull();
  });

  it("claims due refund submissions with a lease so a crashed worker is recoverable without a double claim", async () => {
    const first = await rpc("request_refund",
      { p_order_id: "o1", p_amount_paise: 20000, p_reason: "Lease me" }, ADMIN);
    const refundId = String((first.data as { refund_id: string }).refund_id);
    const intent = store.rows("refunds").find((r) => r.id === refundId)!;
    intent.next_gateway_submit_at = new Date(Date.now() - 1_000).toISOString();

    const claimed = await rpc("claim_refunds_due_for_submission", { p_limit: 10 }, null);
    expect((claimed.data as { refund_id: string }[]).map((r) => r.refund_id)).toContain(refundId);
    const second = await rpc("claim_refunds_due_for_submission", { p_limit: 10 }, null);
    expect((second.data as unknown[])).toHaveLength(0);
    expect(new Date(String(intent.next_gateway_submit_at)).getTime()).toBeGreaterThan(Date.now());
  });

  it("a processed refund webhook must match the exact local intent and is economically idempotent", async () => {
    const requested = await rpc("request_refund",
      { p_order_id: "o1", p_amount_paise: 20000, p_reason: "Bound refund" }, ADMIN);
    const refundId = String((requested.data as { refund_id: string }).refund_id);
    const submitted = await rpc("record_refund_gateway_result", {
      p_refund_id: refundId, p_gateway_refund_id: "rfnd_bound1", p_success: true, p_error: null,
    }, null);
    expect(submitted.error).toBeNull();

    const mismatch = await rpc("record_payment_event", {
      p_external_event_id: "refund.processed:rfnd_bound1:mismatch",
      p_gateway_order_id: "gw_1",
      p_event_type: "refund.processed",
      p_amount_paise: 25000,
      p_signature_valid: true,
      p_payload: { payload: { refund: { entity: { id: "rfnd_bound1" } } } },
    });
    expect(mismatch.error?.message).toContain("does not match the local refund intent");
    expect(Number(store.rows("payment_orders").find((o) => o.id === "o1")!.refunded_paise)).toBe(0);

    const processed = await rpc("record_payment_event", {
      p_external_event_id: "refund.processed:rfnd_bound1",
      p_gateway_order_id: "gw_1",
      p_event_type: "refund.processed",
      p_amount_paise: 20000,
      p_signature_valid: true,
      p_payload: { payload: { refund: { entity: { id: "rfnd_bound1" } } } },
    });
    expect(processed.error).toBeNull();
    expect(Number(store.rows("payment_orders").find((o) => o.id === "o1")!.refunded_paise)).toBe(20000);

    const economicDuplicate = await rpc("record_payment_event", {
      p_external_event_id: "refund.processed:rfnd_bound1:second-delivery-id",
      p_gateway_order_id: "gw_1",
      p_event_type: "refund.processed",
      p_amount_paise: 20000,
      p_signature_valid: true,
      p_payload: { payload: { refund: { entity: { id: "rfnd_bound1" } } } },
    });
    expect((economicDuplicate.data as { duplicate: boolean }).duplicate).toBe(true);
    expect(Number(store.rows("payment_orders").find((o) => o.id === "o1")!.refunded_paise)).toBe(20000);
  });

  it("deducts NO TDS below the threshold, and says why", async () => {
    const r = await rpc("compute_payout_tds", { p_mentor_id: MENTOR, p_gross_paise: 60000 });
    const d = r.data as { tds_paise: number; threshold_crossed: boolean; reason: string };

    expect(d.tds_paise).toBe(0);
    expect(d.threshold_crossed).toBe(false);
    expect(d.reason).toContain("below the annual threshold");
  });

  it("deducts once the cumulative total crosses the threshold", async () => {
    // 266: TDS reads the Indian calendar (IST is UTC+05:30, no DST).
    const india = new Date(Date.now() + 330 * 60_000);
    store.rows("tds_ledger").push({
      id: "t1", mentor_id: MENTOR, payout_id: null,
      financial_year: india.getUTCMonth() >= 3
        ? `${india.getUTCFullYear()}-${String(india.getUTCFullYear() + 1).slice(2)}`
        : `${india.getUTCFullYear() - 1}-${String(india.getUTCFullYear()).slice(2)}`,
      gross_paise: 3000000, tds_paise: 0, section: "194J", rate_bps: 1000,
      cumulative_gross_paise: 3000000,
    });

    const r = await rpc("compute_payout_tds", { p_mentor_id: MENTOR, p_gross_paise: 60000 });
    const d = r.data as { tds_paise: number; threshold_crossed: boolean };
    expect(d.threshold_crossed).toBe(true);
    expect(d.tds_paise).toBe(6000);      // 10% of 60000
  });

  it("refuses every TDS mutation while the dedicated flag is off", async () => {
    await rpc("release_payout", { p_order_id: "o1", p_tranche: 1 }, ADMIN);
    const payout = store.rows("payouts")[0]!;

    const result = await rpc("apply_payout_tds", { p_payout_id: payout.id }, ADMIN);

    expect(result.error?.message).toContain("FEATURE_DISABLED");
    expect(store.rows("tds_ledger")).toHaveLength(0);
    expect(Number(payout.tds_paise)).toBe(0);
    expect(Number(payout.net_paise)).toBe(Number(payout.amount_paise));
  });

  it("requires finance scope even after TDS is deliberately enabled", async () => {
    await rpc("release_payout", { p_order_id: "o1", p_tranche: 1 }, ADMIN);
    const id = String(store.rows("payouts")[0]!.id);
    turnFlagOn("enableTdsDeductions");
    Object.assign(store.rows("tax_identity")[0]!, { tan: "BLRM12345A" });

    const result = await rpc("apply_payout_tds", { p_payout_id: id }, VERIFIER_ONLY);

    expect(result.error?.message).toContain("SCOPE_REQUIRED");
    expect(store.rows("tds_ledger")).toHaveLength(0);
  });

  it("applies TDS to a payout exactly once after explicit approval", async () => {
    await rpc("release_payout", { p_order_id: "o1", p_tranche: 1 }, ADMIN);
    const id = String(store.rows("payouts")[0]!.id);
    turnFlagOn("enableTdsDeductions");
    Object.assign(store.rows("tax_identity")[0]!, { tan: "BLRM12345A" });

    const first = await rpc("apply_payout_tds", { p_payout_id: id }, ADMIN);
    const again = await rpc("apply_payout_tds", { p_payout_id: id }, ADMIN);

    expect((first.data as { applied: boolean }).applied).toBe(true);
    expect((again.data as { applied: boolean }).applied).toBe(false);
    expect(store.rows("tds_ledger")).toHaveLength(1);
    expect(store.rows("audit_log").filter((row) => row.action === "payout.tds_applied")).toHaveLength(1);
  });
});

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  128 PART A — A NUMERATOR WITHOUT A DENOMINATOR IS NOT INFORMATION
 * ═══════════════════════════════════════════════════════════════════════
 *  /mentors/[id] shipped "2 abandoned classes" identically for a mentor
 *  who had taught 3 and one who had taught 200. Unfair to the second,
 *  useless to the reader.
 */
describe("mentor reliability", () => {
  const reliability = async () =>
    (await rpc("mentor_reliability", { p_user_id: MENTOR })).data as {
      delivered: number; ghosted: number; committed: number;
      visible: boolean; min_sessions: number; reliability_bps: number | null;
    };

  /** Adds n sessions in a given status, beyond the one the seed makes. */
  const addSessions = (n: number, status: string) => {
    for (let i = 0; i < n; i += 1) {
      store.rows("sessions").push({
        id: `rel-${status}-${i}`, mentor_id: MENTOR, title: `S${i}`,
        status, vertical_key: "bpsc", price_paise: 10000,
        scheduled_at: ago(100), capacity: 10, timezone: "Asia/Kolkata",
      });
    }
  };

  it("withholds the ratio below the minimum, because 1 of 1 is noise", async () => {
    // The seed provides exactly one completed session.
    const r = await reliability();
    expect(r.committed).toBe(1);
    expect(r.visible).toBe(false);
    expect(r.reliability_bps).toBeNull();
  });

  it("shows the ratio once there is a real denominator", async () => {
    addSessions(4, "completed");        // 5 delivered, 0 ghosted
    const r = await reliability();
    expect(r.delivered).toBe(5);
    expect(r.committed).toBe(5);
    expect(r.visible).toBe(true);
    expect(r.reliability_bps).toBe(10000);
  });

  it("puts a ghost in proportion instead of leaving it bare", async () => {
    addSessions(47, "completed");
    addSessions(1, "mentor_no_show");
    const r = await reliability();
    expect(r.delivered).toBe(48);       // 47 + the seeded one
    expect(r.ghosted).toBe(1);
    expect(r.committed).toBe(49);
    // 48/49 = 97.95%. The point of the whole exercise: this mentor and a
    // 2-of-3 mentor no longer read the same.
    expect(r.reliability_bps).toBe(9795);
  });

  it("does NOT count not_held against the mentor — nobody came", async () => {
    addSessions(4, "completed");
    addSessions(10, "not_held");
    const r = await reliability();
    expect(r.committed, "not_held is excluded entirely").toBe(5);
    expect(r.reliability_bps).toBe(10000);
  });

  it("does NOT count a cancellation against them either", async () => {
    // Cancelling WITH notice is the responsible act — it is what we want
    // instead of a ghost. Counting it as unreliability pushes a mentor who
    // cannot make it towards silence, which is the opposite of the goal.
    addSessions(4, "completed");
    addSessions(10, "cancelled");
    const r = await reliability();
    expect(r.committed).toBe(5);
    expect(r.reliability_bps).toBe(10000);
  });

  it("is absent from the public profile while the flag is off", async () => {
    const p = (await rpc("get_public_mentor", { p_user_id: MENTOR })).data as
      { reliability: unknown; abandonment_flags: number } | null;
    expect(p?.reliability, "withheld in Postgres, not filtered by the caller").toBeNull();
  });

  it("but the abandonment COUNT is never withheld", async () => {
    // Suppressing a first ghost behind "not enough data" would hide it
    // exactly when a learner most needs to see it.
    const m = store.rows("mentor_profiles").find((x) => x.user_id === MENTOR)!;
    m.abandonment_flags = 1;
    const p = (await rpc("get_public_mentor", { p_user_id: MENTOR })).data as
      { abandonment_flags: number };
    expect(p.abandonment_flags).toBe(1);
  });
});

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  130 — SOMEBODY ELSE FINISHES THE CLASS, IF THE ROOM AGREES
 * ═══════════════════════════════════════════════════════════════════════
 *  Everything in 015/027/012/128/129 RECORDS a ghost well. None of it
 *  gives the learner their class. A refund is not a remedy for a
 *  date-bound exam.
 *
 *  ⚠️  THE TESTS THAT MATTER MOST HERE ARE THE CONSENT ONES. The tempting
 *      shortcut is to swap the mentor and carry on — delivered, nothing
 *      refunded, metric looks fine. That is substitution of the goods
 *      after payment. So: the class must NOT change hands on acceptance,
 *      silence must NOT count as consent, and declining must cost the
 *      learner nothing beyond what was delivered.
 */
describe("replacing a mentor mid-class", () => {
  const enable = () => turnFlagOn("enableMentorReplacement");
  const rep = () => store.rows("session_replacements").find((r) => r.session_id === SESSION);
  const sessionRow = () => store.rows("sessions").find((s) => s.id === SESSION)!;

  /**
   * Sanjay on standby in the same track — a legal substitute.
   *
   * ⚠️  THE CREDENTIAL ROW IS WHAT MAKES HIM ELIGIBLE, not
   *     `mentor_profiles.verified_title`. `is_verified_in_domain` reads
   *     `mentor_credentials`, so seeding only the profile left the
   *     candidate list correctly empty and every downstream test failed
   *     with CANDIDATE_NOT_AVAILABLE.
   */
  const standby = (notice = 12) => {
    store.rows("mentor_credentials").push({
      id: "cred-sanjay-bpsc", user_id: MENTOR3, domain: "bpsc",
      verified_title: "BPSC 2023 Mains Qualifier", evidence_class: "document",
      approved_at: ago(400),
    } satisfies Row);
    store.rows("mentor_standby").push({
      user_id: MENTOR3, vertical_key: "bpsc", min_notice_hours: notice,
      active: true, note: "Can cover.", created_at: ago(100), updated_at: ago(100),
    } satisfies Row);
  };
  /** The class must be upcoming for a rescue to mean anything. */
  const upcoming = (hours = 48) => {
    const s = sessionRow();
    s.scheduled_at = new Date(Date.now() + hours * HOUR).toISOString();
    s.status = "confirmed";
  };
  const open = () => rpc("open_replacement",
    { p_session_id: SESSION, p_reason: "Mentor withdrew, cover needed", p_hours: 24 }, ADMIN);

  it("fails closed with the flag off", async () => {
    standby(); upcoming();
    expect((await open()).error?.message).toContain("FEATURE_DISABLED");
  });

  it("offers only verified, unrestricted, same-track partners at short enough notice", async () => {
    enable(); standby(); upcoming();
    const list = (await rpc("replacement_candidates", { p_session_id: SESSION }, ADMIN)).data as
      { user_id: string }[];
    expect(list.map((c) => c.user_id)).toContain(MENTOR3);
    // The original mentor is never their own replacement.
    expect(list.map((c) => c.user_id)).not.toContain(MENTOR);
  });

  it("excludes a partner we have just restricted (129)", async () => {
    enable(); standby(); upcoming();
    store.rows("mentor_publishing_restrictions").push({
      id: "restr-1", user_id: MENTOR3, restricted_at: ago(1), restricted_by: null,
      reason: "test", ghosts_at_restriction: 2, delivered_at_restriction: 0,
      reliability_bps_at_restriction: 0, lifted_at: null, lifted_by: null,
      lifted_reason: null, created_at: ago(1),
    } satisfies Row);
    const list = (await rpc("replacement_candidates", { p_session_id: SESSION }, ADMIN)).data as
      { user_id: string }[];
    expect(list.map((c) => c.user_id),
      "handing a rescue to somebody we stopped from taking work makes the restriction meaningless")
      .not.toContain(MENTOR3);
  });

  it("excludes a partner who needs more notice than there is", async () => {
    enable(); standby(72); upcoming(6);
    const list = (await rpc("replacement_candidates", { p_session_id: SESSION }, ADMIN)).data as
      { user_id: string }[];
    expect(list.map((c) => c.user_id)).not.toContain(MENTOR3);
  });

  it("refuses a second live attempt on one class", async () => {
    enable(); standby(); upcoming();
    expect((await open()).error).toBeFalsy();
    expect((await open()).error?.message).toContain("CONFLICT");
  });

  it("only the proposed partner may accept", async () => {
    enable(); standby(); upcoming();
    await open();
    await rpc("propose_replacement", { p_session_id: SESSION, p_mentor_id: MENTOR3 }, ADMIN);
    expect((await rpc("accept_replacement", { p_session_id: SESSION }, L1)).error?.message)
      .toContain("FORBIDDEN");
    expect((await rpc("accept_replacement", { p_session_id: SESSION }, MENTOR3)).error).toBeFalsy();
  });

  /** The single most important assertion in this file. */
  it("does NOT change the class's mentor on acceptance — the room has not been asked", async () => {
    enable(); standby(); upcoming();
    await open();
    await rpc("propose_replacement", { p_session_id: SESSION, p_mentor_id: MENTOR3 }, ADMIN);
    await rpc("accept_replacement", { p_session_id: SESSION }, MENTOR3);

    expect(rep()!.status).toBe("accepted");
    expect(sessionRow().mentor_id,
      "reassigning here would change the class behind the people who paid").toBe(MENTOR);
  });

  it("hands over once every learner has accepted", async () => {
    enable(); standby(); upcoming();
    await open();
    await rpc("propose_replacement", { p_session_id: SESSION, p_mentor_id: MENTOR3 }, ADMIN);
    await rpc("accept_replacement", { p_session_id: SESSION }, MENTOR3);

    // The seeded room is L1, L2 and ADMIN.
    for (const who of [L1, L2, ADMIN]) {
      const r = await rpc("respond_to_replacement", { p_session_id: SESSION, p_response: "accepted" }, who);
      expect(r.error, `${who} responding`).toBeFalsy();
    }
    const settled = await rpc("settle_replacement", { p_session_id: SESSION });
    expect((settled.data as { outcome: string }).outcome).toBe("handed_over");
    expect(sessionRow().mentor_id).toBe(MENTOR3);
  });

  it("waits while anybody has not answered — silence is not consent", async () => {
    enable(); standby(); upcoming();
    await open();
    await rpc("propose_replacement", { p_session_id: SESSION, p_mentor_id: MENTOR3 }, ADMIN);
    await rpc("accept_replacement", { p_session_id: SESSION }, MENTOR3);
    await rpc("respond_to_replacement", { p_session_id: SESSION, p_response: "accepted" }, L1);

    const settled = await rpc("settle_replacement", { p_session_id: SESSION });
    expect((settled.data as { settled: boolean; reason: string }).settled).toBe(false);
    expect((settled.data as { reason: string }).reason).toBe("waiting on learners");
    expect(sessionRow().mentor_id, "still the original").toBe(MENTOR);
  });

  it("declining releases the seat and refunds ONLY the undelivered part", async () => {
    enable(); standby(); upcoming();
    // ⚠️  THE SEEDED CLASS HAS EVERYTHING DECLARED ALREADY DELIVERED, so
    //     pro-rata correctly owes nothing and an earlier version of this
    //     test failed asserting a refund. Add a third, undelivered part so
    //     there is genuinely something to give back — 1 of 3 outstanding.
    store.rows("session_deliverables").push({
      id: "del-undelivered", session_id: SESSION, label: "Not yet run",
      sort_order: 9, tranche: 3, completed_at: null,
    } satisfies Row);

    await open();
    await rpc("propose_replacement", { p_session_id: SESSION, p_mentor_id: MENTOR3 }, ADMIN);
    await rpc("accept_replacement", { p_session_id: SESSION }, MENTOR3);

    const before = store.rows("refunds").length;
    const r = await rpc("respond_to_replacement", { p_session_id: SESSION, p_response: "declined" }, L1);
    expect(r.error).toBeFalsy();

    const seat = store.rows("session_participants").find(
      (p) => p.session_id === SESSION && p.user_id === L1)!;
    expect(seat.seat_status).toBe("released");
    expect(store.rows("refunds").length,
      "declining is not a withdrawal — the tier is never consulted").toBeGreaterThan(before);

    // A third of ₹600 — they are refunded the part nobody taught, not the
    // whole price, and not the tier's withdrawal rate.
    expect((r.data as { refund_paise: number }).refund_paise).toBe(20000);
  });

  it("declining refunds NOTHING when everything declared was delivered", async () => {
    // The other half of the same rule, and the one that protects the
    // mentor: a learner who declines a substitute for a class already
    // taught in full is not owed money for it.
    enable(); standby(); upcoming();
    await open();
    await rpc("propose_replacement", { p_session_id: SESSION, p_mentor_id: MENTOR3 }, ADMIN);
    await rpc("accept_replacement", { p_session_id: SESSION }, MENTOR3);

    const before = store.rows("refunds").length;
    const r = await rpc("respond_to_replacement", { p_session_id: SESSION, p_response: "declined" }, L1);
    expect((r.data as { refund_paise: number }).refund_paise).toBe(0);
    expect(store.rows("refunds").length).toBe(before);
  });

  it("if everybody declines, the class is cancelled rather than handed over", async () => {
    enable(); standby(); upcoming();
    await open();
    await rpc("propose_replacement", { p_session_id: SESSION, p_mentor_id: MENTOR3 }, ADMIN);
    await rpc("accept_replacement", { p_session_id: SESSION }, MENTOR3);
    for (const who of [L1, L2, ADMIN]) {
      await rpc("respond_to_replacement", { p_session_id: SESSION, p_response: "declined" }, who);
    }
    const settled = await rpc("settle_replacement", { p_session_id: SESSION });
    expect((settled.data as { outcome: string }).outcome).toBe("nobody_stayed");
    expect(sessionRow().status).toBe("cancelled");
    expect(sessionRow().mentor_id, "never handed over").toBe(MENTOR);
  });

  it("nobody found before the window closes → everyone refunded automatically", async () => {
    enable(); standby(); upcoming();
    await open();
    // Force the window shut without anybody accepting.
    rep()!.expires_at = ago(1);

    const settled = await rpc("settle_replacement", { p_session_id: SESSION });
    expect((settled.data as { outcome: string }).outcome).toBe("abandoned");
    expect(sessionRow().status).toBe("cancelled");
    expect(sessionRow().cancelled_reason).toContain("no replacement");
  });

  it("a learner with no seat cannot answer for the room", async () => {
    enable(); standby(); upcoming();
    await open();
    await rpc("propose_replacement", { p_session_id: SESSION, p_mentor_id: MENTOR3 }, ADMIN);
    await rpc("accept_replacement", { p_session_id: SESSION }, MENTOR3);
    expect((await rpc("respond_to_replacement",
      { p_session_id: SESSION, p_response: "accepted" }, L3)).error?.message)
      .toContain("NOT_A_PARTICIPANT");
  });

  it("opening one needs the safety scope and a reason", async () => {
    enable(); standby(); upcoming();
    expect((await rpc("open_replacement",
      { p_session_id: SESSION, p_reason: "cover needed" }, L1)).error?.message).toContain("FORBIDDEN");
    expect((await rpc("open_replacement",
      { p_session_id: SESSION, p_reason: "x" }, ADMIN)).error?.message).toContain("REASON_REQUIRED");
  });
});

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  129 — A SERIAL GHOST STOPS TAKING NEW BOOKINGS
 * ═══════════════════════════════════════════════════════════════════════
 *  `abandonment_flags` had been incrementing since 015 and gating nothing:
 *  a mentor could abandon a class, be flagged, and accept ten more the
 *  same afternoon.
 */
describe("publishing restriction", () => {
  // The test store is built by seed() and does not carry the full flag
  // table, so this creates the row when it is absent rather than assuming
  // it. Asserting `!` here failed on "Cannot set properties of undefined".
  const enableRestriction = () => turnFlagOn("enableMentorPublishingRestriction");

  const ghost = (n: number) => {
    for (let i = 0; i < n; i += 1) {
      store.rows("sessions").push({
        id: `ghost-${i}`, mentor_id: MENTOR, title: `G${i}`,
        status: "mentor_no_show", vertical_key: "bpsc", price_paise: 10000,
        scheduled_at: ago(50), capacity: 10, timezone: "Asia/Kolkata",
      });
    }
  };
  const delivered = (n: number) => {
    for (let i = 0; i < n; i += 1) {
      store.rows("sessions").push({
        id: `done-${i}`, mentor_id: MENTOR, title: `D${i}`,
        status: "completed", vertical_key: "bpsc", price_paise: 10000,
        scheduled_at: ago(50), capacity: 10, timezone: "Asia/Kolkata",
      });
    }
  };
  const evaluate = () => rpc("evaluate_mentor_restriction", { p_user_id: MENTOR });
  const isRestricted = async () =>
    ((await rpc("mentor_restriction_status", { p_user_id: MENTOR })).data as
      { restricted: boolean }).restricted;

  it("fails closed: nothing is restricted while the flag is off", async () => {
    ghost(5);
    await evaluate();
    expect(await isRestricted()).toBe(false);
  });

  it("does not restrict a single abandonment", async () => {
    enableRestriction();
    ghost(1);
    await evaluate();
    expect(await isRestricted(), "one bad day is not a pattern").toBe(false);
  });

  it("restricts 2 ghosts out of 2", async () => {
    enableRestriction();
    // The seed already has one completed session, so add one more ghost
    // than you might expect: 2 ghosted, 1 delivered → 33%.
    ghost(2);
    const r = await evaluate();
    expect((r.data as { restricted: boolean }).restricted).toBe(true);
    expect(await isRestricted()).toBe(true);
  });

  /**
   * ⚠️  THE WHOLE POINT OF USING THE DENOMINATOR. Restricting on the ghost
   *     COUNT alone would punish the platform's most active mentors
   *     hardest, purely for having a longer history.
   */
  it("does NOT restrict 2 ghosts out of 200", async () => {
    enableRestriction();
    ghost(2);
    delivered(200);
    await evaluate();
    expect(await isRestricted(), "99% delivered is not a pattern of ghosting").toBe(false);
  });

  it("enforces even when the PUBLIC ratio is withheld for being too small", async () => {
    // mentor_reliability returns null bps below 5 classes because a ratio
    // out of two is noise to a READER. For enforcement, 2-of-2 ghosted is
    // the clearest signal there is — deferring to the display rule would
    // make a brand-new serial ghost the one person the rule cannot touch.
    enableRestriction();
    ghost(2);
    const rel = (await rpc("mentor_reliability", { p_user_id: MENTOR })).data as
      { visible: boolean; reliability_bps: number | null };
    expect(rel.visible, "not shown publicly").toBe(false);
    expect(rel.reliability_bps).toBeNull();

    await evaluate();
    expect(await isRestricted(), "but still enforced").toBe(true);
  });

  it("is idempotent — the evaluator runs on every abandonment", async () => {
    enableRestriction();
    ghost(2);
    await evaluate(); await evaluate(); await evaluate();
    expect(store.rows("mentor_publishing_restrictions")
      .filter((r) => !r.lifted_at)).toHaveLength(1);
  });

  it("blocks publishing in EVERY track, including the open one", async () => {
    enableRestriction();
    ghost(2);
    await evaluate();
    for (const domain of ["general", "bpsc"]) {
      const r = await rpc("assert_can_publish_in", { p_domain: domain }, MENTOR);
      expect(r.error?.message, domain).toContain("PUBLISHING_RESTRICTED");
    }
  });

  it("leaves EXISTING obligations completely intact", async () => {
    enableRestriction();
    ghost(2);
    await evaluate();

    // The role is untouched, which is what keeps their manage page,
    // their public profile and their ability to CANCEL working. Suspending
    // the role instead would have turned one abandonment into every
    // remaining one.
    expect(store.rows("role_memberships").some(
      (r) => r.user_id === MENTOR && r.role === "mentor" && r.status === "active"
    )).toBe(true);
    const profile = (await rpc("get_public_mentor", { p_user_id: MENTOR })).data;
    expect(profile, "profile must not 404").not.toBeNull();

    const status = (await rpc("mentor_restriction_status", { p_user_id: MENTOR })).data as
      { can_deliver_existing: boolean };
    expect(status.can_deliver_existing).toBe(true);
  });

  it("an admin can lift it, and publishing works again", async () => {
    enableRestriction();
    ghost(2);
    await evaluate();
    const lift = await rpc("admin_lift_mentor_restriction",
      { p_user_id: MENTOR, p_reason: "explained, one-off family emergency" }, ADMIN);
    // `toBeFalsy`, not `toBeUndefined`: a successful RpcResult carries
    // `error: null`.
    expect(lift.error).toBeFalsy();
    expect(await isRestricted()).toBe(false);
    expect((await rpc("assert_can_publish_in", { p_domain: "general" }, MENTOR)).error)
      .toBeFalsy();
  });

  it("lifting requires a reason and the safety scope", async () => {
    enableRestriction();
    ghost(2);
    await evaluate();
    expect((await rpc("admin_lift_mentor_restriction",
      { p_user_id: MENTOR, p_reason: "x" }, ADMIN)).error?.message).toContain("REASON_REQUIRED");
    expect((await rpc("admin_lift_mentor_restriction",
      { p_user_id: MENTOR, p_reason: "a good reason" }, L1)).error?.message).toContain("FORBIDDEN");
  });

  /**
   * ⚠️  THE GUARD THAT PROTECTS LEARNERS, NOT THE MENTOR.
   *
   *     Suspending the role stops the mentor opening their own manage
   *     page, so they can no longer start, reschedule OR CANCEL a class
   *     they already sold. Doing it while paid seats are outstanding makes
   *     the platform the cause of the very abandonment it is punishing.
   */
  describe("role suspension may not orphan a sold class", () => {
    it("refuses while an upcoming class holds a paid seat", async () => {
      // The seeded session is completed and in the past; make an upcoming
      // paid one, which is the blocking shape.
      store.rows("sessions").push({
        id: "future-paid", mentor_id: MENTOR, title: "Upcoming",
        status: "confirmed", vertical_key: "bpsc", price_paise: 60000,
        scheduled_at: new Date(Date.now() + 48 * HOUR).toISOString(),
        capacity: 10, timezone: "Asia/Kolkata",
      });
      store.rows("payment_orders").push({
        id: "future-order", session_id: "future-paid", learner_id: L1,
        mentor_id: MENTOR, amount_paise: 60000, mentor_amount_paise: 54000,
        refunded_paise: 0, status: "paid_held", created_at: ago(1),
      });

      const r = await rpc("admin_suspend_mentor_role",
        { p_user_id: MENTOR, p_reason: "repeated abandonment" }, ADMIN);
      expect(r.error?.message).toContain("CONFLICT");
      expect(r.error?.message).toContain("cannot even cancel");
      expect(store.rows("role_memberships").some(
        (x) => x.user_id === MENTOR && x.role === "mentor" && x.status === "active"
      ), "still active").toBe(true);
    });

    it("allows it once nothing is outstanding", async () => {
      const r = await rpc("admin_suspend_mentor_role",
        { p_user_id: MENTOR, p_reason: "repeated abandonment, nothing sold" }, ADMIN);
      expect(r.error).toBeFalsy();
      expect(store.rows("role_memberships").some(
        (x) => x.user_id === MENTOR && x.role === "mentor" && x.status === "suspended"
      )).toBe(true);
    });

    it("an admin cannot suspend themselves", async () => {
      const r = await rpc("admin_suspend_mentor_role",
        { p_user_id: ADMIN, p_reason: "testing self-suspension" }, ADMIN);
      expect(r.error?.message).toContain("CANNOT_REVOKE_SELF");
    });
  });

  it("detection restricts in the same pass as the abandonment", async () => {
    // The window between a flag being recorded and somebody noticing is
    // exactly when a serial ghost accepts more work.
    enableRestriction();
    ghost(1);                       // one already on the record
    store.rows("sessions").push({
      id: "about-to-ghost", mentor_id: MENTOR, title: "Now",
      status: "confirmed", vertical_key: "bpsc", price_paise: 10000,
      scheduled_at: ago(1), capacity: 10, timezone: "Asia/Kolkata",
      mentor_joined_at: null,
    });
    store.rows("session_participants").push({
      session_id: "about-to-ghost", user_id: L1,
      seat_status: "confirmed", attended: true,
    });

    const r = await rpc("detect_session_outcomes", { p_grace_minutes: 15 });
    const d = r.data as { mentor_no_show: number; mentors_restricted: number };
    expect(d.mentor_no_show).toBe(1);
    expect(d.mentors_restricted).toBe(1);
    expect(await isRestricted()).toBe(true);
  });
});

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  128 PART B — SILENCE 24 HOURS OUT, NOT A SURPRISE 15 MINUTES LATE
 * ═══════════════════════════════════════════════════════════════════════
 */
describe("the reconfirmation ladder", () => {
  const enableLadder = () => turnFlagOn("enableMentorReconfirmation");
  const sweep = () => rpc("sweep_session_reconfirmations", {}, MENTOR);
  const rungs = () => store.rows("session_reconfirmations")
    .filter((r) => r.session_id === SESSION);

  it("fails closed when the flag is off", async () => {
    startsIn(3);
    const r = await sweep();
    expect(r.error?.message).toContain("FEATURE_DISABLED");
    expect(rungs()).toHaveLength(0);
  });

  it("opens no rung while the class is outside the window", async () => {
    enableLadder();
    startsIn(72);                      // three days out
    await sweep();
    expect(rungs()).toHaveLength(0);
  });

  it("opens the t24 rung inside a day, and only that one", async () => {
    enableLadder();
    startsIn(20);
    await sweep();
    expect(rungs().map((r) => r.stage)).toEqual(["t24"]);
  });

  it("opens both rungs inside two hours", async () => {
    enableLadder();
    startsIn(1);
    await sweep();
    expect(rungs().map((r) => r.stage).sort()).toEqual(["t2", "t24"]);
  });

  it("is safe to run as often as you like", async () => {
    enableLadder();
    startsIn(1);
    await sweep(); await sweep(); await sweep();
    expect(rungs(), "(session_id, stage) is the idempotency key").toHaveLength(2);
  });

  it("marks at risk once due and unanswered, keeping the FIRST moment", async () => {
    enableLadder();
    startsIn(20);
    await sweep();
    const first = rungs()[0]!;
    // due_at is already in the past (20h < 24h), so this sweep marks it.
    expect(first.at_risk_at).toBeTruthy();
    const noticedAt = first.at_risk_at;

    await sweep();
    expect(rungs()[0]!.at_risk_at, "not overwritten by a later sweep").toBe(noticedAt);
  });

  it("confirming clears at-risk and answers every outstanding rung", async () => {
    enableLadder();
    startsIn(1);
    await sweep();
    expect(rungs().filter((r) => r.at_risk_at)).toHaveLength(2);

    const r = await rpc("confirm_session_delivery",
      { p_session_id: SESSION, p_stage: null }, MENTOR);

    expect((r.data as { stages_confirmed: number }).stages_confirmed).toBe(2);
    expect(rungs().every((x) => x.confirmed_at)).toBe(true);
    expect(rungs().every((x) => x.at_risk_at === null)).toBe(true);
  });

  it("only the mentor running it may confirm", async () => {
    enableLadder();
    startsIn(1);
    await sweep();
    // A learner, and a different mentor, are both refused. Nobody can
    // un-ghost somebody else.
    expect((await rpc("confirm_session_delivery", { p_session_id: SESSION }, L1)).error?.message)
      .toContain("FORBIDDEN");
    expect((await rpc("confirm_session_delivery", { p_session_id: SESSION }, ADMIN)).error?.message)
      .toContain("FORBIDDEN");
  });

  it("leaves a FREE class alone", async () => {
    // The obligation ladder is for money. Putting it on free classes makes
    // the free tier the one with more obligations.
    enableLadder();
    startsIn(1);
    const s = store.rows("sessions").find((x) => x.id === SESSION)!;
    s.price_paise = 0;
    await sweep();
    expect(rungs()).toHaveLength(0);
  });

  it("surfaces at-risk classes by money first", async () => {
    enableLadder();
    startsIn(1);
    await sweep();
    const list = (await rpc("sessions_at_risk", {}, ADMIN)).data as {
      session_id: string; amount_paise: number; seats_sold: number;
    }[];
    expect(list.length).toBeGreaterThan(0);
    expect(list[0]!.session_id).toBe(SESSION);
    // Both seeded learners paid 60000 each. The figure is the money AT
    // RISK on the class, not one person's order — that is what makes it a
    // useful sort key for an operator.
    expect(list[0]!.amount_paise).toBe(120000);
    expect(list[0]!.seats_sold).toBeGreaterThanOrEqual(2);
  });

  it("marking notified is idempotent, so the notifier needs no discipline", async () => {
    enableLadder();
    startsIn(1);
    await sweep();
    const first = await rpc("mark_reconfirmation_notified",
      { p_session_id: SESSION, p_stage: "t24" });
    const again = await rpc("mark_reconfirmation_notified",
      { p_session_id: SESSION, p_stage: "t24" });
    expect((first.data as { marked: number }).marked).toBe(1);
    expect((again.data as { marked: number }).marked).toBe(0);
  });
});

describe("refund policy tiers", () => {
  const quote = async (situation: string) =>
    (await rpc("compute_refund", { p_order_id: "o1", p_situation: situation })).data as {
      refund_paise: number; refund_bps: number; reason_code: string;
      tier_consulted: boolean; basis: string;
    };

  describe("the floor that cannot be configured", () => {
    // The whole point of the engine. Every one of these refunds in full,
    // on the STRICTEST tier, because the session did not happen.
    for (const situation of [
      "mentor_cancelled", "pool_not_filled", "mentor_no_show",
      "not_held", "platform_cancelled",
    ]) {
      it(`refunds 100% on ${situation}, whatever the tier`, async () => {
        soldUnder("strict");
        startsIn(1);            // inside every window; strict pays 0 by policy
        const q = await quote(situation);

        expect(q.refund_paise).toBe(60000);
        expect(q.refund_bps).toBe(10000);
        expect(q.reason_code).toBe("non_delivery");
        expect(q.tier_consulted, "the tier must not even be consulted").toBe(false);
      });
    }
  });

  it("PARTIAL DELIVERY is pro-rata by milestone and never by tier", async () => {
    soldUnder("strict");
    // Seeded: 2 milestones, both completed. Add a third, undelivered.
    store.rows("session_deliverables").push({
      id: "del3", session_id: SESSION, label: "Model answer", sort_order: 2,
      tranche: 3, completed_at: null,
    });

    const q = await quote("partial_delivery");
    // One of three undelivered -> a third back.
    expect(q.refund_paise).toBe(20000);
    expect(q.reason_code).toBe("partial_delivery");
    expect(q.tier_consulted).toBe(false);
  });

  describe("learner withdrawal follows the tier", () => {
    const CASES: [string, number, number][] = [
      // tier, hours before start, expected refund on 60000
      ["flexible", 8 * 24, 60000],
      ["flexible", 3 * 24, 60000],
      ["flexible", 12, 30000],
      ["standard", 8 * 24, 60000],
      ["standard", 3 * 24, 30000],
      ["standard", 12, 0],
      ["strict", 8 * 24, 30000],
      ["strict", 3 * 24, 0],
    ];

    for (const [tier, hours, expected] of CASES) {
      it(`${tier} @ ${hours}h -> ${expected}`, async () => {
        soldUnder(tier);
        startsIn(hours);
        const q = await quote("learner_withdrawal");
        expect(q.refund_paise).toBe(expected);
        expect(q.reason_code).toBe("policy_withdrawal");
        expect(q.tier_consulted).toBe(true);
      });
    }
  });

  it("a learner no-show gets the no-show rate, not a time band", async () => {
    soldUnder("flexible");
    startsIn(30 * 24);          // far band would pay 100%
    const q = await quote("learner_no_show");
    expect(q.refund_paise).toBe(0);
  });

  it("FAILS TOWARD THE LEARNER when no policy was ever frozen", async () => {
    startsIn(1);                // no soldUnder() call
    const q = await quote("learner_withdrawal");
    expect(q.refund_paise).toBe(60000);
    expect(q.tier_consulted).toBe(false);
    expect(q.basis).toContain("most generous");
  });

  /**
   * ⚠️  MIGRATION 126. A CLASS THAT WAS TAUGHT CANNOT BE WITHDRAWN FROM.
   *
   *     The band arithmetic is `scheduled_at - now()`, which goes NEGATIVE
   *     once the class is over. Nothing tested for that, so a past class
   *     fell through every band into the last one and paid out whatever the
   *     "near" band allowed — 50% on flexible, after attending in full.
   *
   *     The seeded session is already `completed`, so these tests
   *     deliberately do NOT call startsIn() (which flips it to confirmed).
   */
  describe("a delivered class refunds nothing on withdrawal", () => {
    it("pays zero even on the most generous tier", async () => {
      soldUnder("flexible");    // near band would pay 50%
      const q = await quote("learner_withdrawal");
      expect(q.refund_paise).toBe(0);
      expect(q.refund_bps).toBe(0);
      expect(q.tier_consulted, "the tier is irrelevant once it is taught").toBe(false);
      expect(q.basis).toContain("already been taught");
    });

    it("pays zero when NO policy was frozen — the flag-off path, and the worst case", async () => {
      // Every order taken while enableRefundPolicies was off lands in the
      // "no policy agreed, most generous terms" branch, which returns 100%.
      // If this check sat after that branch instead of before it, attending
      // a class and then withdrawing would refund the full price.
      const q = await quote("learner_withdrawal");
      expect(q.refund_paise).toBe(0);
      expect(q.basis).not.toContain("most generous");
    });

    it("still refunds a NO-SHOW at the no-show rate — a different situation", async () => {
      // Only learner_withdrawal is gated. Somebody who paid and never came
      // is judged by refund_bps_no_show, whether or not the class ran.
      soldUnder("flexible");
      const q = await quote("learner_no_show");
      expect(q.reason_code).toBe("policy_withdrawal");
      expect(q.basis).not.toContain("already been taught");
    });

    it("does NOT touch the non-delivery floor", async () => {
      // A completed session should never carry these situations, but the
      // ordering must hold regardless: non-delivery is decided first and
      // pays in full. This is the check that would catch the gate being
      // moved too early in the function.
      soldUnder("strict");
      for (const situation of ["mentor_no_show", "not_held", "platform_cancelled"]) {
        const q = await quote(situation);
        expect(q.refund_paise, situation).toBe(60000);
        expect(q.reason_code, situation).toBe("non_delivery");
      }
    });

    it("does NOT touch pro-rata partial delivery", async () => {
      soldUnder("strict");
      store.rows("session_deliverables").push({
        id: "del9", session_id: SESSION, label: "Unfinished", sort_order: 9,
        tranche: 9, completed_at: null,
      });
      const q = await quote("partial_delivery");
      expect(q.refund_paise).toBe(20000);
      expect(q.reason_code).toBe("partial_delivery");
    });
  });

  /**
   * ⚠️  127 PART A — THE MOST EXPENSIVE HOLE IN THE AUDIT.
   *
   *     partial_delivery counted session_deliverables rows. Milestones are
   *     NOT declared by default, so an ordinary class has zero — and the
   *     zero branch returned the FULL amount, captioned "no milestones
   *     were declared". Teach the class, claim partial delivery, get
   *     everything back. If the payout had already released we would have
   *     paid the mentor AND refunded the learner in full.
   */
  describe("no milestones declared is not evidence that nothing was taught", () => {
    const clearMilestones = () => {
      const rows = store.rows("session_deliverables");
      rows.splice(0, rows.length);
    };

    it("a COMPLETED class with nothing declared refunds nothing", async () => {
      clearMilestones();
      const q = await quote("partial_delivery");
      expect(q.refund_paise).toBe(0);
      expect(q.basis).toContain("taught in full");
    });

    it("an UNCOMPLETED class with nothing declared still refunds in full", async () => {
      // The other direction matters just as much: this must not become a
      // way to keep money for a class that never ran.
      clearMilestones();
      startsIn(4);                    // flips status to 'confirmed'
      const q = await quote("partial_delivery");
      expect(q.refund_paise).toBe(60000);
      expect(q.basis).toContain("not delivered");
    });
  });

  /**
   * 127 PART B — a postponement is an exit right, and it now pays out.
   * `refund_required` has existed since 015 and nothing ever consumed it.
   */
  describe("the provider moved the date, so the learner leaves whole", () => {
    it("schedule_postponed refunds in full without consulting the tier", async () => {
      soldUnder("strict");            // strict would pay 0 on a withdrawal
      startsIn(2);
      const q = await quote("schedule_postponed");
      expect(q.refund_paise).toBe(60000);
      expect(q.refund_bps).toBe(10000);
      expect(q.tier_consulted).toBe(false);
    });

    /**
     * 264: the server checks a postponement really happened — the partner
     * moved the class AFTER this order was paid — before refunding it in
     * full. Without the change row the same call is a CONFLICT.
     */
    const movedAfterBooking = () => store.rows("session_schedule_changes").push({
      id: "chg-moved", session_id: SESSION, changed_by: MENTOR, kind: "reschedule",
      old_starts_at: ago(-24), new_starts_at: ago(-48), reason: "partner moved it",
      notice_hours: 24, late: false, created_at: ago(0),
    });

    it("264 — refuses 'withdraw after a reschedule' when the class was never moved", async () => {
      startsIn(48);
      const r = await rpc("respond_to_schedule_change",
        { p_session_id: SESSION, p_response: "withdrawn" }, L1);
      expect(r.error?.message).toMatch(/this class has not been moved since you booked it/);
      expect(store.rows("refunds")).toHaveLength(0);
      // Nothing changed: the seat is still held.
      expect(store.rows("session_participants")
        .find((x) => x.session_id === SESSION && x.user_id === L1)!.seat_status).toBe("confirmed");
    });

    it("withdrawing after a reschedule actually creates the refund", async () => {
      startsIn(48);
      movedAfterBooking();
      const before = store.rows("refunds").length;

      const r = await rpc("respond_to_schedule_change",
        { p_session_id: SESSION, p_response: "withdrawn" }, L1);
      const d = r.data as { refund_required: boolean; refund_paise: number; refund_id: string | null };

      expect(d.refund_required).toBe(true);
      expect(d.refund_paise, "the figure, so the UI can state it").toBe(60000);
      expect(d.refund_id).not.toBeNull();
      expect(store.rows("refunds").length).toBe(before + 1);

      const order = store.rows("payment_orders").find((o) => o.id === "o1")!;
      // Migration 139: business flow queues/reserves the refund; only the
      // signed provider webhook is allowed to advance the money ledger.
      expect(Number(order.refunded_paise)).toBe(0);
      expect(order.status).toBe("paid_held");
      const intent = store.rows("refunds").find((x) => x.id === d.refund_id)!;
      expect(intent.status).toBe("pending");
      expect(intent.gateway_submit_state).toBe("queued");
    });

    it("answering twice does not refund twice", async () => {
      startsIn(48);
      movedAfterBooking();
      await rpc("respond_to_schedule_change",
        { p_session_id: SESSION, p_response: "withdrawn" }, L1);
      const count = store.rows("refunds").length;
      const total = Number(store.rows("payment_orders").find((o) => o.id === "o1")!.refunded_paise);

      // The seat is released now, so a second call is refused on
      // participation — but if that guard ever loosens, the refund itself
      // must still be idempotent. Re-seat and try again.
      const p = store.rows("session_participants")
        .find((x) => x.session_id === SESSION && x.user_id === L1)!;
      p.seat_status = "confirmed";

      await rpc("respond_to_schedule_change",
        { p_session_id: SESSION, p_response: "withdrawn" }, L1);

      expect(store.rows("refunds").length).toBe(count);
      expect(Number(store.rows("payment_orders").find((o) => o.id === "o1")!.refunded_paise))
        .toBe(total);
    });

    it("accepting the new time refunds nothing", async () => {
      startsIn(48);
      const before = store.rows("refunds").length;
      const r = await rpc("respond_to_schedule_change",
        { p_session_id: SESSION, p_response: "accepted" }, L1);

      expect((r.data as { refund_required: boolean }).refund_required).toBe(false);
      expect(store.rows("refunds").length).toBe(before);
    });
  });

  it("freezes the policy at purchase and keeps it when the session changes", async () => {
    await rpc("set_session_refund_policy",
      { p_session_id: SESSION, p_tier: "flexible" }, MENTOR);
    await rpc("freeze_order_refund_policy", { p_order_id: "o1" });

    // The mentor now switches the session to strict.
    await rpc("set_session_refund_policy",
      { p_session_id: SESSION, p_tier: "strict" }, MENTOR);

    startsIn(12);
    const q = await quote("learner_withdrawal");
    // Flexible at 12h is 50%. Strict would be 0. The order keeps flexible.
    expect(q.refund_paise).toBe(30000);
  });

  it("freezing twice is a no-op, so a retried checkout does not raise", async () => {
    await rpc("set_session_refund_policy", { p_session_id: SESSION, p_tier: "standard" }, MENTOR);
    const first = await rpc("freeze_order_refund_policy", { p_order_id: "o1" });
    const again = await rpc("freeze_order_refund_policy", { p_order_id: "o1" });

    expect((first.data as { created: boolean }).created).toBe(true);
    expect((again.data as { created: boolean }).created).toBe(false);
    expect(store.rows("order_refund_policy")).toHaveLength(1);
  });

  it("falls back to the platform default when the mentor never chose", async () => {
    const r = await rpc("freeze_order_refund_policy", { p_order_id: "o1" });
    expect((r.data as { tier: string }).tier).toBe("standard");
  });

  it("a free session has no refund policy", async () => {
    store.rows("sessions").find((s) => s.id === SESSION)!.price_paise = 0;
    const r = await rpc("set_session_refund_policy",
      { p_session_id: SESSION, p_tier: "strict" }, MENTOR);
    expect(r.error?.message).toContain("CONFLICT");
  });

  describe("per-user override", () => {
    it("narrows what a mentor may pick, and is audited", async () => {
      const r = await rpc("admin_set_policy_override", {
        p_user_id: MENTOR, p_tiers: ["flexible"],
        p_reason: "New mentor, capped until they have a delivery record.",
      }, ADMIN);
      expect(r.error).toBeNull();

      const denied = await rpc("set_session_refund_policy",
        { p_session_id: SESSION, p_tier: "strict" }, MENTOR);
      expect(denied.error?.message).toContain("TIER_NOT_ALLOWED");

      const allowed = await rpc("set_session_refund_policy",
        { p_session_id: SESSION, p_tier: "flexible" }, MENTOR);
      expect(allowed.error).toBeNull();

      expect(store.rows("audit_log").some(
        (a) => a.action === "refund_policy.override")).toBe(true);
    });

    it("can only NARROW — a tier the platform disabled stays unavailable", async () => {
      store.rows("refund_policy_settings")[0]!.allowed_tiers = ["flexible", "standard"];
      await rpc("admin_set_policy_override", {
        p_user_id: MENTOR, p_tiers: ["flexible", "standard", "strict"],
        p_reason: "Attempting to widen beyond the platform setting.",
      }, ADMIN);

      const tiers = (await rpc("allowed_tiers_for", { p_user_id: MENTOR })).data as string[];
      expect(tiers).not.toContain("strict");
    });

    it("requires a reason", async () => {
      const r = await rpc("admin_set_policy_override",
        { p_user_id: MENTOR, p_tiers: ["flexible"], p_reason: "no" }, ADMIN);
      expect(r.error?.message).toContain("REASON_REQUIRED");
    });
  });
});

describe("flag targeting", () => {
  /**
   * ⚠️  THE MASTER SWITCH IS AN EMERGENCY STOP, so nothing beneath it may
   *     re-enable a flag it has turned off. Migration 034's evaluation order
   *     is master → user override → audience, and the FIRST step can only
   *     ever answer "off".
   *
   *     Both drivers implement this order independently — `case when not
   *     f.enabled then false` in SQL, the same first branch in the mock — so
   *     it is exactly the kind of duplicated rule that drifts.
   */
  const flag = (over: Record<string, unknown> = {}) => {
    store.rows("feature_flags").push({
      key: "enableSomething", enabled: true,
      learner_enabled: true, mentor_enabled: true, anonymous_enabled: true,
      ...over,
    } satisfies Row);
  };

  const resolve = async (uid: string | null) => {
    const r = await rpc("feature_flags_for_current_user", {}, uid);
    const rows = r.data as Array<{ key: string; enabled: boolean; source: string }>;
    return rows.find((x) => x.key === "enableSomething")!;
  };

  it("a user override CANNOT re-enable a flag the master switch turned off", async () => {
    flag({ enabled: false });
    store.rows("feature_flag_user_overrides").push(
      { flag_key: "enableSomething", user_id: L1, enabled: true, reason: "beta tester" } satisfies Row
    );

    const got = await resolve(L1);
    expect(got.enabled).toBe(false);
    // The source names WHY it is off, so an admin staring at a flag that
    // will not switch on can see which layer refused.
    expect(got.source).toBe("master_off");
  });

  it("a user override beats the audience switch while the master is on", async () => {
    flag({ learner_enabled: false });
    store.rows("feature_flag_user_overrides").push(
      { flag_key: "enableSomething", user_id: L1, enabled: true, reason: "beta tester" } satisfies Row
    );

    const got = await resolve(L1);
    expect(got.enabled).toBe(true);
    expect(got.source).toBe("user_override");
  });

  it("an override can also turn a flag OFF for one person", async () => {
    flag();
    store.rows("feature_flag_user_overrides").push(
      { flag_key: "enableSomething", user_id: L1, enabled: false, reason: "abusing it" } satisfies Row
    );

    expect((await resolve(L1)).enabled).toBe(false);
    // ...and only for that person.
    expect((await resolve(L2)).enabled).toBe(true);
  });

  it("an anonymous visitor gets the anonymous switch, not the master", async () => {
    flag({ anonymous_enabled: false });

    const got = await resolve(null);
    expect(got.enabled).toBe(false);
    expect(got.source).toBe("anonymous");
  });

  /**
   * ═════════════════════════════════════════════════════════════════════
   *  "ON FOR ONLY THE PEOPLE I LIST" — migration 125
   * ═════════════════════════════════════════════════════════════════════
   *  The half that silently did nothing before 125: master off plus a list
   *  of people to enable it for resolved to off for EVERYONE, because the
   *  master branch returned before the override was read.
   */
  describe("rollout: only the people I list", () => {
    it("turns the flag on for a listed person", async () => {
      flag({ rollout: "listed", enabled: false, learner_enabled: null, mentor_enabled: null, anonymous_enabled: null });
      store.rows("feature_flag_user_overrides").push(
        { flag_key: "enableSomething", user_id: L1, enabled: true, reason: "beta tester" } satisfies Row
      );

      const got = await resolve(L1);
      expect(got.enabled).toBe(true);
      expect(got.source).toBe("user_override");
    });

    it("leaves everyone else off, and says why", async () => {
      flag({ rollout: "listed", enabled: false, learner_enabled: true, mentor_enabled: true, anonymous_enabled: true });
      store.rows("feature_flag_user_overrides").push(
        { flag_key: "enableSomething", user_id: L1, enabled: true, reason: "beta tester" } satisfies Row
      );

      const other = await resolve(L2);
      expect(other.enabled).toBe(false);
      // ⚠️  NOT 'learner'. The audience switch says true here, and reporting
      //     it would tell an admin the learner switch had decided — when in
      //     fact the list did, by not containing this person.
      expect(other.source).toBe("not_on_list");
    });

    it("refuses an anonymous visitor, who has no identity to be on a list", async () => {
      flag({ rollout: "listed", enabled: false, anonymous_enabled: true });

      const got = await resolve(null);
      expect(got.enabled).toBe(false);
      expect(got.source).toBe("not_on_list");
    });

    it("⚠️  OFF FOR EVERYONE STILL BEATS THE LIST — this is the emergency stop", async () => {
      flag({ rollout: "none", enabled: false });
      store.rows("feature_flag_user_overrides").push(
        { flag_key: "enableSomething", user_id: L1, enabled: true, reason: "beta tester" } satisfies Row
      );

      const got = await resolve(L1);
      expect(got.enabled).toBe(false);
      expect(got.source).toBe("master_off");
    });

    it("a row with no rollout at all behaves exactly as its `enabled` did", async () => {
      // A CSV written before 125, or a database still on 124. Defaulting to
      // 'all' here would silently switch on every flag that was off.
      flag({ enabled: false, learner_enabled: null });
      expect((await resolve(L1)).enabled).toBe(false);

      store.rows("feature_flags").length = 0;
      flag({ enabled: true, learner_enabled: null });
      expect((await resolve(L1)).enabled).toBe(true);
    });

    it("setting the rollout keeps `enabled` derived, so an older raw read fails closed", async () => {
      flag({ enabled: true, rollout: "all" });
      await rpc("admin_set_flag_rollout",
        { p_key: "enableSomething", p_rollout: "listed", p_reason: "canary for five people" }, ADMIN);

      // ⚠️  THE WHOLE REASON `enabled` SURVIVES. Six DB functions gate on it
      //     directly; if 'listed' left it true they would open for EVERYONE
      //     while the console showed the feature to five people.
      const row = store.rows("feature_flags").find((f) => f.key === "enableSomething")!;
      expect(row.rollout).toBe("listed");
      expect(row.enabled).toBe(false);
    });

    it("re-saving `enabled: false` on a listed flag does not demote it to off-for-everyone", async () => {
      flag({ enabled: false, rollout: "listed" });
      await rpc("admin_set_flag",
        { p_scope: "flag", p_key: "enableSomething", p_enabled: false, p_reason: "no change intended" }, ADMIN);

      expect(store.rows("feature_flags").find((f) => f.key === "enableSomething")!.rollout).toBe("listed");
    });
  });

  describe("naming the people on the list", () => {
    const idsOf = (r: { data: unknown }) =>
      ((r.data as { resolved?: { userId: string }[] }).resolved ?? []).map((x) => x.userId);

    it("finds a person by phone number, however it is typed", async () => {
      const profile = store.rows("profiles").find((p) => p.id === L1)!;
      profile.phone = "+919876543210";
      flag();

      for (const typed of ["+91 98765 43210", "09876543210", "9876543210", "+91-98765-43210"]) {
        const r = await rpc("admin_set_flag_user_overrides", {
          p_key: "enableSomething", p_identifiers: [typed],
          p_action: "set_on", p_reason: `matching ${typed}`,
        }, ADMIN);
        expect(idsOf(r), `"${typed}" should find the same person`).toEqual([L1]);
      }
    });

    it("does not treat a short numeric username as a phone number", async () => {
      const profile = store.rows("profiles").find((p) => p.id === L1)!;
      profile.phone = "+919876543210";
      const other = store.rows("profiles").find((p) => p.id === L2)!;
      other.username = "12345";
      flag();

      const r = await rpc("admin_set_flag_user_overrides", {
        p_key: "enableSomething", p_identifiers: ["12345"],
        p_action: "set_on", p_reason: "should match the username only",
      }, ADMIN);
      expect(idsOf(r)).toEqual([L2]);
    });

    it("⚠️  REFUSES an identifier matching two people rather than picking one", async () => {
      // Granting or revoking a feature for the wrong person is bad enough;
      // the audit row naming them as if it were deliberate is worse.
      const a = store.rows("profiles").find((p) => p.id === L1)!;
      const b = store.rows("profiles").find((p) => p.id === L2)!;
      a.phone = "+919876543210";
      b.phone = "+1 555 9876543210";
      flag();

      const r = await rpc("admin_set_flag_user_overrides", {
        p_key: "enableSomething", p_identifiers: ["9876543210"],
        p_action: "set_on", p_reason: "ambiguous on purpose",
      }, ADMIN);

      expect(idsOf(r)).toEqual([]);
      expect((r.data as { ambiguous: string[] }).ambiguous).toEqual(["9876543210"]);
      expect(store.rows("feature_flag_user_overrides")).toHaveLength(0);
    });

    it("reports an identifier that matches nobody separately from an ambiguous one", async () => {
      flag();
      const r = await rpc("admin_set_flag_user_overrides", {
        p_key: "enableSomething", p_identifiers: ["nobody-by-this-name"],
        p_action: "set_on", p_reason: "typo case",
      }, ADMIN);

      const data = r.data as { unresolved: string[]; ambiguous: string[] };
      expect(data.unresolved).toEqual(["nobody-by-this-name"]);
      expect(data.ambiguous).toEqual([]);
    });
  });

  /**
   * ⚠️  THE BUG THAT MADE EVERY PAYMENT FLAG UNSWITCHABLE-ON.
   *
   *     034 backfilled the audience columns from `enabled` and made them NOT
   *     NULL DEFAULT FALSE, freezing them at whatever the master was when the
   *     migration ran. `admin_set_flag` only moves the master. So every flag
   *     that shipped OFF — enablePayments, enableEscrow, enablePayouts,
   *     enableRefunds, enableCoTeaching, all of them — had every audience
   *     stuck at false forever, and an admin turning one on got a 200, an
   *     audit row, `enabled = true` on the row, and NO CHANGE FOR ANY USER.
   *
   *     Fixed in 039: NULL means follow the master.
   */
  it("turning the master ON reaches a user when no audience is pinned", async () => {
    // Exactly the shape a payment flag ships in: off, with nothing pinned.
    flag({ enabled: false, learner_enabled: null, mentor_enabled: null, anonymous_enabled: null });

    expect((await resolve(L1)).enabled).toBe(false);

    await rpc("admin_set_flag", {
      p_scope: "flag", p_key: "enableSomething", p_enabled: true,
      p_reason: "Launching payments",
    }, ADMIN);

    const got = await resolve(L1);
    expect(got.enabled).toBe(true);
    // Reported as the master's decision, because nobody pinned the audience.
    expect(got.source).toBe("master");
  });

  it("a PINNED audience still overrides the master being switched on", async () => {
    // The other direction has to keep working: somebody deliberately holding
    // one audience back must not be undone by the fix above.
    flag({ enabled: false, learner_enabled: false, mentor_enabled: null });

    await rpc("admin_set_flag_audience", {
      p_key: "enableSomething", p_audience: "learner", p_enabled: false,
      p_reason: "Not for learners yet",
    }, ADMIN);

    await rpc("admin_set_flag", {
      p_scope: "flag", p_key: "enableSomething", p_enabled: true,
      p_reason: "Launching for mentors",
    }, ADMIN);

    expect((await resolve(L1)).enabled).toBe(false);
    expect((await resolve(MENTOR)).enabled).toBe(true);
  });

  it("an explicit set is stored as given, even when it matches the master", async () => {
    // ⚠️  The tempting "unpin when it equals the master" rule is wrong, and
    //     the test above is what caught it: pinning learners to false while
    //     the master is ALREADY false is a forward-looking instruction, and
    //     collapsing it to null erases precisely that intent.
    flag({ enabled: false, learner_enabled: null });

    await rpc("admin_set_flag_audience", {
      p_key: "enableSomething", p_audience: "learner", p_enabled: false,
      p_reason: "Hold learners back when this launches",
    }, ADMIN);

    const row = store.rows("feature_flags").find((f) => f.key === "enableSomething")!;
    expect(row.learner_enabled).toBe(false);
  });
});

describe("admin scopes", () => {
  it("a verification-only admin CANNOT release money", async () => {
    const r = await rpc("release_payout", { p_order_id: "o1", p_tranche: 1 }, VERIFIER_ONLY);
    expect(r.error?.message).toContain("SCOPE_REQUIRED");
    expect(r.error?.message).toContain("finance");
  });

  it("a verification-only admin cannot resolve a dispute", async () => {
    const raised = await rpc("raise_dispute",
      { p_session_id: SESSION, p_tranche: 2, p_reason: "The feedback was never sent." }, L1);
    const id = (raised.data as { dispute_id: string }).dispute_id;

    const r = await rpc("resolve_dispute",
      { p_dispute_id: id, p_direction: "mentor", p_reason: "Looks fine to me honestly." },
      VERIFIER_ONLY);
    expect(r.error?.message).toContain("SCOPE_REQUIRED");
  });

  it("a verification-only admin cannot resolve a recovery case or a discrepancy", async () => {
    expect((await rpc("resolve_recovery_case",
      { p_case_id: "x", p_outcome: "waived", p_note: "no reason" }, VERIFIER_ONLY))
      .error?.message).toContain("SCOPE_REQUIRED");

    expect((await rpc("resolve_discrepancy",
      { p_id: "x", p_resolution: "checked it, all fine" }, VERIFIER_ONLY))
      .error?.message).toContain("SCOPE_REQUIRED");
  });

  it("a full admin still can — nothing broke for existing admins", async () => {
    const r = await rpc("release_payout", { p_order_id: "o1", p_tranche: 1 }, ADMIN);
    expect(r.error).toBeNull();
  });

  it("a non-admin gets FORBIDDEN, not SCOPE_REQUIRED", async () => {
    // The distinction matters: one is a dead end, the other has a next step.
    const r = await rpc("release_payout", { p_order_id: "o1", p_tranche: 1 }, L1);
    expect(r.error?.message).toBe("FORBIDDEN");
  });

  it("reports the caller's own scopes", async () => {
    expect((await rpc("my_scopes", {}, VERIFIER_ONLY)).data).toEqual(["verification"]);
    expect((await rpc("my_scopes", {}, L1)).data).toEqual([]);
  });

  describe("changing scopes", () => {
    it("needs the platform scope", async () => {
      const r = await rpc("admin_set_scopes",
        { p_user_id: OUTSIDE_ADMIN, p_scopes: ["finance"], p_reason: "Trying to widen myself." },
        VERIFIER_ONLY);
      expect(r.error?.message).toContain("SCOPE_REQUIRED");
    });

    it("REFUSES self-modification", async () => {
      // An admin who drops their own `platform` scope cannot grant it
      // back. If they are the only one, the deployment is bricked.
      const r = await rpc("admin_set_scopes",
        { p_user_id: ADMIN, p_scopes: ["verification"], p_reason: "Narrowing myself by mistake." },
        ADMIN);
      expect(r.error?.message).toContain("CANNOT_SCOPE_SELF");
    });

    it("refuses an unknown scope", async () => {
      const r = await rpc("admin_set_scopes",
        { p_user_id: VERIFIER_ONLY, p_scopes: ["superuser"], p_reason: "Inventing a scope." },
        ADMIN);
      expect(r.error?.message).toContain("unknown admin scope");
    });

    it("refuses an empty scope set", async () => {
      const r = await rpc("admin_set_scopes",
        { p_user_id: VERIFIER_ONLY, p_scopes: [], p_reason: "Removing everything." }, ADMIN);
      expect(r.error?.message).toContain("at least one scope");
    });

    it("grants, audits, and takes effect immediately", async () => {
      const r = await rpc("admin_set_scopes", {
        p_user_id: VERIFIER_ONLY, p_scopes: ["verification", "finance"],
        p_reason: "Promoted to handle payouts as well.",
      }, ADMIN);
      expect(r.error).toBeNull();

      const now = await rpc("release_payout", { p_order_id: "o1", p_tranche: 1 }, VERIFIER_ONLY);
      expect(now.error).toBeNull();

      expect(store.rows("audit_log").some(
        (a) => a.action === "admin.scopes_changed")).toBe(true);
    });
  });
});

describe("payer is not always the learner", () => {
  const PARENT = "00000000-0000-0000-0000-0000000000f1";
  const CHILD2 = "00000000-0000-0000-0000-0000000000f2";

  beforeEach(() => {
    store.rows("profiles").push(
      { id: PARENT, full_name: "Meena Sharma", phone: "+919000000099", phone_verified: true },
      { id: CHILD2, full_name: "Second Child", phone: null, phone_verified: false }
    );
    // A future, joinable session with room.
    store.rows("sessions").push({
      id: "s-open", mentor_id: MENTOR, title: "CUET crash course",
      vertical_key: "cuet", price_paise: 50000, status: "confirmed",
      capacity: 10, floor_learners: 2,
      scheduled_at: new Date(Date.now() + 10 * 24 * HOUR).toISOString(),
      timezone: "Asia/Kolkata", duration_minutes: 60,
    });
  });

  it("a parent buys one seat for a child and is recorded as the payer", async () => {
    const r = await rpc("create_seat_order",
      { p_session_id: "s-open", p_beneficiaries: [L1] }, PARENT);

    expect(r.error).toBeNull();
    const order = store.rows("payment_orders").find((o) => o.id === (r.data as { order_id: string }).order_id)!;
    expect(order.payer_user_id).toBe(PARENT);
    expect(order.learner_id).toBe(L1);
    expect(store.rows("order_beneficiaries").filter((b) => b.order_id === order.id)).toHaveLength(1);
  });

  it("buys several seats at once and prices them per seat", async () => {
    const r = await rpc("create_seat_order",
      { p_session_id: "s-open", p_beneficiaries: [L1, CHILD2] }, PARENT);

    const d = r.data as { amount_paise: number; seats: number };
    expect(d.seats).toBe(2);
    expect(d.amount_paise).toBe(100000);   // 2 x 50000
    expect(store.rows("session_participants")
      .filter((p) => p.session_id === "s-open")).toHaveLength(2);
  });

  it("REFUSES a seat that is already paid for", async () => {
    await rpc("create_seat_order", { p_session_id: "s-open", p_beneficiaries: [L1] }, PARENT);
    // A different payer, same child. UNIQUE(session_id, learner_id) on
    // payment_orders never sees this pair together.
    const again = await rpc("create_seat_order",
      { p_session_id: "s-open", p_beneficiaries: [L1] }, L2);

    expect(again.error?.message).toContain("SEAT_ALREADY_PAID");
    expect(store.rows("payment_orders").filter((o) => o.session_id === "s-open")).toHaveLength(1);
  });

  it("creates NOTHING when one seat in a batch is already taken", async () => {
    await rpc("create_seat_order", { p_session_id: "s-open", p_beneficiaries: [L1] }, PARENT);
    const batch = await rpc("create_seat_order",
      { p_session_id: "s-open", p_beneficiaries: [CHILD2, L1] }, PARENT);

    expect(batch.error?.message).toContain("SEAT_ALREADY_PAID");
    // A half-created order would be a charge with only some of its seats.
    expect(store.rows("payment_orders").filter((o) => o.session_id === "s-open")).toHaveLength(1);
  });

  it("caps a batch, because seats times price is otherwise unbounded", async () => {
    const many = Array.from({ length: 11 }, (_, i) => `u-${i}`);
    const r = await rpc("create_seat_order",
      { p_session_id: "s-open", p_beneficiaries: many }, PARENT);
    expect(r.error?.message).toContain("at most 10 seats");
  });

  it("respects capacity before charging", async () => {
    store.rows("sessions").find((s) => s.id === "s-open")!.capacity = 1;
    const r = await rpc("create_seat_order",
      { p_session_id: "s-open", p_beneficiaries: [L1, CHILD2] }, PARENT);
    expect(r.error?.message).toContain("SESSION_FULL");
  });

  it("tells the learner who paid, without leaking anything else", async () => {
    await rpc("create_seat_order", { p_session_id: "s-open", p_beneficiaries: [L1] }, PARENT);
    const r = await rpc("seat_paid_by", { p_session_id: "s-open", p_user_id: L1 });

    expect(r.data).toEqual({ paid: true, paid_by_self: false, payer_name: "Meena Sharma" });
  });

  it("says paid_by_self when they paid for themselves", async () => {
    await rpc("create_seat_order", { p_session_id: "s-open", p_beneficiaries: [L1] }, L1);
    const r = await rpc("seat_paid_by", { p_session_id: "s-open", p_user_id: L1 });
    expect(r.data).toEqual({ paid: true, paid_by_self: true });
  });

  describe("a refund returns to the PAYER", () => {
    it("even when the learner is the one who asks", async () => {
      const created = await rpc("create_seat_order",
        { p_session_id: "s-open", p_beneficiaries: [L1] }, PARENT);
      const orderId = (created.data as { order_id: string }).order_id;
      store.rows("payment_orders").find((o) => o.id === orderId)!.status = "paid_held";

      // 264: at the amount the policy computes (nothing frozen ⇒ in full),
      // under the policy's code — a learner no longer picks either.
      const r = await rpc("request_refund",
        { p_order_id: orderId, p_amount_paise: 50000, p_reason: "Changed my mind",
          p_reason_code: "policy_withdrawal" }, L1);

      expect(r.error).toBeNull();
      // The gateway will only return money to the instrument it came from.
      expect(store.rows("refunds")[0]!.payee_user_id).toBe(PARENT);
    });

    it("and the payer may ask for it themselves", async () => {
      const created = await rpc("create_seat_order",
        { p_session_id: "s-open", p_beneficiaries: [L1] }, PARENT);
      const orderId = (created.data as { order_id: string }).order_id;
      store.rows("payment_orders").find((o) => o.id === orderId)!.status = "paid_held";

      const r = await rpc("request_refund_for_situation",
        { p_order_id: orderId, p_situation: "learner_withdrawal", p_reason: "Wrong session" }, PARENT);
      expect(r.error).toBeNull();
      expect((r.data as { amount_paise: number }).amount_paise).toBe(50000);
      // The seat the payer bought is given up with it.
      expect(store.rows("session_participants")
        .find((p) => p.session_id === "s-open" && p.user_id === L1)?.seat_status).toBe("released");
    });

    it("264 — but neither may name their own amount or a staff code", async () => {
      const created = await rpc("create_seat_order",
        { p_session_id: "s-open", p_beneficiaries: [L1] }, PARENT);
      const orderId = (created.data as { order_id: string }).order_id;
      store.rows("payment_orders").find((o) => o.id === orderId)!.status = "paid_held";

      const chosen = await rpc("request_refund",
        { p_order_id: orderId, p_amount_paise: 20000, p_reason: "Changed my mind",
          p_reason_code: "policy_withdrawal" }, PARENT);
      expect(chosen.error?.message).toMatch(/^CONFLICT: a learner's refund is set by the policy/);
      const discretion = await rpc("request_refund",
        { p_order_id: orderId, p_amount_paise: 50000, p_reason: "Changed my mind" }, L1);
      expect(discretion.error?.message).toMatch(/^FORBIDDEN/);
      expect(store.rows("refunds")).toHaveLength(0);
    });

    it("but a stranger may not", async () => {
      const created = await rpc("create_seat_order",
        { p_session_id: "s-open", p_beneficiaries: [L1] }, PARENT);
      const orderId = (created.data as { order_id: string }).order_id;
      store.rows("payment_orders").find((o) => o.id === orderId)!.status = "paid_held";

      const r = await rpc("request_refund",
        { p_order_id: orderId, p_amount_paise: 50000, p_reason: "Not mine" }, L3);
      expect(r.error?.message).toBe("FORBIDDEN");
    });
  });

  it("bills the invoice to the payer and records who attended", async () => {
    const created = await rpc("create_seat_order",
      { p_session_id: "s-open", p_beneficiaries: [L1] }, PARENT);
    const orderId = (created.data as { order_id: string }).order_id;
    store.rows("payment_orders").find((o) => o.id === orderId)!.status = "paid_held";

    await rpc("issue_invoice", { p_order_id: orderId });
    const invoice = store.rows("invoices").find((i) => i.order_id === orderId)!;

    expect(invoice.billed_to_user_id).toBe(PARENT);
    expect(invoice.learner_id).toBe(L1);
  });

  describe("pay-for-me links", () => {
    it("reuses a live link rather than minting a second", async () => {
      const a = await rpc("create_payment_request", { p_session_id: "s-open" }, L1);
      const b = await rpc("create_payment_request", { p_session_id: "s-open" }, L1);

      expect((a.data as { created: boolean }).created).toBe(true);
      expect((b.data as { created: boolean }).created).toBe(false);
      expect((b.data as { token: string }).token).toBe((a.data as { token: string }).token);
      // Otherwise a learner forwards two links and two relatives each pay.
      expect(store.rows("payment_requests")).toHaveLength(1);
    });

    it("shows the payer the session and the learner's NAME, and nothing else", async () => {
      const made = await rpc("create_payment_request", { p_session_id: "s-open" }, L1);
      const token = (made.data as { token: string }).token;

      const peek = (await rpc("peek_payment_request", { p_token: token })).data as Record<string, unknown>;
      expect(peek.title).toBe("CUET crash course");
      expect(peek.price_paise).toBe(50000);
      expect(peek).not.toHaveProperty("learner_email");
      expect(peek).not.toHaveProperty("learner_phone");
    });

    /**
     * ⚠️  THESE TWO TESTS USED TO ASSERT THE BUG, AND THAT IS WHY IT LIVED.
     *
     *     The first expected `status` to be `'paid'` immediately after
     *     claiming — before Razorpay had been spoken to at all. The second
     *     expected a second attempt to be refused as "already been used".
     *     Both passed, for years, and both described behaviour that told a
     *     learner their relative had paid when nobody had.
     *
     *     A test is a specification. These specified the wrong thing, so a
     *     green suite was evidence of nothing. Rewritten to the rule in 185:
     *     `claimed` is opening the payment sheet, `paid` is capture, and the
     *     two are never the same event.
     */
    it("claiming creates the order but does NOT mark it paid", async () => {
      const made = await rpc("create_payment_request", { p_session_id: "s-open" }, L1);
      const token = (made.data as { token: string }).token;

      const claimed = await rpc("claim_payment_request", { p_token: token }, PARENT);
      expect(claimed.error).toBeNull();

      const orderId = (claimed.data as { order_id: string }).order_id;
      const order = store.rows("payment_orders").find((o) => o.id === orderId)!;
      // The order is the payer's; the seat is the learner's. That much was
      // always right.
      expect(order.payer_user_id).toBe(PARENT);
      expect(order.learner_id).toBe(L1);

      const request = store.rows("payment_requests")[0]!;
      expect(request.status).toBe("claimed");
      expect(request.claimed_by).toBe(PARENT);
      // Nobody has paid anything yet, and nothing may say otherwise.
      expect(request.paid_by ?? null).toBeNull();
      expect(request.paid_at ?? null).toBeNull();
    });

    it("an abandoned attempt can be resumed onto the SAME order", async () => {
      const made = await rpc("create_payment_request", { p_session_id: "s-open" }, L1);
      const token = (made.data as { token: string }).token;

      const first = await rpc("claim_payment_request", { p_token: token }, PARENT);
      const firstOrder = (first.data as { order_id: string }).order_id;

      // The payer closed the sheet and came back. This used to answer
      // "already been used", and the unique index on (session, learner)
      // WHERE pending stopped the learner raising a replacement — so one
      // closed tab ended the feature for that person.
      const again = await rpc("claim_payment_request", { p_token: token }, PARENT);
      expect(again.error).toBeNull();
      expect((again.data as { order_id: string }).order_id).toBe(firstOrder);

      // A SECOND order for this learner and session would be a second
      // charge. Counted by predicate, not by array length — the fixture
      // seeds unrelated orders, and `toHaveLength` would have been asserting
      // the size of the fixture rather than the behaviour.
      const forThisSeat = store.rows("payment_orders")
        .filter((o) => o.session_id === "s-open" && o.learner_id === L1);
      expect(forThisSeat).toHaveLength(1);
    });

    it("a different payer resuming takes over the order, because refunds follow the money", async () => {
      const made = await rpc("create_payment_request", { p_session_id: "s-open" }, L1);
      const token = (made.data as { token: string }).token;
      const first = await rpc("claim_payment_request", { p_token: token }, PARENT);
      const orderId = (first.data as { order_id: string }).order_id;

      const other = await rpc("claim_payment_request", { p_token: token }, L2);
      expect(other.error).toBeNull();

      // Address the order by id. `payment_orders[0]` is a seeded fixture row,
      // not this one.
      const order = store.rows("payment_orders").find((o) => o.id === orderId)!;
      // Leaving payer_user_id on the relative who gave up would send the
      // refund to somebody who never paid.
      expect(order.payer_user_id).toBe(L2);
    });

    it("a PAID link cannot be claimed again", async () => {
      const made = await rpc("create_payment_request", { p_session_id: "s-open" }, L1);
      const token = (made.data as { token: string }).token;
      await rpc("claim_payment_request", { p_token: token }, PARENT);

      // Only capture makes it paid. Simulated here at the row level because
      // this suite covers the RPC layer, not the webhook; the end-to-end
      // transition is proved by `npm run probe:seat-payment`.
      store.rows("payment_requests")[0]!.status = "paid";

      const again = await rpc("claim_payment_request", { p_token: token }, L2);
      expect(again.error?.message).toContain("already been paid for");
    });

    it("refuses an expired link", async () => {
      const made = await rpc("create_payment_request", { p_session_id: "s-open" }, L1);
      store.rows("payment_requests")[0]!.expires_at = ago(1);

      const r = await rpc("claim_payment_request",
        { p_token: (made.data as { token: string }).token }, PARENT);
      expect(r.error?.message).toContain("INVITE_EXPIRED");
    });

    it("refuses to ask for payment on a seat already paid for", async () => {
      await rpc("create_seat_order", { p_session_id: "s-open", p_beneficiaries: [L1] }, PARENT);
      const r = await rpc("create_payment_request", { p_session_id: "s-open" }, L1);
      expect(r.error?.message).toContain("SEAT_ALREADY_PAID");
    });
  });
});

describe("account recovery", () => {
  const LOST = "00000000-0000-0000-0000-0000000000e9";
  const PHONE = "+919000000123";
  const hash = (c: string) => `hashed:${PHONE}:${c}`;

  beforeEach(() => {
    store.rows("profiles").push(
      { id: LOST, full_name: "Locked Out", email: "old@example.com",
        phone: PHONE, phone_verified: true }
    );
    store.rows("role_memberships").push(
      { user_id: LOST, role: "learner", status: "active" }
    );
  });

  describe("the phone route reveals nothing", () => {
    it("answers identically for a number that IS on an account", async () => {
      const r = await rpc("begin_phone_recovery",
        { p_phone: PHONE, p_code_hash: hash("111111") });
      expect(r.error).toBeNull();
      expect(r.data).toEqual({ started: true, channel: "phone" });
    });

    it("answers identically for a number that is NOT", async () => {
      const r = await rpc("begin_phone_recovery",
        { p_phone: "+910000000000", p_code_hash: hash("111111") });
      // Byte-identical to the case above. Any difference makes this a
      // phone-number-to-account oracle.
      expect(r.error).toBeNull();
      expect(r.data).toEqual({ started: true, channel: "phone" });
    });

    it("answers identically when the rate limit is hit", async () => {
      for (let i = 0; i < 3; i++) {
        await rpc("begin_phone_recovery", { p_phone: PHONE, p_code_hash: hash("1") });
      }
      const r = await rpc("begin_phone_recovery", { p_phone: PHONE, p_code_hash: hash("2") });
      expect(r.data).toEqual({ started: true, channel: "phone" });
      // Capped at 3 in 24 hours; the fourth created nothing.
      expect(store.rows("account_recovery_requests")
        .filter((x) => x.user_id === LOST)).toHaveLength(3);
    });

    it("an unverified phone is not recoverable", async () => {
      store.rows("profiles").find((p) => p.id === LOST)!.phone_verified = false;
      await rpc("begin_phone_recovery", { p_phone: PHONE, p_code_hash: hash("1") });
      expect(store.rows("account_recovery_requests")).toHaveLength(0);
    });
  });

  it("completes on the right code and returns the account", async () => {
    await rpc("begin_phone_recovery", { p_phone: PHONE, p_code_hash: hash("424242") });
    const r = await rpc("complete_phone_recovery",
      { p_phone: PHONE, p_code_hash: hash("424242") });

    expect(r.error).toBeNull();
    expect((r.data as { user_id: string }).user_id).toBe(LOST);
  });

  it("caps guessing at 5 attempts", async () => {
    await rpc("begin_phone_recovery", { p_phone: PHONE, p_code_hash: hash("424242") });
    for (let i = 0; i < 5; i++) {
      const wrong = await rpc("complete_phone_recovery",
        { p_phone: PHONE, p_code_hash: hash(`0000${i}`) });
      // 272: returned, not raised, so the attempt is counted in Postgres too.
      expect(wrong.data).toMatchObject({ ok: false, code: "OTP_INCORRECT" });
    }
    // A six-digit code is a million possibilities: seconds of brute force
    // against an unbounded endpoint.
    const sixth = await rpc("complete_phone_recovery",
      { p_phone: PHONE, p_code_hash: hash("424242") });
    expect(sixth.data).toMatchObject({ ok: false, code: "OTP_TOO_MANY_ATTEMPTS" });
    // …and the request is expired, so the next try finds nothing to complete.
    expect(store.rows("account_recovery_requests")[0]?.status).toBe("expired");
    const seventh = await rpc("complete_phone_recovery",
      { p_phone: PHONE, p_code_hash: hash("424242") });
    expect(seventh.error?.message).toContain("OTP_NOT_FOUND");
  });

  it("never stores the code itself", async () => {
    await rpc("begin_phone_recovery", { p_phone: PHONE, p_code_hash: hash("424242") });
    const row = store.rows("account_recovery_requests")[0]!;
    expect(String(row.code_hash)).not.toContain("424242".padStart(6, "0").slice(-6) + "|");
    expect(row.code_hash).toBe(hash("424242"));
  });

  describe("the admin route", () => {
    const OK_EVIDENCE = "Matched the name and DOB on the uploaded BPSC result document.";

    it("needs the platform scope, not merely admin", async () => {
      const r = await rpc("admin_recover_account",
        { p_user_id: LOST, p_new_email: "new@example.com", p_evidence: OK_EVIDENCE },
        VERIFIER_ONLY);
      expect(r.error?.message).toContain("SCOPE_REQUIRED");
    });

    it("refuses without real evidence", async () => {
      const r = await rpc("admin_recover_account",
        { p_user_id: LOST, p_new_email: "new@example.com", p_evidence: "verified" }, ADMIN);
      expect(r.error?.message).toContain("REASON_REQUIRED");
    });

    it("REFUSES to recover an admin account", async () => {
      // Handing an admin to a new email on one person's say-so is a
      // complete takeover, and it is the shape social engineering takes.
      const r = await rpc("admin_recover_account",
        { p_user_id: OUTSIDE_ADMIN, p_new_email: "attacker@example.com",
          p_evidence: OK_EVIDENCE }, ADMIN);
      expect(r.error?.message).toContain("FORBIDDEN");
    });

    it("refuses self-recovery", async () => {
      const r = await rpc("admin_recover_account",
        { p_user_id: ADMIN, p_new_email: "me@example.com", p_evidence: OK_EVIDENCE }, ADMIN);
      expect(r.error?.message).toContain("CANNOT_RECOVER_SELF");
    });

    it("records the approver and the evidence, and audits it", async () => {
      const r = await rpc("admin_recover_account",
        { p_user_id: LOST, p_new_email: "New@Example.COM ", p_evidence: OK_EVIDENCE }, ADMIN);

      expect(r.error).toBeNull();
      const row = store.rows("account_recovery_requests")[0]!;
      expect(row.approved_by).toBe(ADMIN);
      expect(row.evidence).toBe(OK_EVIDENCE);
      expect(row.new_email).toBe("new@example.com");   // normalised
      expect(store.rows("audit_log").some(
        (a) => a.action === "recovery.admin_approved")).toBe(true);
    });
  });
});

describe("following a mentor", () => {
  it("follows a verified mentor and counts them", async () => {
    const r = await rpc("follow_mentor", { p_mentor_id: MENTOR }, L1);
    expect(r.error).toBeNull();
    expect(followerCount(MENTOR)).toBe(1);
  });

  it("is idempotent", async () => {
    await rpc("follow_mentor", { p_mentor_id: MENTOR }, L1);
    await rpc("follow_mentor", { p_mentor_id: MENTOR }, L1);
    expect(store.rows("mentor_follows")).toHaveLength(1);
  });

  it("refuses an UNVERIFIED mentor", async () => {
    // Following a pending applicant would promise notifications that can
    // never arrive.
    const r = await rpc("follow_mentor", { p_mentor_id: L2 }, L1);
    expect(r.error?.message).toContain("NOT_FOUND");
  });

  it("refuses self-follow", async () => {
    const r = await rpc("follow_mentor", { p_mentor_id: MENTOR }, MENTOR);
    expect(r.error?.message).toContain("cannot follow yourself");
  });

  it("refuses across a block, and drops them from the notify list", async () => {
    store.rows("user_blocks").push({ blocker_id: L1, blocked_id: MENTOR });
    const r = await rpc("follow_mentor", { p_mentor_id: MENTOR }, L1);
    expect(r.error?.message).toContain("BLOCKED");
  });

  it("excludes a follower who blocks the mentor later", async () => {
    await rpc("follow_mentor", { p_mentor_id: MENTOR }, L1);
    expect(followerCount(MENTOR)).toBe(1);

    store.rows("user_blocks").push({ blocker_id: L1, blocked_id: MENTOR });
    // The row survives, but they are not told anything.
    expect(followerCount(MENTOR)).toBe(0);
  });

  it("unfollows", async () => {
    await rpc("follow_mentor", { p_mentor_id: MENTOR }, L1);
    await rpc("unfollow_mentor", { p_mentor_id: MENTOR }, L1);
    expect(followerCount(MENTOR)).toBe(0);
  });
});

describe("learner progress (F46)", () => {
  it("separates completed from upcoming and counts milestones", async () => {
    const r = await rpc("learner_progress", { p_user_id: L1 }, L1);
    const d = r.data as {
      completed: { id: string; milestones_total: number; milestones_done: number }[];
      upcoming: unknown[]; verticals: string[]; attended_count: number;
    };

    expect(d.completed).toHaveLength(1);
    expect(d.completed[0]!.id).toBe(SESSION);
    expect(d.completed[0]!.milestones_total).toBe(2);
    expect(d.completed[0]!.milestones_done).toBe(2);
    expect(d.attended_count).toBe(1);
  });

  it("is private to the learner", async () => {
    const r = await rpc("learner_progress", { p_user_id: L1 }, L2);
    expect(r.error?.message).toBe("FORBIDDEN");
  });

  it("an admin may read it", async () => {
    const r = await rpc("learner_progress", { p_user_id: L1 }, ADMIN);
    expect(r.error).toBeNull();
  });

  it("suggests more of a vertical they have finished something in", async () => {
    store.rows("sessions").push({
      id: "s-next", mentor_id: MENTOR, title: "BPSC mains deep dive",
      vertical_key: "bpsc", price_paise: 50000, status: "confirmed", capacity: 10,
      scheduled_at: new Date(Date.now() + 5 * 24 * HOUR).toISOString(),
      timezone: "Asia/Kolkata",
    });

    const r = await rpc("suggested_next", { p_user_id: L1 }, L1);
    expect((r.data as { id: string }[]).map((s) => s.id)).toContain("s-next");
  });

  it("does not suggest a session they are already in", async () => {
    const r = await rpc("suggested_next", { p_user_id: L1 }, L1);
    expect((r.data as { id: string }[]).map((s) => s.id)).not.toContain(SESSION);
  });

  it("suggests nothing in a vertical they have never finished", async () => {
    store.rows("sessions").push({
      id: "s-other", mentor_id: MENTOR, title: "Unrelated", vertical_key: "cuet",
      price_paise: 1000, status: "confirmed", capacity: 10,
      scheduled_at: new Date(Date.now() + 5 * 24 * HOUR).toISOString(),
    });
    const r = await rpc("suggested_next", { p_user_id: L1 }, L1);
    expect((r.data as { id: string }[]).map((s) => s.id)).not.toContain("s-other");
  });
});

describe("credentials, plural", () => {
  beforeEach(() => {
    store.rows("mentor_credentials").push({
      id: "cred-bpsc", user_id: MENTOR, domain: "bpsc",
      verified_title: "BPSC 2024 Mains Qualifier", evidence_class: "document",
      approved_at: ago(500),
    });
  });

  it("gates publishing PER DOMAIN", async () => {
    expect((await rpc("assert_can_publish_in", { p_domain: "bpsc" }, MENTOR)).error).toBeNull();

    const wrong = await rpc("assert_can_publish_in", { p_domain: "cuet" }, MENTOR);
    expect(wrong.error?.message).toContain("NOT_VERIFIED_IN_DOMAIN");
    // A BPSC credential must not vouch for a CUET session — that is the
    // exact trust claim verification exists to protect.
  });

  it("lets a mentor hold several, each with its own title", async () => {
    store.rows("mentor_credentials").push({
      id: "cred-cuet", user_id: MENTOR, domain: "cuet",
      verified_title: "CUET 2023 — 99.2 percentile", evidence_class: "document",
      approved_at: ago(100),
    });

    const creds = (await rpc("credentials_of", { p_user_id: MENTOR })).data as
      { domain: string; verified_title: string }[];
    expect(creds.map((c) => c.domain).sort()).toEqual(["bpsc", "cuet"]);
    expect((await rpc("assert_can_publish_in", { p_domain: "cuet" }, MENTOR)).error).toBeNull();
  });

  it("`general` is open to any active mentor, with no credential", async () => {
    // This is what makes "anyone can teach any topic" real rather than
    // decorative: an open track that needs no domain claim.
    expect((await rpc("assert_can_publish_in", { p_domain: "general" }, MENTOR)).error).toBeNull();
  });

  it("refuses `general` to somebody who is not a mentor at all", async () => {
    const r = await rpc("assert_can_publish_in", { p_domain: "general" }, L1);
    expect(r.error?.message).toContain("VERIFICATION_REQUIRED");
  });

  it("approval writes a credential, and re-approval does not rewrite it", async () => {
    // 298: this ordinary approval fixture represents the user after the
    // existing phone-verification journey. The approval rule is not being
    // tested here; it must not accidentally make credential coverage fail.
    store.rows("profiles").find((p) => p.id === L2)!.phone_verified = true;
    store.rows("verification_submissions").push({
      id: "sub-1", user_id: L2, claimed_title: "CUET 2024 Topper",
      vertical_key: "cuet", status: "pending", service_status: "student",
      exam: "cuet", stage: "final",
    });
    store.rows("mentor_profiles").push({ user_id: L2, verified_title: null });
    store.rows("role_memberships").push({ user_id: L2, role: "mentor", status: "pending" });

    await rpc("admin_review_verification",
      { p_submission_id: "sub-1", p_decision: "approve" }, ADMIN);

    const creds = store.rows("mentor_credentials").filter((c) => c.user_id === L2);
    expect(creds).toHaveLength(1);
    expect(creds[0]!.domain).toBe("cuet");
    expect(creds[0]!.verified_title).toBe("CUET 2024 Topper");
  });
});

describe("topics — anyone can teach or learn anything", () => {
  it("normalises spellings to one topic", async () => {
    const a = await rpc("upsert_topic", { p_label: "Answer Writing" }, L1);
    const b = await rpc("upsert_topic", { p_label: "  answer   writing  " }, L2);
    expect(a.data).toBe("answer-writing");
    expect(b.data).toBe("answer-writing");
    // Otherwise the vocabulary fragments and the typeahead is useless.
    expect(store.rows("topics").filter((t) => t.slug === "answer-writing")).toHaveLength(1);
  });

  it("lets anyone invent a topic that has no vertical at all", async () => {
    const r = await rpc("upsert_topic", { p_label: "Pointers in C" }, L1);
    expect(r.error).toBeNull();
    expect(r.data).toBe("pointers-in-c");
    // No admin, no flag, no gate. That is the point.
  });

  it("refuses something too short to be a topic", async () => {
    expect((await rpc("upsert_topic", { p_label: "a" }, L1)).error?.message)
      .toContain("VALIDATION_FAILED");
    expect((await rpc("upsert_topic", { p_label: "   " }, L1)).error?.message)
      .toContain("VALIDATION_FAILED");
  });

  it("sets topics as a full replacement", async () => {
    await rpc("set_my_topics", { p_role: "learner", p_labels: ["Essays", "Maths"] }, L1);
    await rpc("set_my_topics", { p_role: "learner", p_labels: ["Maths", "Physics"] }, L1);

    const mine = store.rows("learner_topics").filter((t) => t.user_id === L1)
      .map((t) => t.topic_slug).sort();
    expect(mine).toEqual(["maths", "physics"]);
  });

  it("keeps mentor and learner topics separate for the same person", async () => {
    await rpc("set_my_topics", { p_role: "mentor", p_labels: ["Answer writing"] }, MENTOR);
    await rpc("set_my_topics", { p_role: "learner", p_labels: ["Exam anxiety"] }, MENTOR);

    expect(store.rows("mentor_topics").filter((t) => t.user_id === MENTOR)).toHaveLength(1);
    expect(store.rows("learner_topics").filter((t) => t.user_id === MENTOR)).toHaveLength(1);
    // One human, two roles — the identity model, applied to topics.
  });

  it("skips blanks rather than refusing the whole list", async () => {
    const r = await rpc("set_my_topics",
      { p_role: "learner", p_labels: ["Essays", "", "   ", "Maths"] }, L1);
    expect(r.error).toBeNull();
    expect((r.data as { topics: string[] }).topics).toEqual(["essays", "maths"]);
  });

  it("dedupes within one save", async () => {
    const r = await rpc("set_my_topics",
      { p_role: "learner", p_labels: ["Essays", "essays", "ESSAYS"] }, L1);
    expect((r.data as { topics: string[] }).topics).toEqual(["essays"]);
  });

  it("caps the list", async () => {
    const many = Array.from({ length: 21 }, (_, i) => `topic ${i}`);
    const r = await rpc("set_my_topics", { p_role: "learner", p_labels: many }, L1);
    expect(r.error?.message).toContain("at most 20");
  });

  it("only the mentor may tag their own session", async () => {
    const r = await rpc("set_session_topics",
      { p_session_id: SESSION, p_labels: ["Answer writing"] }, L1);
    expect(r.error?.message).toContain("FORBIDDEN");

    const ok2 = await rpc("set_session_topics",
      { p_session_id: SESSION, p_labels: ["Answer writing"] }, MENTOR);
    expect(ok2.error).toBeNull();
  });

  it("ranks prefix matches above substring matches", async () => {
    await rpc("upsert_topic", { p_label: "Answer writing" }, L1);
    await rpc("upsert_topic", { p_label: "Exam answer structure" }, L1);

    const hits = (await rpc("search_topics", { p_query: "ans" })).data as { slug: string }[];
    expect(hits[0]!.slug).toBe("answer-writing");
  });

  it("counts usage across all three kinds of holder", async () => {
    await rpc("set_my_topics", { p_role: "mentor", p_labels: ["Shared"] }, MENTOR);
    await rpc("set_my_topics", { p_role: "learner", p_labels: ["Shared"] }, L1);
    await rpc("set_session_topics", { p_session_id: SESSION, p_labels: ["Shared"] }, MENTOR);

    expect(store.rows("topics").find((t) => t.slug === "shared")!.usage_count).toBe(3);
  });

  describe("admin tidying", () => {
    it("merges duplicates and repoints every reference", async () => {
      await rpc("set_my_topics", { p_role: "learner", p_labels: ["Ans writing"] }, L1);
      await rpc("upsert_topic", { p_label: "Answer writing" }, L2);

      const r = await rpc("admin_merge_topic",
        { p_from: "ans-writing", p_into: "answer-writing", p_reason: "Same thing" }, ADMIN);
      expect(r.error).toBeNull();

      expect(store.rows("learner_topics").find((t) => t.user_id === L1)!.topic_slug)
        .toBe("answer-writing");
      // Merged, not deleted: an old link should still resolve.
      const old = store.rows("topics").find((t) => t.slug === "ans-writing")!;
      expect(old.status).toBe("merged");
      expect(old.merged_into).toBe("answer-writing");
    });

    it("an old spelling keeps working after a merge", async () => {
      await rpc("upsert_topic", { p_label: "Answer writing" }, L1);
      await rpc("upsert_topic", { p_label: "Ans writing" }, L1);
      await rpc("admin_merge_topic",
        { p_from: "ans-writing", p_into: "answer-writing", p_reason: "Same thing" }, ADMIN);

      const again = await rpc("upsert_topic", { p_label: "Ans writing" }, L2);
      expect(again.data).toBe("answer-writing");
    });

    it("a blocked topic cannot be re-created", async () => {
      await rpc("upsert_topic", { p_label: "Something abusive" }, L1);
      await rpc("admin_block_topic",
        { p_slug: "something-abusive", p_reason: "Abusive wording" }, ADMIN);

      const r = await rpc("upsert_topic", { p_label: "Something abusive" }, L2);
      expect(r.error?.message).toContain("TOPIC_NOT_ALLOWED");
    });

    it("merging and blocking need the platform scope", async () => {
      await rpc("upsert_topic", { p_label: "Anything" }, L1);
      expect((await rpc("admin_block_topic",
        { p_slug: "anything", p_reason: "no reason" }, VERIFIER_ONLY))
        .error?.message).toContain("SCOPE_REQUIRED");
    });
  });
});

describe("F21 — non-delivery actually refunds", () => {
  it("refunds every held order when the mentor does not show", async () => {
    store.rows("sessions").find((s) => s.id === SESSION)!.status = "mentor_no_show";

    const r = await rpc("auto_refund_session", { p_session_id: SESSION });
    const d = r.data as { refunded: number; total_paise: number };

    // Two held orders on this session, ₹600 each.
    expect(d.refunded).toBe(2);
    expect(d.total_paise).toBe(120000);
    expect(store.rows("refunds").filter((r) => r.status === "pending")).toHaveLength(2);
    expect(store.rows("payment_orders").filter((o) => o.status === "paid_held")).toHaveLength(2);
  });

  it("records the reason as non_delivery, not a policy decision", async () => {
    store.rows("sessions").find((s) => s.id === SESSION)!.status = "not_held";
    await rpc("auto_refund_session", { p_session_id: SESSION });

    for (const refund of store.rows("refunds")) {
      expect(refund.reason_code).toBe("non_delivery");
    }
  });

  it("refunds in full even on the STRICTEST tier", async () => {
    soldUnder("strict");
    startsIn(1);   // strict pays 0 on a learner withdrawal at this point
    store.rows("sessions").find((s) => s.id === SESSION)!.status = "mentor_no_show";

    await rpc("auto_refund_session", { p_session_id: SESSION });
    const o1 = store.rows("payment_orders").find((o) => o.id === "o1")!;
    expect(o1.refunded_paise).toBe(0);
    expect(store.rows("refunds").find((r) => r.order_id === "o1")?.amount_paise).toBe(60000);
  });

  it("moves automatic-refund money only after provider submission and the signed webhook", async () => {
    store.rows("sessions").find((s) => s.id === SESSION)!.status = "mentor_no_show";
    await rpc("auto_refund_session", { p_session_id: SESSION });
    const refund = store.rows("refunds").find((r) => r.order_id === "o1")!;

    await rpc("record_refund_gateway_result", {
      p_refund_id: refund.id, p_gateway_refund_id: "rfnd_auto1",
      p_success: true, p_error: null,
    }, null);
    expect(store.rows("payment_orders").find((o) => o.id === "o1")!.refunded_paise).toBe(0);

    const processed = await rpc("record_payment_event", {
      p_external_event_id: "refund.processed:rfnd_auto1",
      p_gateway_order_id: "gw_1", p_event_type: "refund.processed",
      p_amount_paise: 60000, p_signature_valid: true,
      p_payload: { payload: { refund: { entity: { id: "rfnd_auto1" } } } },
    });
    expect(processed.error).toBeNull();
    expect(store.rows("payment_orders").find((o) => o.id === "o1")!.refunded_paise).toBe(60000);
    expect(refund.status).toBe("processed");
    expect(refund.gateway_submit_state).toBe("completed");
  });

  it("does NOTHING to a session that was delivered", async () => {
    // Seeded status is `completed`.
    const r = await rpc("auto_refund_session", { p_session_id: SESSION });
    expect((r.data as { refunded: number }).refunded).toBe(0);
    expect(store.rows("refunds")).toHaveLength(0);
  });

  it("is idempotent — a second sweep refunds nothing more", async () => {
    store.rows("sessions").find((s) => s.id === SESSION)!.status = "mentor_no_show";
    await rpc("auto_refund_session", { p_session_id: SESSION });
    const after = await rpc("auto_refund_session", { p_session_id: SESSION });

    expect((after.data as { refunded: number }).refunded).toBe(0);
    expect(store.rows("refunds")).toHaveLength(2);
  });

  it("the sweep detects AND refunds in one pass", async () => {
    // A confirmed session, past its grace window, mentor never joined,
    // and a learner who did attend.
    store.rows("sessions").push({
      id: "s-noshow", mentor_id: MENTOR, title: "Abandoned", vertical_key: "bpsc",
      price_paise: 60000, status: "confirmed", capacity: 10,
      scheduled_at: ago(2), mentor_joined_at: null, timezone: "Asia/Kolkata",
    });
    store.rows("session_participants").push({
      session_id: "s-noshow", user_id: L1, seat_status: "confirmed", attended: true,
    });
    store.rows("payment_orders").push({
      id: "o-noshow", session_id: "s-noshow", learner_id: L1, payer_user_id: L1,
      mentor_id: MENTOR, amount_paise: 60000, mentor_amount_paise: 60000,
      platform_fee_paise: 0, status: "paid_held", refunded_paise: 0,
      gateway_order_id: "gw_ns", created_at: ago(300),
    });

    const r = await rpc("detect_session_outcomes", { p_grace_minutes: 15 });
    const d = r.data as { mentor_no_show: number; orders_refunded: number };

    expect(d.mentor_no_show).toBe(1);
    // The line that was missing before 027: detecting non-delivery and
    // not refunding it is the gap between a policy and a product.
    expect(d.orders_refunded).toBe(1);
    expect(store.rows("payment_orders").find((o) => o.id === "o-noshow")!.status)
      .toBe("paid_held");
    expect(store.rows("refunds").some((x) => x.order_id === "o-noshow" && x.status === "pending"))
      .toBe(true);
  });
});

describe("G3 — deletion while money is in flight", () => {
  it("is QUEUED, never refused, when money is held", async () => {
    const r = await rpc("request_deletion", {}, L1);
    const d = r.data as { accepted: boolean; status: string; blockers: { kind: string }[] };

    // The distinction the whole feature rests on.
    expect(d.accepted).toBe(true);
    expect(d.status).toBe("blocked");
    expect(d.blockers.map((b) => b.kind)).toContain("held_payment");
  });

  it("says what is blocking it in terms a person can read", async () => {
    const r = await rpc("request_deletion", {}, L1);
    const blockers = (r.data as { blockers: { detail: string }[] }).blockers;

    // "FINANCIAL_OBLIGATION" is not actionable. A rupee amount and a
    // session title are.
    expect(blockers[0]!.detail).toMatch(/₹/);
    expect(blockers[0]!.detail).toMatch(/BPSC intensive/);
  });

  it("is READY when nothing is outstanding", async () => {
    const r = await rpc("request_deletion", {}, L3);   // party to nothing
    const d = r.data as { status: string; blockers: unknown[] };
    expect(d.status).toBe("ready");
    expect(d.blockers).toEqual([]);
  });

  it("blocks a mentor with a session still to run", async () => {
    store.rows("sessions").push({
      id: "s-future", mentor_id: MENTOR, title: "Next week", vertical_key: "bpsc",
      status: "confirmed", price_paise: 0, capacity: 10,
      scheduled_at: new Date(Date.now() + 7 * 24 * HOUR).toISOString(),
    });

    const r = await rpc("request_deletion", {}, MENTOR);
    const kinds = (r.data as { blockers: { kind: string }[] }).blockers.map((b) => b.kind);
    expect(kinds).toContain("upcoming_session");
  });

  it("blocks a mentor with an open recovery case", async () => {
    store.rows("recovery_cases").push({
      id: "rc-1", mentor_id: MENTOR, chargeback_id: "cb", amount_paise: 5000,
      status: "open", exposure_paise: 5000, created_at: ago(10),
    });

    const r = await rpc("request_deletion", {}, MENTOR);
    const kinds = (r.data as { blockers: { kind: string }[] }).blockers.map((b) => b.kind);
    expect(kinds).toContain("recovery_case");
  });

  it("moves to ready once the obligation clears", async () => {
    await rpc("request_deletion", {}, L1);
    expect(store.rows("deletion_requests")[0]!.status).toBe("blocked");

    // The session runs and the money is released.
    for (const o of store.rows("payment_orders")) o.status = "released";

    const swept = await rpc("process_deletion_queue");
    expect((swept.data as { ready: number }).ready).toBe(1);
    expect(store.rows("deletion_requests")[0]!.status).toBe("ready");
  });

  it("asking twice does not queue two deletions", async () => {
    await rpc("request_deletion", {}, L1);
    await rpc("request_deletion", {}, L1);
    expect(store.rows("deletion_requests").filter((d) => d.user_id === L1)).toHaveLength(1);
  });
});

describe("G2 — the annual earnings statement", () => {
  const FY = (() => {
    // 266: a payout's year is read on the Indian calendar (UTC+05:30).
    const d = new Date(Date.now() - 48 * 3_600_000 + 330 * 60_000);
    const y = d.getUTCFullYear();
    return d.getUTCMonth() >= 3
      ? `${y}-${String(y + 1).slice(2)}`
      : `${y - 1}-${String(y).slice(2)}`;
  })();

  beforeEach(() => {
    store.rows("payouts").push({
      id: "po-1", mentor_id: MENTOR, session_id: SESSION, order_id: "o1",
      amount_paise: 60000, tds_paise: 6000, net_paise: 54000,
      tranche: 1, status: "paid", paid_at: ago(48), created_at: ago(72),
    });
    store.rows("tds_ledger").push({
      id: "tl-1", mentor_id: MENTOR, payout_id: "po-1", financial_year: FY,
      gross_paise: 60000, tds_paise: 6000, section: "194J", rate_bps: 1000,
      cumulative_gross_paise: 60000,
    });
    // UPDATE the singleton the base seed already created. Pushing a
    // second row leaves `rows("tax_identity")[0]` pointing at the first,
    // so the statement reads a TAN of null and the test lies about why.
    Object.assign(store.rows("tax_identity")[0]!, {
      legal_name: "MentorPool Pvt Ltd", tan: "BLRM12345A",
    });
  });

  it("reports gross, fee, TDS and net", async () => {
    const r = await rpc("earnings_statement",
      { p_mentor_id: MENTOR, p_financial_year: FY }, MENTOR);
    const d = r.data as { gross_paise: number; tds_paise: number; net_paise: number; tan: string };

    expect(d.gross_paise).toBe(60000);
    expect(d.tds_paise).toBe(6000);
    expect(d.net_paise).toBe(54000);
    expect(d.tan).toBe("BLRM12345A");
  });

  it("RAISES rather than rendering when it disagrees with the ledger", async () => {
    // A statement that quietly disagrees is worse than none: somebody
    // files a return on it.
    store.rows("tds_ledger")[0]!.tds_paise = 999;

    const r = await rpc("earnings_statement",
      { p_mentor_id: MENTOR, p_financial_year: FY }, MENTOR);
    expect(r.error?.message).toContain("does not match the ledger");
  });

  it("is readable by the mentor and by finance, and nobody else", async () => {
    expect((await rpc("earnings_statement",
      { p_mentor_id: MENTOR, p_financial_year: FY }, MENTOR)).error).toBeNull();
    expect((await rpc("earnings_statement",
      { p_mentor_id: MENTOR, p_financial_year: FY }, ADMIN)).error).toBeNull();

    expect((await rpc("earnings_statement",
      { p_mentor_id: MENTOR, p_financial_year: FY }, L1)).error?.message).toBe("FORBIDDEN");

    // Being an admin is not enough. Somebody's earnings are finance data,
    // and a verification reviewer has no business reading them.
    expect((await rpc("earnings_statement",
      { p_mentor_id: MENTOR, p_financial_year: FY }, VERIFIER_ONLY)).error?.message)
      .toBe("FORBIDDEN");
  });
});

describe("reconciliation", () => {
  const TODAY = new Date().toISOString().slice(0, 10);

  // ⚠️  V17 FIX: 075_gateway_webhook_and_reconciliation_hardening.sql
  //     correctly scopes phantom-order detection to orders CREATED that
  //     same UTC day — the provider's report is daily, so comparing it
  //     against every historical held order would flag a false phantom for
  //     every older payment. That fix is right; this file's shared seed
  //     predates it and creates o1/o2 300 days in the past, so no
  //     phantom-order case here could ever fire post-fix. Only the fixture
  //     needed updating, not the production logic.
  beforeEach(() => {
    for (const id of ["o1", "o2"]) {
      const order = store.rows("payment_orders").find((o) => o.id === id);
      if (order) order.created_at = new Date().toISOString();
    }
  });

  /** Their ledger, agreeing with ours. */
  const clean = () => [
    { gateway_order_id: "gw_1", status: "captured", amount_paise: 60000, refunded_paise: 0 },
    { gateway_order_id: "gw_2", status: "captured", amount_paise: 60000, refunded_paise: 0 },
  ];

  it("reports a clean run when both ledgers agree", async () => {
    const r = await rpc("run_reconciliation",
      { p_run_date: TODAY, p_gateway: "mock", p_rows: clean() });

    const d = r.data as { matched: number; discrepancies: number; status: string };
    expect(d.matched).toBe(2);
    expect(d.discrepancies).toBe(0);
    expect(d.status).toBe("clean");
  });

  it("distinguishes all four discrepancy classes", async () => {
    store.rows("payment_orders").find((o) => o.id === "o2")!.status = "created";

    const r = await rpc("run_reconciliation", {
      p_run_date: TODAY, p_gateway: "mock",
      p_rows: [
        // amount_mismatch on o1
        { gateway_order_id: "gw_1", status: "captured", amount_paise: 59000, refunded_paise: 0 },
        // missed_webhook on o2 — they captured, we still say created
        { gateway_order_id: "gw_2", status: "captured", amount_paise: 60000, refunded_paise: 0 },
        // missed_webhook: an order we have never heard of
        { gateway_order_id: "gw_unknown", status: "captured", amount_paise: 10000, refunded_paise: 0 },
      ],
    });

    expect((r.data as { discrepancies: number }).discrepancies).toBe(3);
    const kinds = store.rows("reconciliation_discrepancies").map((d) => d.kind).sort();
    expect(kinds).toEqual(["amount_mismatch", "missed_webhook", "missed_webhook"]);
  });

  it("raises phantom_order for something we think settled and they have not", async () => {
    const r = await rpc("run_reconciliation",
      { p_run_date: TODAY, p_gateway: "mock", p_rows: [clean()[0]] });

    expect((r.data as { discrepancies: number }).discrepancies).toBe(1);
    expect(store.rows("reconciliation_discrepancies")[0]!.kind).toBe("phantom_order");
  });

  it("raises unrecorded_refund when they refunded more than we know about", async () => {
    const r = await rpc("run_reconciliation", {
      p_run_date: TODAY, p_gateway: "mock",
      p_rows: [
        { gateway_order_id: "gw_1", status: "refunded", amount_paise: 60000, refunded_paise: 60000 },
        clean()[1],
      ],
    });

    expect((r.data as { discrepancies: number }).discrepancies).toBe(1);
    expect(store.rows("reconciliation_discrepancies")[0]!.kind).toBe("unrecorded_refund");
  });

  it("NEVER MUTATES MONEY STATE — the whole point of the job", async () => {
    const snapshot = (table: string) => JSON.stringify(store.rows(table));
    const before = {
      orders: snapshot("payment_orders"),
      payouts: snapshot("payouts"),
      refunds: snapshot("refunds"),
      invoices: snapshot("invoices"),
    };

    await rpc("run_reconciliation", {
      p_run_date: TODAY, p_gateway: "mock",
      p_rows: [
        { gateway_order_id: "gw_1", status: "refunded", amount_paise: 59000, refunded_paise: 60000 },
        { gateway_order_id: "gw_nope", status: "captured", amount_paise: 1, refunded_paise: 0 },
      ],
    });

    expect(snapshot("payment_orders")).toBe(before.orders);
    expect(snapshot("payouts")).toBe(before.payouts);
    expect(snapshot("refunds")).toBe(before.refunds);
    expect(snapshot("invoices")).toBe(before.invoices);
  });

  it("is idempotent per day — re-running regenerates rather than piles up", async () => {
    const rows = [clean()[0]!];
    await rpc("run_reconciliation", { p_run_date: TODAY, p_gateway: "mock", p_rows: rows });
    await rpc("run_reconciliation", { p_run_date: TODAY, p_gateway: "mock", p_rows: rows });

    expect(store.rows("reconciliation_runs")).toHaveLength(1);
    expect(store.rows("reconciliation_discrepancies")).toHaveLength(1);
  });

  it("escalates anything unresolved past 48 hours", async () => {
    await rpc("run_reconciliation",
      { p_run_date: TODAY, p_gateway: "mock", p_rows: [clean()[0]!] });
    store.rows("reconciliation_discrepancies")[0]!.created_at = ago(72);

    const r = await rpc("escalate_stale_discrepancies", { p_hours: 48 });
    expect((r.data as { escalated: number }).escalated).toBe(1);
    expect(store.rows("reconciliation_discrepancies")[0]!.status).toBe("escalated");
  });

  it("requires a reason to resolve one, and records who did it", async () => {
    await rpc("run_reconciliation",
      { p_run_date: TODAY, p_gateway: "mock", p_rows: [clean()[0]!] });
    const id = String(store.rows("reconciliation_discrepancies")[0]!.id);

    const bare = await rpc("resolve_discrepancy", { p_id: id, p_resolution: "ok" }, ADMIN);
    expect(bare.error?.message).toContain("REASON_REQUIRED");

    const good = await rpc("resolve_discrepancy",
      { p_id: id, p_resolution: "Checked at the aggregator; it was a test order." }, ADMIN);
    expect(good.error).toBeNull();
    expect(store.rows("reconciliation_discrepancies")[0]!.resolved_by).toBe(ADMIN);
  });
});
