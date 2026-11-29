/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE WHOLE BUSINESS, IN ONE TEST
 * ═══════════════════════════════════════════════════════════════════════
 *  `cucumber.cjs` names exactly one thing worth automating end to end:
 *
 *      "one end-to-end paid pooled session"
 *
 *  It also explains why the 145 `@spec` scenarios should NOT get step
 *  definitions — they are a specification, and most of their value is in
 *  being readable. So this is that one journey, and it is deliberately a
 *  vitest test rather than a cucumber feature:
 *
 *  ⚠️  THE CUCUMBER HARNESS CANNOT RUN THIS TODAY. tests/support/env.ts
 *      THROWS AT IMPORT without real Supabase credentials, because it
 *      provisions actors through the Admin API and toggles flags. That is
 *      correct for an integration suite and it means every cucumber
 *      scenario is blocked on a QA project existing.
 *
 *      Driving the same journey through the CSV-backed MockStore runs
 *      TODAY, in CI, on every commit.
 *
 *  ⚠️  WHAT THIS PROVES, AND WHAT IT CANNOT.
 *
 *      PROVES: the money arithmetic, the state machine, the ORDER of the
 *      checks, and that each step's precondition is really enforced. Every
 *      figure below is asserted, not eyeballed.
 *
 *      CANNOT: RLS, triggers, or check constraints. The mock has no row
 *      security and does not fire the audit trigger. So "a learner cannot
 *      see another learner's order" is NOT tested here and must not be
 *      claimed from a green run. That still needs real Postgres.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { beforeEach, describe, expect, it } from "vitest";
import { callRpc } from "./mock/rpc";
import { MockStore, type Row } from "./mock/store";

const MENTOR = "00000000-0000-0000-0000-00000000jm01";
const L1 = "00000000-0000-0000-0000-00000000jl01";
const L2 = "00000000-0000-0000-0000-00000000jl02";
const L3 = "00000000-0000-0000-0000-00000000jl03";
const ADMIN = "00000000-0000-0000-0000-00000000ja01";
const CAMPAIGN = "22222222-2222-4222-8222-00000000jc01";

const HOUR = 3600_000;
const DAY = 24 * HOUR;
const at = (ms: number) => new Date(Date.now() + ms).toISOString();

/** ₹999 a seat. Integer paise throughout — rule 1. */
const SEAT_PAISE = 99900;

let store: MockStore;
const rpc = (name: string, params: Record<string, unknown> = {}, uid: string | null = null) =>
  callRpc(store, name, params, uid);

/** Flags need `rollout` as well as `enabled` since 125, or they read as off. */
function turnOn(...keys: string[]): void {
  for (const key of keys) {
    const existing = store.rows("feature_flags").find((f) => f.key === key);
    if (existing) { existing.enabled = true; existing.rollout = "all"; continue; }
    store.rows("feature_flags").push({
      key, enabled: true, rollout: "all", description: `journey: ${key}`,
      label: key, category: "money", risk_level: "high", lifecycle: "active",
      is_guardrail: false, is_connected: true,
      learner_enabled: null, mentor_enabled: null, anonymous_enabled: null,
    } satisfies Row);
  }
}

beforeEach(() => {
  store = new MockStore();
  const push = (t: string, rows: Row[]) => store.rows(t).push(...rows);

  push("profiles", [
    { id: MENTOR, full_name: "Anita Qualifier", email: "anita@example.com" },
    { id: L1, full_name: "Ravi Learner", email: "ravi@example.com" },
    { id: L2, full_name: "Priya Sharma", email: "priya@example.com" },
    { id: L3, full_name: "Sunil Kumar", email: "sunil@example.com" },
    { id: ADMIN, full_name: "Staff Admin", email: "admin@staff.local", is_internal: true },
  ]);
  push("role_memberships", [
    { user_id: MENTOR, role: "mentor", status: "active" },
    { user_id: L1, role: "learner", status: "active" },
    { user_id: L2, role: "learner", status: "active" },
    { user_id: L3, role: "learner", status: "active" },
    { user_id: ADMIN, role: "admin", status: "active" },
  ]);
  push("admin_profiles", [{ user_id: ADMIN, scopes: ["finance", "platform", "safety"] }]);
  push("mentor_profiles", [
    { user_id: MENTOR, verified_title: "BPSC 2024 Mains Qualifier", domain: "bpsc",
      sessions_completed: 0, learners_taught: 0, abandonment_flags: 0 },
  ]);
  push("mentor_credentials", [
    { id: "cred-j", user_id: MENTOR, domain: "bpsc",
      verified_title: "BPSC 2024 Mains Qualifier", evidence_class: "document",
      approved_at: at(-100 * DAY) },
  ]);
  // The gateway must believe it can pay them, or release_payout refuses.
  push("payout_accounts", [
    { user_id: MENTOR, kyc_status: "verified", account_ref: "acc_mock_anita" },
  ]);

  // ── The pool. Three learners gathered, floor of 3, open to mentors. ──
  push("campaigns", [
    {
      id: CAMPAIGN, title: "BPSC Mains — answer writing", vertical_key: "bpsc",
      description: "Three of us want this and nobody is teaching it.",
      // ⚠️  `originator_id`, the real column (010). This fixture said
      //     `created_by`, which no table has — so the pool had NO creator, and
      //     265's "nobody teaches a pool they are in" could not have been
      //     exercised by this arc at all.
      originator_id: L1, status: "open_to_mentors", mentor_id: null,
      floor_learners: 3, viability_paise: SEAT_PAISE * 3,
      /**
       * ⚠️  THE PRICE LIVES HERE, NOT ON `mentor_accept_campaign`.
       *
       *     `confirm_campaign_session` reads `per_learner_paise` off the
       *     campaign; the accept RPC takes no price argument at all. I
       *     first passed `p_price_paise` on accept, which was silently
       *     ignored — so the session was created FREE, seats were
       *     confirmed rather than reserved, and `create_payment_order`
       *     correctly refused with "this session is free". The whole paid
       *     arc collapsed into a free one and only the arithmetic
       *     assertions caught it.
       *
       *     That ordering is also the product rule: a pool agrees its own
       *     price before a partner sees it, so the partner accepts a known
       *     number rather than naming one.
       */
      per_learner_paise: SEAT_PAISE,
      expires_at: at(10 * DAY), created_at: at(-2 * DAY), updated_at: at(-2 * DAY),
    },
  ]);
  push("campaign_members", [
    { campaign_id: CAMPAIGN, user_id: L1, invited_by: null, invite_depth: 0, joined_at: at(-2 * DAY) },
    { campaign_id: CAMPAIGN, user_id: L2, invited_by: L1, invite_depth: 1, joined_at: at(-2 * DAY) },
    { campaign_id: CAMPAIGN, user_id: L3, invited_by: L2, invite_depth: 2, joined_at: at(-1 * DAY) },
  ]);

  turnOn("enablePayments", "enableEscrow", "enablePayouts", "enableRefunds",
         "enableConsumerPooling", "enableStudentCampaigns");
});

/** Every RPC error carries a stable code; the message is prose. */
async function codeOf(name: string, params: Record<string, unknown>, uid: string | null) {
  const r = await rpc(name, params, uid);
  return r.error?.message ?? (r.data ? "OK" : "OK");
}

describe("a paid pooled session, end to end", () => {
  it("runs the whole arc and every figure adds up", async () => {
    // ── 1. THE MOAT: the group existed before the mentor. ─────────────
    expect(store.rows("campaign_members").filter((m) => m.campaign_id === CAMPAIGN))
      .toHaveLength(3);

    // ── 2. A verified partner accepts the pool. ───────────────────────
    let r = await rpc("mentor_accept_campaign", {
      p_campaign_id: CAMPAIGN,
      p_outline: "1. Structure 2. Timed drill 3. Written feedback",
    }, MENTOR);
    expect(r.error, "mentor accepting the campaign").toBeFalsy();
    expect(store.rows("campaigns").find((c) => c.id === CAMPAIGN)!.status)
      .toBe("mentor_accepted");

    // ── 3. Accepting is not scheduling. The session is a second step. ──
    r = await rpc("confirm_campaign_session", {
      p_campaign_id: CAMPAIGN,
      p_scheduled_at: at(3 * DAY),
      p_duration_minutes: 90,
      p_timezone: "Asia/Kolkata",
    }, MENTOR);
    expect(r.error, "confirming the session").toBeFalsy();

    const session = store.rows("sessions").find((s) => s.campaign_id === CAMPAIGN)!;
    expect(session, "a session now exists for the campaign").toBeTruthy();
    expect(Number(session.price_paise)).toBe(SEAT_PAISE);
    // The pool's members were carried across as seats — nobody re-joins.
    expect(store.rows("session_participants").filter((p) => p.session_id === session.id).length)
      .toBeGreaterThanOrEqual(3);

    // ── 4. Each learner pays. Money is held, not taken. ───────────────
    const orders: Record<string, string> = {};
    for (const who of [L1, L2, L3]) {
      const pay = await rpc("create_payment_order", { p_session_id: session.id }, who);
      expect(pay.error, `order for ${who}`).toBeFalsy();
      const order = store.rows("payment_orders").find(
        (o) => o.session_id === session.id && o.learner_id === who)!;
      orders[who] = String(order.id);
      expect(Number(order.amount_paise), "integer paise, exactly the seat price")
        .toBe(SEAT_PAISE);
      expect(Number.isInteger(Number(order.amount_paise))).toBe(true);
    }

    /**
     * ⚠️  A WEBHOOK IS MATCHED BY GATEWAY ID, NOT BY OUR ORDER ID.
     *
     *     `record_payment_event` takes no `p_order_id` — it finds the order
     *     by `gateway_order_id` or by a `pay_…` id inside the payload, which
     *     is right, because a webhook arrives from Razorpay carrying only
     *     Razorpay's own identifiers. Passing our uuid did nothing: every
     *     event was filed with "no matching order", every order stayed
     *     `created`, and nothing was ever held. The arithmetic assertions
     *     caught it; a smoke test that only checked for a 200 would not.
     *
     *     Assigning `gateway_order_id` here stands in for the checkout call
     *     that creates the order AT the gateway.
     */
    const capture = async (who: string, eventId: string) => {
      const order = store.rows("payment_orders").find((o) => o.id === orders[who])!;
      order.gateway_order_id ??= `order_mock_${who}`;
      return rpc("record_payment_event", {
        p_external_event_id: eventId,
        p_gateway_order_id: order.gateway_order_id,
        p_event_type: "payment.captured",
        p_amount_paise: SEAT_PAISE,
        p_signature_valid: true,
        p_payload: { payload: { payment: { entity: { id: `pay_mock_${who}` } } } },
      });
    };

    for (const who of [L1, L2, L3]) {
      const ev = await capture(who, `evt_capture_${who}`);
      expect(ev.error, `capture for ${who}`).toBeFalsy();
      expect((ev.data as { duplicate?: boolean }).duplicate, `${who} first capture`).not.toBe(true);
    }

    // ⚠️  REPLAYED, because a gateway WILL retry. The same external event
    //     id must be recognised as a duplicate and move no money.
    const replay = await capture(L1, `evt_capture_${L1}`);
    expect((replay.data as { duplicate?: boolean; moved_money?: boolean }).duplicate,
      "a retried webhook is a duplicate, not a second payment").toBe(true);
    expect((replay.data as { moved_money?: boolean }).moved_money).toBe(false);
    expect(
      store.rows("payment_orders").filter((o) => o.session_id === session.id),
      "a replayed webhook must not create a fourth order"
    ).toHaveLength(3);
    expect(replay.error?.message ?? "OK").not.toContain("INTERNAL");

    const held = store.rows("payment_orders").filter(
      (o) => o.session_id === session.id && o.status === "paid_held");
    expect(held.length, "all three are held in escrow, not released").toBe(3);

    // ⚠️  RULE 10. The platform's cut is recorded, but the money is with
    //     the aggregator — `mentor_amount_paise` is what the partner is
    //     owed, and it must never exceed what the learner paid.
    for (const o of held) {
      expect(Number(o.mentor_amount_paise)).toBeLessThanOrEqual(Number(o.amount_paise));
      expect(Number(o.mentor_amount_paise)).toBeGreaterThan(0);
    }

    // ── 5. A learner withdraws BEFORE delivery. ───────────────────────
    // No policy was frozen, so it fails toward the learner: full refund.
    const quote = await rpc("compute_refund",
      { p_order_id: orders[L3], p_situation: "learner_withdrawal" });
    const q = quote.data as { refund_paise: number; tier_consulted: boolean };
    expect(q.refund_paise, "nothing agreed ⇒ most generous terms").toBe(SEAT_PAISE);
    expect(q.tier_consulted).toBe(false);

    const refund = await rpc("request_refund", {
      p_order_id: orders[L3], p_amount_paise: q.refund_paise,
      p_reason: "Learner withdrew before the class",
      p_reason_code: "policy_withdrawal",
    }, ADMIN);
    expect(refund.error, "issuing the refund").toBeFalsy();

    /**
     * ⚠️  REQUESTING A REFUND DOES NOT MOVE MONEY, AND THAT IS RIGHT.
     *
     *     `request_refund` writes a PENDING row. `refunded_paise` only
     *     changes when the gateway confirms with `refund.processed` —
     *     because the aggregator holds the funds, so our books must not
     *     claim a refund the gateway has not actually made. I asserted the
     *     reduction one step early and the arithmetic caught it.
     */
    let l3Order = store.rows("payment_orders").find((o) => o.id === orders[L3])!;
    expect(Number(l3Order.refunded_paise),
      "nothing moves until the gateway says so").toBe(0);
    expect(l3Order.status).toBe("paid_held");

    const refundId = String((refund.data as { refund_id?: string }).refund_id
      ?? store.rows("refunds").find((x) => x.order_id === orders[L3])!.id);

    // The gateway accepts the outbound refund call…
    const submitted = await rpc("record_refund_gateway_result", {
      p_refund_id: refundId, p_success: true, p_gateway_refund_id: "rfnd_mockL3",
    }, null);
    expect(submitted.error, "attaching the gateway response").toBeFalsy();

    // …and then confirms it by webhook, which is what moves the money.
    const done = await rpc("record_payment_event", {
      p_external_event_id: "evt_refund_L3",
      p_gateway_order_id: `order_mock_${L3}`,
      p_event_type: "refund.processed",
      p_amount_paise: SEAT_PAISE,
      p_signature_valid: true,
      p_payload: { payload: { refund: { entity: { id: "rfnd_mockL3", payment_id: `pay_mock_${L3}` } } } },
    });
    expect(done.error, "refund webhook").toBeFalsy();

    l3Order = store.rows("payment_orders").find((o) => o.id === orders[L3])!;
    expect(Number(l3Order.refunded_paise), "now the money is back").toBe(SEAT_PAISE);
    expect(l3Order.status).toBe("refunded");

    // ── 6. The class runs. ────────────────────────────────────────────
    // Cannot complete before it starts — the guard, not a convention.
    expect(await codeOf("complete_session", { p_session_id: session.id }, MENTOR))
      .toContain("SESSION_NOT_STARTED");

    const s = store.rows("sessions").find((x) => x.id === session.id)!;
    s.scheduled_at = at(-2 * HOUR);
    s.mentor_joined_at = at(-2 * HOUR);
    for (const p of store.rows("session_participants").filter((x) => x.session_id === session.id)) {
      if (p.user_id !== L3) p.attended = true;
    }

    r = await rpc("complete_session", { p_session_id: session.id }, MENTOR);
    expect(r.error, "completing the delivered class").toBeFalsy();
    expect(store.rows("sessions").find((x) => x.id === session.id)!.status).toBe("completed");

    // ── 7. The partner is paid — and only now. ────────────────────────
    for (const who of [L1, L2]) {
      const rel = await rpc("release_payout", { p_order_id: orders[who], p_tranche: 1 }, ADMIN);
      expect(rel.error, `releasing ${who}'s tranche`).toBeFalsy();
    }
    const payouts = store.rows("payouts").filter((p) => p.session_id === session.id);
    expect(payouts.length, "one payout per released order").toBe(2);

    const paidOut = payouts.reduce((sum, p) => sum + Number(p.amount_paise), 0);
    const owed = store.rows("payment_orders")
      .filter((o) => o.session_id === session.id && o.status === "released")
      .reduce((sum, o) => sum + Number(o.mentor_amount_paise) - Number(o.refunded_paise), 0);
    expect(paidOut, "paid out exactly what was owed, to the paise").toBe(owed);

    // ⚠️  THE REFUNDED LEARNER'S SEAT IS NOT PAID OUT. The single most
    //     expensive mistake this whole arc could make: paying the partner
    //     for a seat that was already given back.
    expect(payouts.some((p) => p.order_id === orders[L3])).toBe(false);
    expect(paidOut).toBe(owed);
    expect(paidOut).toBeLessThan(SEAT_PAISE * 3);

    // ⚠️  265: WHO IS PAID WHEN SOMEBODY ELSE STARTED THE POOL. The payee is
    //     the class's partner — `sessions.mentor_id`, copied onto each order
    //     at checkout — and nobody else. The pool's creator (L1) is a member
    //     like the others: they paid for their own seat and receive nothing.
    expect(session.mentor_id).toBe(MENTOR);
    expect(store.rows("payment_orders").filter((o) => o.session_id === session.id)
      .every((o) => o.mentor_id === MENTOR), "every order pays the partner").toBe(true);
    expect(payouts.every((p) => p.mentor_id === MENTOR), "every payout is to the partner").toBe(true);
    expect(payouts.some((p) => p.mentor_id === L1), "the creator is paid nothing").toBe(false);
    const creatorsOrder = store.rows("payment_orders").find((o) => o.id === orders[L1])!;
    expect(creatorsOrder.learner_id, "the creator paid for their own seat").toBe(L1);
    expect(Number(creatorsOrder.amount_paise)).toBe(SEAT_PAISE);

    // ── 8. Nothing can be released twice. ────────────────────────────
    expect(await codeOf("release_payout", { p_order_id: orders[L1], p_tranche: 1 }, ADMIN))
      .toMatch(/CONFLICT|nothing left/);

    // ── 9. The books balance. ────────────────────────────────────────
    const collected = store.rows("payment_orders")
      .filter((o) => o.session_id === session.id)
      .reduce((sum, o) => sum + Number(o.amount_paise), 0);
    const refunded = store.rows("payment_orders")
      .filter((o) => o.session_id === session.id)
      .reduce((sum, o) => sum + Number(o.refunded_paise), 0);
    const platformFee = store.rows("payment_orders")
      .filter((o) => o.session_id === session.id && o.status === "released")
      .reduce((sum, o) => sum + Number(o.platform_fee_paise ?? 0), 0);

    expect(collected).toBe(SEAT_PAISE * 3);
    expect(refunded).toBe(SEAT_PAISE);
    // Everything taken is accounted for: returned, paid to the partner, or
    // the platform's fee. No paise unexplained.
    expect(refunded + paidOut + platformFee).toBe(collected);
  });

  it("refuses to pay the partner before the class is delivered", async () => {
    // The guard that protects the learner, checked on its own so a green
    // arc above cannot hide it.
    await rpc("mentor_accept_campaign", {
      p_campaign_id: CAMPAIGN, p_outline: "x",
    }, MENTOR);
    await rpc("confirm_campaign_session", {
      p_campaign_id: CAMPAIGN, p_scheduled_at: at(3 * DAY),
      p_duration_minutes: 90, p_timezone: "Asia/Kolkata",
    }, MENTOR);
    const session = store.rows("sessions").find((s) => s.campaign_id === CAMPAIGN)!;
    await rpc("create_payment_order", { p_session_id: session.id }, L1);
    const order = store.rows("payment_orders").find((o) => o.learner_id === L1)!;
    order.gateway_order_id = "order_mock_early";
    await rpc("record_payment_event", {
      p_external_event_id: "evt_early",
      p_gateway_order_id: order.gateway_order_id,
      p_event_type: "payment.captured", p_amount_paise: SEAT_PAISE,
      p_signature_valid: true,
      p_payload: { payload: { payment: { entity: { id: "pay_mock_early" } } } },
    });
    expect(store.rows("payment_orders").find((o) => o.id === order.id)!.status,
      "held in escrow before the class").toBe("paid_held");

    expect(await codeOf("release_payout", { p_order_id: order.id, p_tranche: 1 }, ADMIN))
      .toContain("SESSION_NOT_COMPLETED");
  });

  it("refuses a webhook whose signature does not verify", async () => {
    // Fail closed on money (rule 7). An unsigned event must be recorded
    // and refused, not trusted.
    const r = await rpc("record_payment_event", {
      p_external_event_id: "evt_forged", p_order_id: null,
      p_event_type: "payment.captured", p_amount_paise: SEAT_PAISE,
      p_signature_valid: false, p_payload: {},
    });
    expect(r.error?.message).toContain("FORBIDDEN");
    // Recorded anyway, so a forged attempt is visible rather than silent.
    expect(store.rows("payment_events").some(
      (e) => String(e.external_event_id).startsWith("rejected:"))).toBe(true);
  });

  it("265: the pool's creator cannot take their own pool, even holding the track", async () => {
    // L1 started the pool. Give them an active, verified partner role in
    // BPSC: being in the pool is still the refusal, ahead of any credential.
    store.rows("role_memberships").push({ user_id: L1, role: "mentor", status: "active" });
    store.rows("mentor_profiles").push({ user_id: L1, verified_title: "BPSC 2024 Mains Qualifier" });
    store.rows("mentor_credentials").push({
      id: "cred-l1", user_id: L1, domain: "bpsc", verified_title: "BPSC 2024 Mains Qualifier",
      evidence_class: "document", approved_at: at(-10 * DAY),
    });
    expect(await codeOf("mentor_accept_campaign", {
      p_campaign_id: CAMPAIGN, p_outline: "my own pool, as its partner",
    }, L1)).toMatch(/^OWN_POOL/);
  });

  it("an unverified partner cannot take the pool", async () => {
    const m = store.rows("mentor_profiles").find((x) => x.user_id === MENTOR)!;
    m.verified_title = null;
    expect(await codeOf("mentor_accept_campaign", {
      p_campaign_id: CAMPAIGN, p_outline: "x",
    }, MENTOR)).toContain("VERIFICATION_PENDING");
  });

  it("only the accepting partner may schedule the session", async () => {
    await rpc("mentor_accept_campaign", {
      p_campaign_id: CAMPAIGN, p_outline: "x",
    }, MENTOR);
    expect(await codeOf("confirm_campaign_session", {
      p_campaign_id: CAMPAIGN, p_scheduled_at: at(3 * DAY),
      p_duration_minutes: 90, p_timezone: "Asia/Kolkata",
    }, L1)).toContain("FORBIDDEN");
  });

  it("one campaign cannot produce two sessions", async () => {
    await rpc("mentor_accept_campaign", {
      p_campaign_id: CAMPAIGN, p_outline: "x",
    }, MENTOR);
    const args = {
      p_campaign_id: CAMPAIGN, p_scheduled_at: at(3 * DAY),
      p_duration_minutes: 90, p_timezone: "Asia/Kolkata",
    };
    expect((await rpc("confirm_campaign_session", args, MENTOR)).error).toBeFalsy();
    expect(await codeOf("confirm_campaign_session", args, MENTOR)).toContain("CONFLICT");
  });
});
