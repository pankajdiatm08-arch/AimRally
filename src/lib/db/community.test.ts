/**
 * ═══════════════════════════════════════════════════════════════════════
 *  PHASE G / H / I — two end-to-end journeys and the money rules
 * ═══════════════════════════════════════════════════════════════════════
 *  Deliberately not exhaustive. Two journeys, then only the rules where
 *  being wrong costs somebody money or misstates a fact:
 *
 *    · a co-teaching payout splits PER ORDER and per share, and running it
 *      twice releases nothing further — the exact shape of the worst bug
 *      this project has had
 *    · a volume tier ratchets DOWN only, and crediting is idempotent
 *    · a mentor withdrawal is not an abandonment, and the pool survives
 *    · merging topics UNIONS followers rather than summing them
 *    · the platform fee on a refund comes from configuration, and the
 *      source contains no fee literal
 */
import { beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "fs";
import { join } from "path";
import { MockStore } from "./mock/store";
import { callRpc } from "./mock/rpc";

const LEAD = "00000000-0000-0000-0000-00000000lead";
const CO = "00000000-0000-0000-0000-000000000oco";
const ADMIN = "00000000-0000-0000-0000-00000000admi";
const L1 = "00000000-0000-0000-0000-0000000000l1";
const L2 = "00000000-0000-0000-0000-0000000000l2";
const SESSION = "11111111-1111-4111-8111-0000000000gh";
const CAMPAIGN = "22222222-2222-4222-8222-0000000000gh";

let store: MockStore;

/** A finance+safety admin, a lead mentor, a verified co-mentor, two learners. */
function seedPeople() {
  store.rows("profiles").push(
    { id: LEAD, full_name: "Anita Lead" },
    { id: CO, full_name: "Vikram Co" },
    { id: ADMIN, full_name: "Staff Admin" },
    { id: L1, full_name: "Ravi" },
    { id: L2, full_name: "Priya" }
  );
  store.rows("role_memberships").push(
    { user_id: ADMIN, role: "admin", status: "active" },
    { user_id: LEAD, role: "mentor", status: "active" },
    { user_id: CO, role: "mentor", status: "active" }
  );
  store.rows("admin_profiles").push({
    user_id: ADMIN, scopes: ["verification", "finance", "safety", "platform"],
  });
  store.rows("mentor_profiles").push(
    { user_id: LEAD, verified_title: "BPSC 2024", sessions_completed: 0, abandonment_flags: 0 },
    { user_id: CO, verified_title: "BPSC 2023", sessions_completed: 0, abandonment_flags: 0 }
  );
  store.rows("mentor_credentials").push(
    { user_id: LEAD, domain: "bpsc", verified_title: "BPSC 2024" },
    { user_id: CO, domain: "bpsc", verified_title: "BPSC 2023" }
  );
  store.rows("payout_accounts").push(
    { user_id: LEAD, kyc_status: "verified", payouts_held: false },
    { user_id: CO, kyc_status: "verified", payouts_held: false }
  );
  store.rows("commitment_settings").push({
    id: 1, base_concurrent: 2, per_clean_delivery: 0.5, max_concurrent: 10, buffer_minutes: 30,
  });
  store.rows("fee_refund_policy").push({
    id: 1, reverse_on_non_delivery: true, reverse_on_withdrawal: false,
  });
}

function seedSession(overrides: Record<string, unknown> = {}) {
  store.rows("sessions").push({
    id: SESSION, mentor_id: LEAD, title: "BPSC clinic", vertical_key: "bpsc",
    price_paise: 60000, status: "completed", language: "en",
    scheduled_at: new Date(Date.now() - 86_400_000).toISOString(),
    duration_minutes: 60, timezone: "Asia/Kolkata", floor_learners: 1, capacity: 10,
    campaign_id: null, ...overrides,
  });
}

beforeEach(() => {
  store = new MockStore();
  seedPeople();
});

// ═══════════════════════════════════════════════════════════════════════
//  JOURNEY 1 — co-teaching: five orders, split two ways, released twice
// ═══════════════════════════════════════════════════════════════════════

describe("co-teaching payout — the shape of the worst bug in this project", () => {
  beforeEach(() => {
    seedSession();
    // Five separate learner orders of ₹600 each, mentor share ₹500 after fee.
    for (let i = 1; i <= 5; i++) {
      store.rows("payment_orders").push({
        id: `33333333-3333-4333-8333-00000000000${i}`,
        session_id: SESSION, learner_id: L1, mentor_id: LEAD,
        amount_paise: 60000, platform_fee_paise: 10000, mentor_amount_paise: 50000,
        status: "paid_held", refunded_paise: 0,
      });
    }
  });

  /**
   * Invite AND accept.
   *
   * ⚠️  The acceptance is not decoration. Since 036 an unanswered invitation
   *     blocks every release on the session, so a test that only invites is
   *     testing the block rather than the split. Both are tested — see
   *     "the co-teaching invitation must be answered" below.
   */
  async function coMentorAccepted(shareBps: number) {
    await callRpc(store, "add_co_mentor", {
      p_session_id: SESSION, p_mentor_id: CO, p_share_bps: shareBps,
    }, LEAD);
    await callRpc(store, "respond_to_co_mentor_invite", {
      p_session_id: SESSION, p_accept: true,
    }, CO);
  }

  it("splits every order 60/40 and releases nothing on a second run", async () => {
    await coMentorAccepted(4000);

    const orderIds = store.rows("payment_orders").map((o) => String(o.id));

    for (const orderId of orderIds) {
      const result = await callRpc(store, "release_split_payout", {
        p_order_id: orderId, p_tranche: 1,
      }, ADMIN);
      expect(result.error, orderId).toBeNull();
      // Every rupee of the order's mentor amount is allocated.
      expect((result.data as { released_paise: number }).released_paise).toBe(50000);
    }

    const payouts = store.rows("payouts");
    // Two payouts per order, five orders.
    expect(payouts).toHaveLength(10);

    const toCo = payouts.filter((p) => p.mentor_id === CO);
    const toLead = payouts.filter((p) => p.mentor_id === LEAD);

    // 40% of each of the five orders, not 40% of one total.
    expect(toCo).toHaveLength(5);
    expect(toCo.every((p) => Number(p.amount_paise) === 20000)).toBe(true);
    expect(toLead).toHaveLength(5);
    expect(toLead.every((p) => Number(p.amount_paise) === 30000)).toBe(true);

    const total = payouts.reduce((sum, p) => sum + Number(p.amount_paise), 0);
    // Never more than what was captured for the mentors.
    expect(total).toBe(5 * 50000);

    // ⚠️  RUN IT AGAIN. This is the half that the original bug got wrong.
    for (const orderId of orderIds) {
      const again = await callRpc(store, "release_split_payout", {
        p_order_id: orderId, p_tranche: 1,
      }, ADMIN);
      expect(again.error?.message, orderId).toBe("CONFLICT");
    }
    expect(store.rows("payouts")).toHaveLength(10);
  });

  it("gives the rounding remainder to the lead, so nothing is unallocated", async () => {
    // 3333 bps of 50000 = 16665; 50000 - 16665 = 33335 to the lead.
    await coMentorAccepted(3333);

    const orderId = String(store.rows("payment_orders")[0]!.id);
    const result = await callRpc(store, "release_split_payout", {
      p_order_id: orderId,
    }, ADMIN);

    const splits = store.rows("payouts").filter((p) => p.order_id === orderId);
    const total = splits.reduce((sum, p) => sum + Number(p.amount_paise), 0);

    // An unallocated paise is money that exists in no account.
    expect(total).toBe(50000);
    expect((result.data as { released_paise: number }).released_paise).toBe(50000);
  });

  it("refuses shares that leave the lead nothing", async () => {
    const result = await callRpc(store, "add_co_mentor", {
      p_session_id: SESSION, p_mentor_id: CO, p_share_bps: 10000,
    }, LEAD);
    expect(result.error?.message).toBe("SHARES_MUST_TOTAL_10000");
  });

  it("requires the co-mentor to be verified in the session's track", async () => {
    const outsider = "00000000-0000-0000-0000-0000000000zz";
    store.rows("profiles").push({ id: outsider, full_name: "Unverified" });

    const result = await callRpc(store, "add_co_mentor", {
      p_session_id: SESSION, p_mentor_id: outsider, p_share_bps: 3000,
    }, LEAD);
    expect(result.error?.message).toMatch(/^NOT_VERIFIED_IN_DOMAIN/);
  });

  it("falls through to the ordinary release when there are no co-mentors", async () => {
    const orderId = String(store.rows("payment_orders")[0]!.id);
    const result = await callRpc(store, "release_split_payout", { p_order_id: orderId }, ADMIN);

    expect(result.error).toBeNull();
    // One payout, whole amount — there is only one implementation of this.
    const payouts = store.rows("payouts").filter((p) => p.order_id === orderId);
    expect(payouts).toHaveLength(1);
    expect(Number(payouts[0]!.amount_paise)).toBe(50000);
  });

  it("finance scope is required", async () => {
    const orderId = String(store.rows("payment_orders")[0]!.id);
    const result = await callRpc(store, "release_split_payout", { p_order_id: orderId }, LEAD);
    expect(result.error).not.toBeNull();
  });

  // ═════════════════════════════════════════════════════════════════════
  //  036 — the invitation must be answered before money moves
  //
  //  ⚠️  031 SHIPPED A SHARE OF THE MONEY WITH NO WAY TO AGREE TO IT.
  //      `add_co_mentor` wrote `accepted_at` and nothing ever set it, and
  //      the split filtered on `declined_at is null` — true of an invitation
  //      nobody had seen. So a stranger was paid a share of a session they
  //      never agreed to teach.
  //
  //      The fix refuses to guess in either direction: an unanswered
  //      invitation BLOCKS the release rather than resolving it silently one
  //      way or the other.
  // ═════════════════════════════════════════════════════════════════════
  describe("the co-teaching invitation must be answered", () => {
    it("BLOCKS the release while an invitation is unanswered", async () => {
      await callRpc(store, "add_co_mentor", {
        p_session_id: SESSION, p_mentor_id: CO, p_share_bps: 4000,
      }, LEAD);

      const orderId = String(store.rows("payment_orders")[0]!.id);
      const result = await callRpc(store, "release_split_payout", { p_order_id: orderId }, ADMIN);

      expect(result.error?.message).toContain("CO_MENTOR_PENDING");
      // Nothing was written. A partial release is worse than none.
      expect(store.rows("payouts")).toHaveLength(0);
      expect(store.rows("payment_orders").find((o) => o.id === orderId)!.status).toBe("paid_held");
    });

    it("blocks the ORDINARY release too, not only the split path", async () => {
      // Guarding one function would leave the other as the way around it.
      // In Postgres this is a trigger on `payouts`, so it covers both.
      await callRpc(store, "add_co_mentor", {
        p_session_id: SESSION, p_mentor_id: CO, p_share_bps: 4000,
      }, LEAD);

      const orderId = String(store.rows("payment_orders")[0]!.id);
      const result = await callRpc(store, "release_payout", {
        p_order_id: orderId, p_tranche: 1,
      }, ADMIN);

      expect(result.error?.message).toContain("CO_MENTOR_PENDING");
      expect(store.rows("payouts")).toHaveLength(0);
    });

    it("releases once the invitation is accepted", async () => {
      await coMentorAccepted(4000);

      const orderId = String(store.rows("payment_orders")[0]!.id);
      const result = await callRpc(store, "release_split_payout", { p_order_id: orderId }, ADMIN);

      expect(result.error).toBeNull();
      expect(store.rows("payouts").filter((p) => p.order_id === orderId)).toHaveLength(2);
    });

    it("a DECLINED invitation unblocks the release and earns nothing", async () => {
      await callRpc(store, "add_co_mentor", {
        p_session_id: SESSION, p_mentor_id: CO, p_share_bps: 4000,
      }, LEAD);
      await callRpc(store, "respond_to_co_mentor_invite", {
        p_session_id: SESSION, p_accept: false,
      }, CO);

      const orderId = String(store.rows("payment_orders")[0]!.id);
      const result = await callRpc(store, "release_split_payout", { p_order_id: orderId }, ADMIN);

      expect(result.error).toBeNull();
      const payouts = store.rows("payouts").filter((p) => p.order_id === orderId);
      // The whole amount to the lead, in ONE payout — declining means there
      // are no co-mentors, and there is exactly one implementation of that.
      expect(payouts).toHaveLength(1);
      expect(payouts[0]!.mentor_id).toBe(LEAD);
      expect(Number(payouts[0]!.amount_paise)).toBe(50000);
    });

    it("answering twice does not move the timestamp", async () => {
      await coMentorAccepted(4000);
      const first = store.rows("session_co_mentors")[0]!.accepted_at;

      const again = await callRpc(store, "respond_to_co_mentor_invite", {
        p_session_id: SESSION, p_accept: false,
      }, CO);

      // Not an error — a stray second click is not a failure. But WHEN
      // somebody accepted is evidence in a payout dispute, so it stands.
      expect(again.error).toBeNull();
      expect((again.data as { changed: boolean }).changed).toBe(false);
      expect(store.rows("session_co_mentors")[0]!.accepted_at).toBe(first);
      expect(store.rows("session_co_mentors")[0]!.declined_at).toBeNull();
    });

    it("only the invited mentor can answer", async () => {
      await callRpc(store, "add_co_mentor", {
        p_session_id: SESSION, p_mentor_id: CO, p_share_bps: 4000,
      }, LEAD);

      // The lead accepting on the co-mentor's behalf would make the whole
      // mechanism theatre.
      const asLead = await callRpc(store, "respond_to_co_mentor_invite", {
        p_session_id: SESSION, p_accept: true,
      }, LEAD);

      expect(asLead.error?.message).toContain("NOT_FOUND");
      expect(store.rows("session_co_mentors")[0]!.accepted_at).toBeNull();
    });

    it("the lead can withdraw an unanswered invitation, which unblocks the release", async () => {
      // Without this the guard would be a deadlock: one co-mentor who never
      // opens the app would freeze every learner's payout indefinitely.
      await callRpc(store, "add_co_mentor", {
        p_session_id: SESSION, p_mentor_id: CO, p_share_bps: 4000,
      }, LEAD);

      const removed = await callRpc(store, "remove_co_mentor", {
        p_session_id: SESSION, p_mentor_id: CO,
      }, LEAD);
      expect(removed.error).toBeNull();

      const orderId = String(store.rows("payment_orders")[0]!.id);
      const result = await callRpc(store, "release_split_payout", { p_order_id: orderId }, ADMIN);
      expect(result.error).toBeNull();
    });

    it("an ACCEPTED co-mentor cannot be removed unilaterally", async () => {
      await coMentorAccepted(4000);

      const result = await callRpc(store, "remove_co_mentor", {
        p_session_id: SESSION, p_mentor_id: CO,
      }, LEAD);

      // At this point it is an agreement about money, and deleting it is the
      // lead deciding to keep somebody else's share.
      expect(result.error?.message).toContain("CONFLICT");
      expect(store.rows("session_co_mentors")).toHaveLength(1);
    });

    it("only the lead can withdraw an invitation", async () => {
      await callRpc(store, "add_co_mentor", {
        p_session_id: SESSION, p_mentor_id: CO, p_share_bps: 4000,
      }, LEAD);

      const result = await callRpc(store, "remove_co_mentor", {
        p_session_id: SESSION, p_mentor_id: CO,
      }, L1);

      expect(result.error?.message).toContain("FORBIDDEN");
    });

    it("lists an unanswered invitation first, because it is the one needing an action", async () => {
      await callRpc(store, "add_co_mentor", {
        p_session_id: SESSION, p_mentor_id: CO, p_share_bps: 4000,
      }, LEAD);

      const mine = await callRpc(store, "my_co_mentor_invites", {}, CO);
      const rows = mine.data as Array<Record<string, unknown>>;

      expect(rows).toHaveLength(1);
      expect(rows[0]!.accepted_at).toBeNull();
      expect(rows[0]!.declined_at).toBeNull();
      // The lead's name and the title, so the invitation is legible.
      expect(rows[0]!.lead_name).toBe("Anita Lead");
      expect(rows[0]!.title).toBe("BPSC clinic");
      expect(Number(rows[0]!.share_bps)).toBe(4000);
    });
  });
});

// ═══════════════════════════════════════════════════════════════════════
//  JOURNEY 2 — volume tiers ratchet down and credit earlier payers
// ═══════════════════════════════════════════════════════════════════════

describe("volume tiers", () => {
  beforeEach(() => {
    seedSession({ status: "scheduled", price_paise: 100000 });
    store.rows("volume_tiers").push(
      { id: "t1", session_id: SESSION, min_learners: 1, price_paise: 100000, active: true },
      { id: "t2", session_id: SESSION, min_learners: 10, price_paise: 80000, active: true }
    );

    // Nine learners have paid ₹1000.
    for (let i = 1; i <= 9; i++) {
      store.rows("session_participants").push({
        session_id: SESSION, user_id: `u${i}`, seat_status: "confirmed", attended: false,
      });
      store.rows("payment_orders").push({
        id: `o${i}`, session_id: SESSION, learner_id: `u${i}`, mentor_id: LEAD,
        amount_paise: 100000, platform_fee_paise: 10000, mentor_amount_paise: 90000,
        status: "paid_held", refunded_paise: 0,
      });
    }
  });

  it("crossing a tier lowers the price and credits the nine earlier payers", async () => {
    // Before the 10th: no change.
    let result = await callRpc(store, "apply_volume_tier", { p_session_id: SESSION }, null);
    expect((result.data as { credited: number }).credited).toBe(0);

    // The 10th joins.
    store.rows("session_participants").push({
      session_id: SESSION, user_id: "u10", seat_status: "confirmed", attended: false,
    });

    result = await callRpc(store, "apply_volume_tier", { p_session_id: SESSION }, null);
    const applied = result.data as {
      effective_price_paise: number; credited: number; total_credit_paise: number;
    };

    expect(applied.effective_price_paise).toBe(80000);
    expect(applied.credited).toBe(9);
    // ₹200 back to each of nine.
    expect(applied.total_credit_paise).toBe(9 * 20000);

    // The mentor's pot still GREW: 9 × 1000 = 9000 before, 10 × 800 = 8000
    // in seats but the tenth seat is new revenue — the point is that the
    // total rises as the group grows, not that it falls.
    expect(store.rows("tier_credits")).toHaveLength(9);
  });

  it("crediting is idempotent — re-running pays nobody twice", async () => {
    store.rows("session_participants").push({
      session_id: SESSION, user_id: "u10", seat_status: "confirmed", attended: false,
    });

    await callRpc(store, "apply_volume_tier", { p_session_id: SESSION }, null);
    const after = await callRpc(store, "apply_volume_tier", { p_session_id: SESSION }, null);

    expect((after.data as { credited: number }).credited).toBe(0);
    expect(store.rows("tier_credits")).toHaveLength(9);
  });

  it("RATCHETS DOWN ONLY — a withdrawal does not raise the price back", async () => {
    store.rows("session_participants").push({
      session_id: SESSION, user_id: "u10", seat_status: "confirmed", attended: false,
    });
    await callRpc(store, "apply_volume_tier", { p_session_id: SESSION }, null);

    // Somebody leaves, dropping the count to nine.
    store.rows("session_participants").find((p) => p.user_id === "u10")!.seat_status = "released";

    const price = await callRpc(store, "effective_price", { p_session_id: SESSION }, null);
    // ⚠️  Nobody is ever asked for more than they committed to.
    expect(price.data).toBe(80000);

    const again = await callRpc(store, "apply_volume_tier", { p_session_id: SESSION }, null);
    expect((again.data as { effective_price_paise: number }).effective_price_paise).toBe(80000);
  });

  it("shows the next rung before committing", async () => {
    const next = await callRpc(store, "next_tier", { p_session_id: SESSION }, null);
    const rows = next.data as { learners_needed: number; price_paise: number }[];

    // Nine enrolled, next rung at ten: "1 more learner unlocks ₹800".
    expect(rows[0]).toEqual({ learners_needed: 1, price_paise: 80000 });
  });

  it("a free session is left alone", async () => {
    store.rows("sessions").find((s) => s.id === SESSION)!.price_paise = 0;
    const result = await callRpc(store, "apply_volume_tier", { p_session_id: SESSION }, null);
    expect(result.data).toEqual({ effective_price_paise: 0, credited: 0 });
  });
});

// ═══════════════════════════════════════════════════════════════════════
//  F37 — withdrawal is not cancellation
// ═══════════════════════════════════════════════════════════════════════

describe("mentor withdrawal", () => {
  beforeEach(() => {
    store.rows("campaigns").push({
      id: CAMPAIGN, originator_id: L1, title: "BPSC pool", vertical_key: "bpsc",
      per_learner_paise: 60000, floor_learners: 2, status: "mentor_accepted",
      mentor_id: LEAD, mentor_outline: "Three milestones",
    });
    seedSession({ status: "confirmed", campaign_id: CAMPAIGN });
    store.rows("session_participants").push(
      { session_id: SESSION, user_id: L1, seat_status: "confirmed", attended: false },
      { session_id: SESSION, user_id: L2, seat_status: "confirmed", attended: false }
    );
    store.rows("payment_orders").push({
      id: "ow1", session_id: SESSION, learner_id: L1, mentor_id: LEAD,
      amount_paise: 60000, platform_fee_paise: 10000, mentor_amount_paise: 50000,
      status: "paid_held", refunded_paise: 0,
    });
  });

  it("refunds in full, flags nothing, and the pool survives", async () => {
    const result = await callRpc(store, "mentor_withdraw", {
      p_session_id: SESSION, p_reason: "Family emergency",
    }, LEAD);

    const data = result.data as {
      orders_refunded: number; pool_reopened: boolean; abandonment_flag: boolean;
    };

    expect(data.orders_refunded).toBe(1);
    // ⚠️  The three things that make this not a cancellation.
    expect(data.abandonment_flag).toBe(false);
    expect(data.pool_reopened).toBe(true);

    const campaign = store.rows("campaigns").find((c) => c.id === CAMPAIGN)!;
    expect(campaign.status).toBe("open_to_mentors");
    expect(campaign.mentor_id).toBeNull();

    // The abandonment counter on the mentor is untouched.
    const profile = store.rows("mentor_profiles").find((m) => m.user_id === LEAD)!;
    expect(Number(profile.abandonment_flags)).toBe(0);
  });

  it("refuses once a milestone has been delivered", async () => {
    store.rows("session_deliverables").push({
      id: "d1", session_id: SESSION, label: "First", sort_order: 1,
      completed_at: new Date().toISOString(), completed_by: LEAD,
    });

    const result = await callRpc(store, "mentor_withdraw", {
      p_session_id: SESSION, p_reason: "Changed my mind",
    }, LEAD);

    // Value changed hands: this is a cancellation with a computed refund.
    expect(result.error?.message).toBe("MILESTONES_ALREADY_DELIVERED");
  });

  it("needs a reason, and only the session's mentor may do it", async () => {
    expect(
      (await callRpc(store, "mentor_withdraw", { p_session_id: SESSION, p_reason: " " }, LEAD))
        .error?.message
    ).toBe("REASON_REQUIRED");

    expect(
      (await callRpc(store, "mentor_withdraw", { p_session_id: SESSION, p_reason: "x" }, CO))
        .error?.message
    ).toBe("FORBIDDEN");
  });
});

// ═══════════════════════════════════════════════════════════════════════
//  F32 — one reply, then the review locks
// ═══════════════════════════════════════════════════════════════════════

describe("review moderation", () => {
  beforeEach(() => {
    seedSession();
    store.rows("session_ratings").push({
      id: "r1", session_id: SESSION, rater_id: L1, mentor_id: LEAD,
      stars: 2, review: "Turned up late.", report_count: 0,
    });
  });

  it("allows exactly one mentor reply", async () => {
    expect(
      (await callRpc(store, "reply_to_review", { p_rating_id: "r1", p_reply: "Sorry — traffic." }, LEAD))
        .error
    ).toBeNull();

    const second = await callRpc(store, "reply_to_review", {
      p_rating_id: "r1", p_reply: "Actually it was your fault.",
    }, LEAD);

    // A thread under a review becomes an argument in public, and the person
    // with more at stake always wins it.
    expect(second.error?.message).toBe("REVIEW_ALREADY_ANSWERED");
  });

  it("cannot report your own review", async () => {
    const result = await callRpc(store, "report_review", {
      p_rating_id: "r1", p_reason: "inaccurate",
    }, L1);
    expect(result.error?.message).toBe("CONFLICT");
  });

  it("hiding needs the safety scope and a reason, and recomputes the average", async () => {
    await callRpc(store, "report_review", { p_rating_id: "r1", p_reason: "abusive" }, L2);
    expect(Number(store.rows("session_ratings")[0]!.report_count)).toBe(1);

    expect(
      (await callRpc(store, "moderate_review", {
        p_rating_id: "r1", p_hide: true, p_reason: "Personal abuse",
      }, L2)).error
    ).not.toBeNull();

    const ok = await callRpc(store, "moderate_review", {
      p_rating_id: "r1", p_hide: true, p_reason: "Personal abuse",
    }, ADMIN);
    expect(ok.error).toBeNull();
    expect(store.rows("session_ratings")[0]!.hidden_at).not.toBeNull();
    expect(store.rows("review_reports")[0]!.status).toBe("upheld");
  });
});

// ═══════════════════════════════════════════════════════════════════════
//  I2/I3 — merging unions followers
// ═══════════════════════════════════════════════════════════════════════

describe("topics", () => {
  beforeEach(() => {
    store.rows("topics").push(
      { slug: "c-pointers", label: "C pointers", status: "active", usage_count: 12, created_by: L1 },
      { slug: "pointers-in-c", label: "Pointers in C", status: "active", usage_count: 2, created_by: L2 }
    );
  });

  it("UNIONS followers: 4 + 6 with 2 overlapping is 8, not 10", async () => {
    // 6 on the target, 4 on the source, 2 of them on both.
    for (const u of ["a", "b", "c", "d", "e", "f"]) {
      store.rows("topic_follows").push({ user_id: u, topic_slug: "c-pointers" });
    }
    for (const u of ["e", "f", "g", "h"]) {
      store.rows("topic_follows").push({ user_id: u, topic_slug: "pointers-in-c" });
    }

    const result = await callRpc(store, "merge_topics", {
      p_source: "pointers-in-c", p_target: "c-pointers", p_reason: "Duplicate",
    }, ADMIN);

    expect((result.data as { followers_now: number }).followers_now).toBe(8);
    expect(store.rows("topic_follows").filter((f) => f.topic_slug === "pointers-in-c")).toHaveLength(0);
  });

  it("the old slug redirects rather than 404ing", async () => {
    await callRpc(store, "merge_topics", {
      p_source: "pointers-in-c", p_target: "c-pointers", p_reason: "Duplicate",
    }, ADMIN);

    const resolved = await callRpc(store, "resolve_topic", { p_slug: "pointers-in-c" }, null);
    expect(resolved.data).toBe("c-pointers");

    const merged = store.rows("topics").find((t) => t.slug === "pointers-in-c")!;
    expect(merged.status).toBe("merged");
  });

  it("offers a near-duplicate at creation", async () => {
    const result = await callRpc(store, "similar_topics", { p_label: "pointers in C" }, null);
    const slugs = (result.data as { slug: string }[]).map((t) => t.slug);
    expect(slugs).toContain("c-pointers");
  });

  it("blocking hides a topic but leaves running sessions alone", async () => {
    store.rows("sessions").push({
      id: SESSION, mentor_id: LEAD, title: "Pointers clinic", vertical_key: "bpsc",
      price_paise: 0, status: "confirmed",
      scheduled_at: new Date(Date.now() + 86_400_000).toISOString(),
      duration_minutes: 60, floor_learners: 1, capacity: 5,
    });
    store.rows("session_topics").push({ session_id: SESSION, topic_slug: "c-pointers" });

    const result = await callRpc(store, "block_topic", {
      p_slug: "c-pointers", p_reason: "Spam",
    }, ADMIN);

    expect((result.data as { running_sessions_unaffected: number }).running_sessions_unaffected).toBe(1);
    // A topic is a label; withdrawing it must not cancel a paid session.
    expect(store.rows("sessions").find((s) => s.id === SESSION)!.status).toBe("confirmed");
    expect(store.rows("session_topics")).toHaveLength(1);
  });

  it("three blocks in thirty days puts the creator behind review", async () => {
    for (let i = 1; i <= 3; i++) {
      store.rows("topics").push({
        slug: `spam-${i}`, label: `Spam ${i}`, status: "active",
        usage_count: 0, created_by: L2,
      });
      await callRpc(store, "block_topic", { p_slug: `spam-${i}`, p_reason: "Spam" }, ADMIN);
    }

    const state = store.rows("topic_creator_state").find((s) => s.user_id === L2);
    expect(state?.requires_review).toBe(true);
  });

  it("ranks unmet demand with zero-session topics first", async () => {
    for (const u of ["a", "b", "c"]) {
      store.rows("topic_follows").push({ user_id: u, topic_slug: "pointers-in-c" });
    }
    store.rows("topic_follows").push({ user_id: "z", topic_slug: "c-pointers" });

    // Give the popular topic a session, so it should rank BELOW the one with
    // followers and nothing scheduled.
    store.rows("sessions").push({
      id: SESSION, mentor_id: LEAD, title: "x", vertical_key: "bpsc", price_paise: 0,
      status: "scheduled", scheduled_at: new Date(Date.now() + 86_400_000).toISOString(),
      duration_minutes: 60, floor_learners: 1, capacity: 5,
    });
    store.rows("session_topics").push({ session_id: SESSION, topic_slug: "c-pointers" });

    const result = await callRpc(store, "unmet_demand", {}, ADMIN);
    const rows = result.data as { slug: string; followers: number; upcoming_sessions: number }[];

    // The ordering IS the recruitment recommendation.
    expect(rows[0]!.slug).toBe("pointers-in-c");
    expect(rows[0]!.followers).toBe(3);
    expect(rows[0]!.upcoming_sessions).toBe(0);
  });
});

// ═══════════════════════════════════════════════════════════════════════
//  I5 — the platform fee on a refund
// ═══════════════════════════════════════════════════════════════════════

describe("platform fee on refund", () => {
  beforeEach(() => {
    seedSession();
    store.rows("payment_orders").push({
      id: "of1", session_id: SESSION, learner_id: L1, mentor_id: LEAD,
      amount_paise: 100000, platform_fee_paise: 10000, mentor_amount_paise: 90000,
      status: "paid_held", refunded_paise: 0,
    });
  });

  it("NON-DELIVERY reverses the fee — we delivered nothing either", async () => {
    for (const reason of ["non_delivery", "mentor_no_show", "not_held", "floor_not_reached"]) {
      const result = await callRpc(store, "refund_breakdown", {
        p_order_id: "of1", p_refund_paise: 100000, p_reason_code: reason,
      }, null);
      const b = result.data as Record<string, unknown>;

      expect(b.fee_reversed, reason).toBe(true);
      expect(b.platform_fee_reversed_paise, reason).toBe(10000);
      expect(b.platform_fee_retained_paise, reason).toBe(0);
    }
  });

  it("a policy withdrawal follows configuration", async () => {
    const result = await callRpc(store, "refund_breakdown", {
      p_order_id: "of1", p_refund_paise: 50000, p_reason_code: "learner_withdrawal",
    }, null);
    const b = result.data as Record<string, unknown>;

    expect(b.fee_reversed).toBe(false);
    // Proportionate: half the refund, half the fee — not all or none of it.
    expect(b.platform_fee_retained_paise).toBe(5000);
  });

  it("switches with configuration rather than with code", async () => {
    store.rows("fee_refund_policy")[0]!.reverse_on_withdrawal = true;

    const result = await callRpc(store, "refund_breakdown", {
      p_order_id: "of1", p_refund_paise: 100000, p_reason_code: "learner_withdrawal",
    }, null);
    expect((result.data as { fee_reversed: boolean }).fee_reversed).toBe(true);
  });
});

/**
 * ⚠️  THE GUARD THE SPEC ASKED FOR. A fee percentage written inline is a fee
 *     nobody can change without a deploy, and the tax rates in 021 already
 *     have exactly this test for exactly this reason.
 */
describe("no fee or tax rate is hardcoded in the source", () => {
  function walk(dir: string, acc: string[] = []): string[] {
    for (const entry of readdirSync(dir)) {
      if (entry === "node_modules" || entry.startsWith(".")) continue;
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full, acc);
      // ⚠️  V17 FIX: mock/store.ts's SEED_DATA is row literals mirroring a
      //     real table's default contents (e.g. 107's seeded 0% platform
      //     fee row) — that IS "configuration," just mocked, not the
      //     hardcoded-in-logic case this guard exists to catch. Excluding
      //     it is what let the first-ever `fee_bps` seed row false-positive.
      else if (/\.(ts|tsx)$/.test(entry) && !/\.test\.tsx?$/.test(entry) && entry !== "store.ts") acc.push(full);
    }
    return acc;
  }

  it("contains no inline platform-fee basis points or percentage", () => {
    const offenders: string[] = [];

    for (const file of walk(join(process.cwd(), "src"))) {
      const text = readFileSync(file, "utf8");

      for (const [i, line] of text.split("\n").entries()) {
        // A comment explaining the rule is fine; an assignment is not.
        if (/^\s*(\/\/|\*|\/\*)/.test(line)) continue;

        // ⚠️  ZERO IS THE ABSENCE OF A RATE, NOT A RATE. `fee_bps: 0` is how
        //     the fee resolver says "no commission applies here" — no
        //     session, or the flag is off for this partner — and how a new
        //     admin rule starts before anybody types a number. Flagging
        //     those told us to go and hardcode something instead, which is
        //     the opposite of the point.
        //
        //     Any NON-ZERO literal is still an offender, so the guard keeps
        //     its teeth: `fee_bps: 500` fails exactly as before. Zero is
        //     also the safe direction under rule 7 — it undercharges us,
        //     never the learner.
        // `0*[1-9]\d*` = "a literal with at least one non-zero digit".
        if (
          /(platformFee|platform_fee|feeBps|fee_bps)\s*[:=]\s*0*[1-9]\d*/.test(line) ||
          /(gstBps|gst_rate_bps|tdsBps|tds_rate_bps)\s*[:=]\s*0*[1-9]\d*/.test(line)
        ) {
          offenders.push(`${file.replace(process.cwd(), "")}:${i + 1} — ${line.trim()}`);
        }
      }
    }

    expect(offenders, "fees and tax rates are configuration, not literals").toEqual([]);
  });
});
