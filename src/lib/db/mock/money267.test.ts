import { beforeEach, describe, expect, it } from "vitest";
import { callRpc } from "./rpc";
import { MockStore, type Row } from "./store";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  267 ON THE MOCK DRIVER — the same outcomes as the migration's proofs
 * ═══════════════════════════════════════════════════════════════════════
 *  What this shows: the offline driver agrees with migration 267 about every
 *  outcome below. What it cannot: locks, triggers and grants on real
 *  Postgres — that is `pglite/money267.test.ts`, as the real roles.
 *
 *    1  a lapsed hold is not a seat (create_payment_order, the capture)
 *    2  the remaining stages pay whoever teaches them
 *    3/8  offers close with their pool: expiry, cancellation, a direct accept
 *    5  the platform refund row can be changed
 *    6  a refund with no payment id is parked, listed, and requeued
 *    7  the same payment twice moves nothing; a second payment goes back
 */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const at = (ms: number) => new Date(Date.now() + ms).toISOString();

const PARTNER = "00000000-0000-4000-8000-0000000267a1";
const PARTNER_B = "00000000-0000-4000-8000-0000000267a2";
const MEMBER = "00000000-0000-4000-8000-0000000267c1";
const STRANGER = "00000000-0000-4000-8000-0000000267c2";
const ADMIN = "00000000-0000-4000-8000-0000000267f1";
const CLASS = "11111111-1111-4111-8111-000000026701";
const POOL = "22222222-2222-4222-8222-000000026701";

let store: MockStore;
const rpc = (name: string, params: Record<string, unknown>, uid: string | null, serviceRole = false) =>
  callRpc(store, name, params, uid, { serviceRole });

const capture = (eventId: string, gatewayOrderId: string, paymentId: string, type = "payment.captured", amount = 10000) =>
  rpc("record_payment_event", {
    p_external_event_id: eventId, p_gateway_order_id: gatewayOrderId, p_event_type: type,
    p_amount_paise: amount, p_signature_valid: true,
    p_payload: { payload: { payment: { entity: { id: paymentId } } } },
  }, null, true);

function session(id: string, extra: Row = {}): Row {
  return {
    id, mentor_id: PARTNER, title: "267 class", vertical_key: "bpsc", price_paise: 10000,
    mode: "video", language: "en", scheduled_at: at(7 * DAY), duration_minutes: 60,
    timezone: "Asia/Kolkata", floor_learners: 1, capacity: 1, status: "scheduled",
    engagement_kind: "class", ...extra,
  };
}

const seat = (sessionId: string, userId: string) =>
  store.rows("session_participants").find((p) => p.session_id === sessionId && p.user_id === userId);
const orderOf = (sessionId: string, userId: string) =>
  store.rows("payment_orders").find((o) => o.session_id === sessionId && o.learner_id === userId);

beforeEach(() => {
  store = new MockStore(false, true);
  store.rows("profiles").push(
    { id: PARTNER, full_name: "Anita Partner" }, { id: PARTNER_B, full_name: "Dev Partner" },
    { id: MEMBER, full_name: "Priya Member" }, { id: STRANGER, full_name: "Sam Stranger" },
    { id: ADMIN, full_name: "Finance Staff" },
  );
  store.rows("role_memberships").push(
    { user_id: PARTNER, role: "mentor", status: "active" }, { user_id: PARTNER_B, role: "mentor", status: "active" },
    { user_id: MEMBER, role: "learner", status: "active" }, { user_id: STRANGER, role: "learner", status: "active" },
    { user_id: ADMIN, role: "admin", status: "active" },
  );
  store.rows("admin_profiles").push({ user_id: ADMIN, scopes: ["finance"] });
});

// ── 1 ────────────────────────────────────────────────────────────────────
describe("267 (1) — a lapsed hold is not a seat", () => {
  beforeEach(() => {
    store.rows("sessions").push(session(CLASS));
    store.rows("session_participants").push({
      session_id: CLASS, user_id: MEMBER, seat_status: "reserved", reserved_until: at(-60_000), attended: false,
    });
  });

  it("takes a lapsed place again while it is free, and the member pays", async () => {
    const r = await rpc("create_payment_order", { p_session_id: CLASS }, MEMBER);
    expect(r.error).toBeNull();
    expect((r.data as { seat_retaken?: boolean }).seat_retaken).toBe(true);
    expect(Date.parse(String(seat(CLASS, MEMBER)!.reserved_until))).toBeGreaterThan(Date.now());
    expect(store.rows("audit_log").some((a) => a.action === "seat.hold_retaken")).toBe(true);
  });

  it("refuses the member by name once a stranger has the place, and changes nothing", async () => {
    const first = await rpc("create_payment_order", { p_session_id: CLASS }, MEMBER);
    expect(first.error).toBeNull();
    seat(CLASS, MEMBER)!.reserved_until = at(-60_000);

    const stranger = await rpc("create_payment_order", { p_session_id: CLASS }, STRANGER);
    expect(stranger.error).toBeNull();

    const again = await rpc("create_payment_order", { p_session_id: CLASS }, MEMBER);
    expect(again.error?.message).toMatch(/^SEAT_HOLD_LAPSED: the place kept for you lapsed at .+ UTC and the class has filled since$/);
    expect(seat(CLASS, STRANGER)!.seat_status).toBe("reserved");
    expect(orderOf(CLASS, MEMBER)!.status).toBe("created");
  });

  it("records a late capture on a place a stranger bought, and seats nobody twice", async () => {
    await rpc("create_payment_order", { p_session_id: CLASS }, MEMBER);
    seat(CLASS, MEMBER)!.reserved_until = at(-60_000);
    await rpc("create_payment_order", { p_session_id: CLASS }, STRANGER);
    const order = orderOf(CLASS, MEMBER)!;
    order.gateway_order_id = "order_267m";

    const r = await capture("evt_267_m", "order_267m", "pay_267m");
    expect(r.error).toBeNull();
    expect(order.status).toBe("paid_held");
    expect(order.unseated_at).toBeTruthy();
    expect(seat(CLASS, MEMBER)!.seat_status).toBe("reserved");
    expect(store.rows("session_participants").filter((p) => p.session_id === CLASS && p.seat_status === "confirmed")).toHaveLength(0);
    expect(store.rows("audit_log").some((a) => a.action === "seat.hold_lapsed_at_capture")).toBe(true);
  });

  it("confirms a lapsed hold at capture when nobody took the place", async () => {
    await rpc("create_payment_order", { p_session_id: CLASS }, MEMBER);
    seat(CLASS, MEMBER)!.reserved_until = at(-60_000);
    orderOf(CLASS, MEMBER)!.gateway_order_id = "order_267x";
    await capture("evt_267_x", "order_267x", "pay_267x");
    expect(seat(CLASS, MEMBER)!.seat_status).toBe("confirmed");
    expect(orderOf(CLASS, MEMBER)!.unseated_at ?? null).toBeNull();
  });

  it("captures a successful retry after a declined attempt", async () => {
    await rpc("create_payment_order", { p_session_id: CLASS }, MEMBER);
    const order = orderOf(CLASS, MEMBER)!;
    order.gateway_order_id = "order_267w";
    await capture("evt_267_wf", "order_267w", "pay_267wf", "payment.failed");
    expect(order.status).toBe("failed");
    expect(seat(CLASS, MEMBER)!.seat_status).toBe("released");

    const retry = await rpc("create_payment_order", { p_session_id: CLASS }, MEMBER);
    expect((retry.data as { order_id: string }).order_id).toBe(order.id);
    expect(seat(CLASS, MEMBER)!.seat_status).toBe("reserved");

    await capture("evt_267_wc", "order_267w", "pay_267wc");
    expect(order.status).toBe("paid_held");
    expect(seat(CLASS, MEMBER)!.seat_status).toBe("confirmed");
  });

  it("does not re-seat a released learner past a full class's capacity", async () => {
    const FULL = "11111111-1111-4111-8111-000000026702";
    store.rows("sessions").push(session(FULL, { capacity: 8 }));
    for (let i = 0; i < 8; i++) {
      store.rows("session_participants").push({ session_id: FULL, user_id: `crowd-${i}`, seat_status: "confirmed" });
    }
    store.rows("session_participants").push({ session_id: FULL, user_id: STRANGER, seat_status: "released" });
    store.rows("payment_orders").push({
      id: "o-267-full", session_id: FULL, learner_id: STRANGER, payer_user_id: STRANGER, mentor_id: PARTNER,
      gateway_order_id: "order_267y", amount_paise: 10000, platform_fee_paise: 0, mentor_amount_paise: 10000,
      status: "attempted", refunded_paise: 0,
    });
    const r = await capture("evt_267_y", "order_267y", "pay_267y");
    expect(r.error).toBeNull();
    const order = store.rows("payment_orders").find((o) => o.id === "o-267-full")!;
    expect(order.status).toBe("paid_held");
    expect(order.unseated_at).toBeTruthy();
    expect(seat(FULL, STRANGER)!.seat_status).toBe("released");
  });
});

// ── 2 ────────────────────────────────────────────────────────────────────
describe("267 (2) — the remaining stages pay whoever teaches them", () => {
  it("pays stage 1 to A, then stages 2 and 3 to B after the handover, and never more than was paid", async () => {
    store.rows("sessions").push(session(CLASS, {
      price_paise: 30001, capacity: 5, status: "completed",
      scheduled_at: at(-3 * HOUR), completed_at: at(-2 * HOUR),
    }));
    for (const tranche of [1, 2, 3]) {
      store.rows("session_deliverables").push({
        id: `d-267-${tranche}`, session_id: CLASS, label: `Stage ${tranche}`, sort_order: tranche - 1,
        tranche, completed_at: null,
      });
    }
    store.rows("payout_accounts").push(
      { user_id: PARTNER, gateway_account_ref: "acc_267a", kyc_status: "verified" },
      { user_id: PARTNER_B, gateway_account_ref: "acc_267b", kyc_status: "verified" },
    );
    store.rows("payment_orders").push({
      id: "o-267-stages", session_id: CLASS, learner_id: MEMBER, payer_user_id: MEMBER, mentor_id: PARTNER,
      gateway_order_id: "order_267t", gateway_payment_id: "pay_267t",
      amount_paise: 30001, platform_fee_paise: 0, mentor_amount_paise: 30001, status: "paid_held", refunded_paise: 0,
    });
    const release = (tranche: number) => rpc("release_split_payout", { p_order_id: "o-267-stages", p_tranche: tranche }, ADMIN);

    const one = await release(1);
    expect(one.error).toBeNull();
    expect((one.data as { mentor_id: string }).mentor_id).toBe(PARTNER);

    // The class changes hands after a stage was released.
    store.rows("sessions").find((s) => s.id === CLASS)!.mentor_id = PARTNER_B;

    const two = await release(2);
    expect((two.data as { mentor_id: string; amount_paise: number })).toMatchObject({ mentor_id: PARTNER_B, amount_paise: 10000 });
    expect((await release(2)).error?.message).toMatch(/^TRANCHE_ALREADY_RELEASED/);
    const three = await release(3);
    expect((three.data as { mentor_id: string; amount_paise: number })).toMatchObject({ mentor_id: PARTNER_B, amount_paise: 10001 });

    const payouts = store.rows("payouts").filter((p) => p.order_id === "o-267-stages");
    const payee = (tranche: number) => payouts.find((p) => Number(p.tranche) === tranche)!.mentor_id;
    expect([payee(1), payee(2), payee(3)]).toEqual([PARTNER, PARTNER_B, PARTNER_B]);
    expect(payouts.reduce((s, p) => s + Number(p.amount_paise), 0)).toBe(30001);
    expect(store.rows("payment_orders").find((o) => o.id === "o-267-stages")!.status).toBe("released");
    expect(store.rows("audit_log").filter((a) => a.action === "payout.released"
      && (a.metadata as { payee_follows_class?: boolean }).payee_follows_class === true)).toHaveLength(2);
  });
});

// ── 3 and 8 ──────────────────────────────────────────────────────────────
describe("267 (3, 8) — offers close with their pool", () => {
  beforeEach(() => {
    store.rows("mentor_profiles").push(
      { user_id: PARTNER, verified_title: "267 qualifier" }, { user_id: PARTNER_B, verified_title: "267 qualifier" },
    );
    store.rows("mentor_credentials").push(
      { id: "c1", user_id: PARTNER, domain: "bpsc", verified_title: "267 qualifier", revoked_at: null },
      { id: "c2", user_id: PARTNER_B, domain: "bpsc", verified_title: "267 qualifier", revoked_at: null },
    );
    store.rows("campaigns").push({
      id: POOL, originator_id: MEMBER, title: "267 pool", vertical_key: "bpsc", description: "Teach us.",
      per_learner_paise: 10000, viability_paise: 10000, floor_learners: 1, status: "open_to_mentors",
      mentor_id: null, mentor_outline: null, expires_at: at(30 * DAY), created_at: at(-DAY), visibility: "public",
    });
    store.rows("campaign_members").push({ campaign_id: POOL, user_id: MEMBER, invited_by: null, invite_depth: 0, joined_at: at(-DAY) });
    store.rows("campaign_partner_offers").push(
      { id: "off-1", campaign_id: POOL, partner_id: PARTNER, outline: "Week 1 basics, week 2 drills.", status: "open", created_at: at(-HOUR) },
      { id: "off-2", campaign_id: POOL, partner_id: PARTNER_B, outline: "Two parts, then a mock.", status: "open", created_at: at(-HOUR) },
    );
  });

  const offer = (id: string) => store.rows("campaign_partner_offers").find((o) => o.id === id)!;

  it("closes every open offer when the sweep expires the pool, audited once", async () => {
    const r = await rpc("set_campaign_status_if", { p_campaign_id: POOL, p_expected_from: "open_to_mentors", p_to: "expired" }, null, true);
    expect(r.data).toBe("expired");
    expect([offer("off-1").status, offer("off-2").status]).toEqual(["closed", "closed"]);
    await rpc("set_campaign_status_if", { p_campaign_id: POOL, p_expected_from: "open_to_mentors", p_to: "expired" }, null, true);
    expect(store.rows("audit_log").filter((a) => a.action === "campaign.offers_closed")).toHaveLength(1);

    const view = (await rpc("pool_partner_view", { p_campaign_id: POOL }, PARTNER)).data as { myOffer: unknown };
    expect(view.myOffer).toBeNull();
  });

  it("closes the other offers inside a direct accept, with the creator's choice off (item 8)", async () => {
    const r = await rpc("mentor_accept_campaign", { p_campaign_id: POOL, p_outline: "Part 1, part 2, a mock." }, PARTNER_B);
    expect(r.error).toBeNull();
    expect(offer("off-1").status).toBe("closed");
    const view = (await rpc("pool_partner_view", { p_campaign_id: POOL }, PARTNER)).data as { myOffer: unknown };
    expect(view.myOffer).toBeNull();
    expect(store.rows("audit_log").some((a) => a.action === "campaign.offers_closed"
      && (a.metadata as { reason?: string }).reason === "pool_taken")).toBe(true);
  });
});

// ── 5 ────────────────────────────────────────────────────────────────────
describe("267 (5) — the platform refund row: set, change, restore", () => {
  it("keeps one platform row through three writes", async () => {
    const set = (canInitiate: boolean, rail: string | null, reason: string) => rpc("set_refund_grant", {
      p_scope: "platform", p_subject_id: null, p_can_initiate: canInitiate, p_can_set_policy: false,
      p_allowed_tiers: null, p_default_rail: rail, p_learner_choice: null, p_reason: reason,
    }, ADMIN);
    const a = await set(true, "cash", "267 probe: set the platform row");
    const b = await set(false, "credit", "267 probe: change the platform row");
    const c = await set(true, null, "267 probe: restore the platform row");
    expect(a.error).toBeNull();
    expect(b.data).toBe(a.data);
    expect(c.data).toBe(a.data);
    const rows = store.rows("refund_grants").filter((g) => g.scope === "platform");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ can_initiate: true, default_refund_rail: null });
  });
});

// ── 6 ────────────────────────────────────────────────────────────────────
describe("267 (6) — no refund is stranded for want of a payment id", () => {
  beforeEach(() => {
    store.rows("payment_orders").push({
      id: "o-267-r1", session_id: null, learner_id: MEMBER, payer_user_id: MEMBER, mentor_id: PARTNER,
      gateway_order_id: "order_267r1", gateway_payment_id: null, amount_paise: 50000, platform_fee_paise: 0,
      mentor_amount_paise: 50000, status: "paid_held", refunded_paise: 0,
    });
    store.rows("refunds").push({
      id: "f-267-1", order_id: "o-267-r1", amount_paise: 20000, reason: "an owed refund", status: "pending",
      reason_code: "admin_discretion", gateway_refund_id: null, gateway_submit_state: "retry_due",
      gateway_submit_attempts: 2, gateway_submit_max_attempts: 5, next_gateway_submit_at: at(-60_000),
      created_at: at(-HOUR),
    });
  });

  it("parks it reserved and without an attempt, lists it for finance, and leaves it out of the sweep", async () => {
    const parked = await rpc("park_refund_awaiting_payment_reference", { p_refund_id: "f-267-1" }, null, true);
    expect(parked.data).toMatchObject({ parked: true, changed: true, state: "awaiting_payment_id" });
    const refund = store.rows("refunds").find((f) => f.id === "f-267-1")!;
    expect(refund).toMatchObject({ status: "pending", gateway_submit_attempts: 2, next_gateway_submit_at: null });
    expect((await rpc("park_refund_awaiting_payment_reference", { p_refund_id: "f-267-1" }, null, true)).data)
      .toMatchObject({ changed: false });
    expect(store.rows("audit_log").filter((a) => a.action === "refund.awaiting_payment_reference")).toHaveLength(1);

    expect((await rpc("park_refund_awaiting_payment_reference", { p_refund_id: "f-267-1" }, null)).error?.message)
      .toBe("FORBIDDEN");

    const listed = (await rpc("finance_refunds_needing_attention", {}, ADMIN)).data as { refund_id: string; kind: string }[];
    expect(listed).toEqual([expect.objectContaining({ refund_id: "f-267-1", kind: "awaiting_payment_id" })]);
    expect((await rpc("finance_refunds_needing_attention", {}, STRANGER)).error?.message).toMatch(/^FORBIDDEN/);

    const claimed = (await rpc("claim_refunds_due_for_submission", { p_limit: 50 }, null, true)).data as { refund_id: string }[];
    expect(claimed.map((c) => c.refund_id)).not.toContain("f-267-1");
  });

  it("puts it back in the queue when the order's payment id arrives", async () => {
    await rpc("park_refund_awaiting_payment_reference", { p_refund_id: "f-267-1" }, null, true);
    await capture("evt_267_r1", "order_267r1", "pay_267r1", "payment.captured", 50000);
    const refund = store.rows("refunds").find((f) => f.id === "f-267-1")!;
    expect(refund.gateway_submit_state).toBe("queued");
    const claimed = (await rpc("claim_refunds_due_for_submission", { p_limit: 50 }, null, true)).data as
      { refund_id: string; gateway_payment_id: string }[];
    expect(claimed.find((c) => c.refund_id === "f-267-1")?.gateway_payment_id).toBe("pay_267r1");
  });
});

// ── 7 ────────────────────────────────────────────────────────────────────
describe("267 (7) — the same payment twice moves nothing; a second payment goes back", () => {
  beforeEach(() => {
    store.rows("sessions").push(session(CLASS, { capacity: 5 }));
    store.rows("session_participants").push({ session_id: CLASS, user_id: MEMBER, seat_status: "reserved", reserved_until: at(10 * 60_000) });
    store.rows("payment_orders").push({
      id: "o-267-twice", session_id: CLASS, learner_id: MEMBER, payer_user_id: MEMBER, mentor_id: PARTNER,
      gateway_order_id: "order_267d", gateway_payment_id: null, amount_paise: 10000, platform_fee_paise: 0,
      mentor_amount_paise: 10000, status: "attempted", refunded_paise: 0,
    });
  });
  const order = () => store.rows("payment_orders").find((o) => o.id === "o-267-twice")!;

  it("answers the same payment under a new event id as a duplicate that moved nothing", async () => {
    await capture("evt_267_d1", "order_267d", "pay_267d1");
    const again = await capture("evt_267_d2", "order_267d", "pay_267d1", "order.paid");
    expect(again.data).toMatchObject({ duplicate: true, moved_money: false });
    expect(store.rows("refunds")).toHaveLength(0);
  });

  it("records a second charge, refunds it against itself once, and leaves the order's books alone", async () => {
    await capture("evt_267_d1", "order_267d", "pay_267d1");
    const second = await capture("evt_267_d3", "order_267d", "pay_267d2");
    expect(second.data).toMatchObject({ duplicate: false, moved_money: true, second_capture: true });
    const refundId = (second.data as { refund_id: string }).refund_id;
    const refund = store.rows("refunds").find((f) => f.id === refundId)!;
    expect(refund).toMatchObject({ reason_code: "duplicate_charge", gateway_payment_id: "pay_267d2",
                                   amount_paise: 10000, intent_key: "second_capture:pay_267d2", status: "pending" });
    expect(order()).toMatchObject({ gateway_payment_id: "pay_267d1", refunded_paise: 0, status: "paid_held" });
    expect(store.rows("audit_log").some((a) => a.action === "payment.second_capture")).toBe(true);

    expect((await capture("evt_267_d4", "order_267d", "pay_267d2", "order.paid")).data).toMatchObject({ duplicate: true });
    expect(store.rows("refunds")).toHaveLength(1);

    const listed = (await rpc("finance_refunds_needing_attention", {}, ADMIN)).data as { refund_id: string; kind: string }[];
    expect(listed).toEqual([expect.objectContaining({ refund_id: refundId, kind: "second_capture" })]);

    refund.next_gateway_submit_at = at(-60_000);
    const claimed = (await rpc("claim_refunds_due_for_submission", { p_limit: 50 }, null, true)).data as
      { refund_id: string; gateway_payment_id: string }[];
    expect(claimed.find((c) => c.refund_id === refundId)?.gateway_payment_id).toBe("pay_267d2");

    await rpc("record_refund_gateway_result", { p_refund_id: refundId, p_gateway_refund_id: "rfnd_267d", p_success: true }, null, true);
    const processed = await rpc("record_payment_event", {
      p_external_event_id: "evt_267_d5", p_gateway_order_id: null, p_event_type: "refund.processed",
      p_amount_paise: 10000, p_signature_valid: true,
      p_payload: { payload: { refund: { entity: { id: "rfnd_267d", payment_id: "pay_267d2" } } } },
    }, null, true);
    expect(processed.error).toBeNull();
    expect(refund.status).toBe("processed");
    expect(order()).toMatchObject({ refunded_paise: 0, status: "paid_held" });

    // The order's own refund is still whole.
    const own = await rpc("request_refund", {
      p_order_id: "o-267-twice", p_amount_paise: 10000, p_reason: "Staff refund of the order itself", p_reason_code: "admin_discretion",
    }, ADMIN);
    expect(own.error).toBeNull();
  });
});
