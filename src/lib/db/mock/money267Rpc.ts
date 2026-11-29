/**
 * ═══════════════════════════════════════════════════════════════════════
 *  Mock mirror of migration 267 — seats, payees, offers, stranded refunds
 * ═══════════════════════════════════════════════════════════════════════
 *  Its own module for the reason 227 and 265 gave: rpc.ts routes here and
 *  is edited by several people at once. Same codes, same order and same
 *  words as the SQL; where the two differ the SQL is authoritative.
 *
 *    1  a lapsed hold is not a seat          holdStateMock, confirmPaidSeatMock
 *    2  the remaining stages pay who teaches orderReleasePayeeMock
 *    3  offers close with their pool         closePoolOffersMock
 *    6  no refund stranded for want of an id park / finance list / requeue
 *    7  a second capture is given back       capturedAlreadyMock
 */
import { randomUUID } from "crypto";
import type { MockStore, Row } from "./store";

type RpcResult = { data: unknown; error: { message: string } | null };

const fail = (message: string): RpcResult => ({ data: null, error: { message } });
const ok = (data: unknown): RpcResult => ({ data, error: null });
const nowIso = (): string => new Date().toISOString();

export type Money267Helpers = {
  writeAudit: (entry: Row) => void;
  /** Mirrors `require_scope`: an error to return, or null when permitted. */
  requireScope: (scope: string) => RpcResult | null;
  hasScope: (scope: string) => boolean;
};

// ── 1 · A lapsed hold is not a seat ────────────────────────────────────

export type HoldState = "none" | "confirmed" | "live" | "lapsed";

/** What a caller's place is right now, read from the clock (267). */
export function holdStateMock(seat: Row | undefined, now = Date.now()): HoldState {
  if (!seat || seat.seat_status === "released") return "none";
  if (seat.seat_status === "confirmed") return "confirmed";
  // A reserved row with no deadline predates 188 — 190 counts it as held.
  if (!seat.reserved_until) return "live";
  return Date.parse(String(seat.reserved_until)) > now ? "live" : "lapsed";
}

/** 192's predicate: every OTHER seat genuinely occupied right now. */
export function othersSeatedMock(store: MockStore, sessionId: unknown, userId: unknown, now = Date.now()): number {
  return store.rows("session_participants").filter((p) => {
    if (p.session_id !== sessionId || p.user_id === userId) return false;
    const state = holdStateMock(p, now);
    return state === "confirmed" || state === "live";
  }).length;
}

/** `to_char(… at time zone 'UTC', 'DD Mon YYYY HH24:MI') || ' UTC'`. */
function utcStamp(at: unknown): string {
  const d = new Date(String(at));
  if (Number.isNaN(d.getTime())) return "an unknown time";
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getUTCDate())} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()} ` +
    `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`;
}

export function seatHoldLapsedMessage(reservedUntil: unknown): string {
  return `SEAT_HOLD_LAPSED: the place kept for you lapsed at ${utcStamp(reservedUntil)} and the class has filled since`;
}

/**
 * Mirrors `confirm_paid_seat`: confirmed | gone | absent. A lapsed hold is
 * confirmed only while the class still has room for it.
 */
export function confirmPaidSeatMock(
  store: MockStore, sessionId: unknown, userId: unknown,
): "confirmed" | "gone" | "absent" {
  const seat = store.rows("session_participants")
    .find((p) => p.session_id === sessionId && p.user_id === userId);
  const state = holdStateMock(seat);
  if (state === "none") return "absent";
  if (state === "confirmed") return "confirmed";
  if (state === "lapsed") {
    const session = store.rows("sessions").find((s) => s.id === sessionId);
    if (othersSeatedMock(store, sessionId, userId) >= Number(session?.capacity ?? 0)) return "gone";
  }
  seat!.seat_status = "confirmed";
  seat!.reserved_until = null;
  return "confirmed";
}

// ── 2 · The remaining stages pay whoever teaches them ──────────────────

/** Mirrors `order_release_payee`: the class's current partner, else the order's. */
export function orderReleasePayeeMock(store: MockStore, order: Row): unknown {
  const session = order.session_id
    ? store.rows("sessions").find((s) => s.id === order.session_id)
    : undefined;
  return session?.mentor_id ?? order.mentor_id;
}

// ── 3 · Offers close with their pool ───────────────────────────────────

/**
 * Mirrors `close_pool_offers_with_the_pool`. Called by the mock at each
 * place a pool's status moves; in Postgres it is one trigger.
 */
export function closePoolOffersMock(
  store: MockStore, campaign: Row, from: string, to: string, choiceOn: boolean,
  writeAudit: (entry: Row) => void,
): string[] {
  if (from === to) return [];
  const reason = to === "expired" ? "pool_expired"
    : to === "cancelled" ? "pool_cancelled"
    : to === "mentor_accepted" && !choiceOn ? "pool_taken"
    : null;
  if (!reason) return [];

  const at = nowIso();
  const closed: string[] = [];
  for (const o of store.rows("campaign_partner_offers")) {
    if (o.campaign_id === campaign.id && o.status === "open") {
      o.status = "closed";
      o.decided_at = at;
      o.updated_at = at;
      closed.push(String(o.id));
    }
  }
  if (closed.length === 0) return [];
  closed.sort();
  store.persist("campaign_partner_offers");
  writeAudit({
    actor_id: null, actor_role: "system", action: "campaign.offers_closed",
    entity_type: "campaign", entity_id: String(campaign.id),
    metadata: { reason, from, to, offers_closed: closed },
  });
  return closed;
}

// ── 6 · No refund is stranded for want of a payment id ─────────────────

const PARK_NOTE =
  "The captured gateway payment id is not recorded on this order, so the refund cannot be sent to the gateway yet";

/** The error string the app wrote before 267, which 138 then exhausted. */
const MISSING_ID = /payment id is missing/i;

function parkRefund(
  store: MockStore, params: Record<string, unknown>, uid: string | null, isService: boolean, h: Money267Helpers,
): RpcResult {
  // Service role only in Postgres (and finance staff through a definer).
  if (uid ? !h.hasScope("finance") : !isService) return fail("FORBIDDEN");

  const refund = store.rows("refunds").find((r) => r.id === params.p_refund_id);
  if (!refund) return fail("NOT_FOUND: refund not found");

  if (refund.status !== "pending" || refund.gateway_refund_id) {
    return ok({ refund_id: refund.id, parked: false, changed: false, state: refund.gateway_submit_state,
                reason: "only a pending refund that has not been sent can wait for a payment id" });
  }

  const order = store.rows("payment_orders").find((o) => o.id === refund.order_id);
  if (order?.gateway_payment_id) {
    if (refund.gateway_submit_state === "awaiting_payment_id") {
      Object.assign(refund, { gateway_submit_state: "queued", next_gateway_submit_at: nowIso(), gateway_submit_error: null });
      store.persist("refunds");
      h.writeAudit({
        actor_id: uid, actor_role: uid ? "admin" : "system", action: "refund.payment_reference_arrived",
        entity_type: "refund", entity_id: String(refund.id), metadata: { order_id: refund.order_id, requeued: true },
      });
      return ok({ refund_id: refund.id, parked: false, changed: true, state: "queued" });
    }
    return ok({ refund_id: refund.id, parked: false, changed: false, state: refund.gateway_submit_state });
  }

  if (refund.gateway_submit_state === "awaiting_payment_id") {
    return ok({ refund_id: refund.id, parked: true, changed: false, state: "awaiting_payment_id" });
  }

  const note = String(params.p_error ?? "").trim().slice(0, 1000) || PARK_NOTE;
  const previous = refund.gateway_submit_state ?? null;
  Object.assign(refund, {
    gateway_submit_state: "awaiting_payment_id",
    next_gateway_submit_at: null,
    last_gateway_submit_at: nowIso(),
    gateway_submit_error: note,
  });
  store.persist("refunds");
  h.writeAudit({
    actor_id: uid, actor_role: uid ? "admin" : "system", action: "refund.awaiting_payment_reference",
    entity_type: "refund", entity_id: String(refund.id), reason: note,
    metadata: { order_id: refund.order_id, amount_paise: refund.amount_paise,
                previous_state: previous, attempts: Number(refund.gateway_submit_attempts ?? 0) },
  });
  return ok({ refund_id: refund.id, parked: true, changed: true, state: "awaiting_payment_id",
              order_id: refund.order_id, amount_paise: refund.amount_paise });
}

function financeRefundsNeedingAttention(
  store: MockStore, params: Record<string, unknown>, uid: string | null, isService: boolean, h: Money267Helpers,
): RpcResult {
  if (uid) {
    const denied = h.requireScope("finance");
    if (denied) return denied;
  } else if (!isService) {
    return fail("FORBIDDEN");
  }
  const limit = Math.max(1, Math.min(Number(params.p_limit ?? 200), 500));
  const orders = store.rows("payment_orders");
  const rows = store.rows("refunds")
    .filter((f) => (f.reason_code === "duplicate_charge" && f.status !== "processed") || (!f.gateway_refund_id && (
      (f.status === "pending" && f.gateway_submit_state === "awaiting_payment_id")
      || (f.status === "failed" && f.gateway_submit_state === "exhausted" && MISSING_ID.test(String(f.gateway_submit_error ?? ""))))))
    .map((f) => {
      const o = orders.find((x) => x.id === f.order_id);
      return {
        refund_id: f.id,
        kind: f.reason_code === "duplicate_charge" ? "second_capture"
          : f.gateway_submit_state === "awaiting_payment_id" ? "awaiting_payment_id"
          : "exhausted_without_payment_id",
        order_id: f.order_id, amount_paise: Number(f.amount_paise ?? 0),
        status: f.status, state: f.gateway_submit_state, last_error: f.gateway_submit_error ?? null,
        attempts: Number(f.gateway_submit_attempts ?? 0), refund_payment_id: f.gateway_payment_id ?? null,
        created_at: f.created_at,
        waiting_since: f.last_gateway_submit_at ?? f.created_at,
        session_id: o?.session_id ?? null, learner_id: o?.learner_id ?? null,
        order_status: o?.status ?? null, gateway_order_id: o?.gateway_order_id ?? null,
        payment_reference_known: Boolean(o?.gateway_payment_id),
      };
    })
    .sort((a, b) => String(a.waiting_since).localeCompare(String(b.waiting_since))
      || String(a.refund_id).localeCompare(String(b.refund_id)))
    .slice(0, limit);
  return ok(rows);
}

/**
 * Mirrors `requeue_refunds_when_payment_reference_arrives`: called where
 * the mock sets an order's gateway_payment_id from nothing.
 */
export function requeueRefundsOnPaymentReferenceMock(
  store: MockStore, order: Row, writeAudit: (entry: Row) => void,
): void {
  if (!order.gateway_payment_id) return;
  const refunds = store.rows("refunds").filter((f) => f.order_id === order.id);
  const requeued: string[] = [];
  const revived: string[] = [];
  const notRevived: string[] = [];

  for (const f of refunds) {
    if (f.status === "pending" && !f.gateway_refund_id && f.gateway_submit_state === "awaiting_payment_id") {
      Object.assign(f, { gateway_submit_state: "queued", next_gateway_submit_at: nowIso(), gateway_submit_error: null });
      requeued.push(String(f.id));
    }
  }

  if (["paid_held", "partially_refunded", "released"].includes(String(order.status))) {
    const exhausted = refunds
      .filter((f) => f.status === "failed" && f.gateway_submit_state === "exhausted" && !f.gateway_refund_id
        && MISSING_ID.test(String(f.gateway_submit_error ?? "")))
      .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)) || String(a.id).localeCompare(String(b.id)));
    for (const f of exhausted) {
      const pending = refunds.filter((x) => x.status === "pending")
        .reduce((sum, x) => sum + Number(x.amount_paise ?? 0), 0);
      const room = Math.max(0, Number(order.amount_paise ?? 0) - Number(order.refunded_paise ?? 0) - pending);
      if (Number(f.amount_paise ?? 0) <= room) {
        Object.assign(f, { status: "pending", gateway_submit_state: "queued", gateway_submit_attempts: 0,
                           next_gateway_submit_at: nowIso(), gateway_submit_error: null });
        revived.push(String(f.id));
      } else {
        notRevived.push(String(f.id));
      }
    }
  }

  if (requeued.length || revived.length || notRevived.length) {
    store.persist("refunds");
    writeAudit({
      actor_id: null, actor_role: "system", action: "refund.payment_reference_arrived",
      entity_type: "payment_order", entity_id: String(order.id),
      metadata: { gateway_payment_id: order.gateway_payment_id, requeued, revived,
                  not_revived_balance_already_promised: notRevived },
    });
  }
}

// ── 7 · A second capture is given back, outside the order's books ─────

/** The order a refund of a SECOND capture belongs to (its payment is not the order's). */
export function orderOfSecondCaptureMock(store: MockStore, paymentId: string | null): Row | undefined {
  if (!paymentId) return undefined;
  const refund = store.rows("refunds").find((f) => f.gateway_payment_id === paymentId);
  return refund ? store.rows("payment_orders").find((o) => o.id === refund.order_id) : undefined;
}

/**
 * Mirrors the 267 already-captured branch of `record_payment_event` and
 * `queue_second_capture_refund`. Returns null when the order has not been
 * captured yet (the ordinary path runs), else the answer to return.
 */
export function capturedAlreadyMock(
  store: MockStore, order: Row, paymentId: string, amountPaise: number, externalId: string,
  event: Row | undefined, writeAudit: (entry: Row) => void,
): Record<string, unknown> | null {
  if (!order.gateway_payment_id) return null;
  const key = `second_capture:${paymentId}`;
  const refunds = store.rows("refunds");
  const same = order.gateway_payment_id === paymentId;
  if (same || refunds.some((f) => f.order_id === order.id && f.intent_key === key)) {
    if (event) {
      event.processed_at = nowIso();
      event.error = same ? "economic duplicate capture" : "economic duplicate second capture";
    }
    store.persist("payment_events");
    return { duplicate: true, moved_money: false, order_id: order.id };
  }

  const refundId = randomUUID();
  refunds.push({
    id: refundId, order_id: order.id, amount_paise: amountPaise,
    reason: "A second payment was captured for an order already paid; it goes back in full",
    status: "pending", requested_by: null, reason_code: "duplicate_charge",
    payee_user_id: order.payer_user_id ?? order.learner_id, intent_key: key,
    gateway_payment_id: paymentId, gateway_refund_id: null, gateway_submit_state: "queued",
    gateway_submit_attempts: 0, gateway_submit_max_attempts: 5, next_gateway_submit_at: nowIso(),
    created_at: nowIso(), processed_at: null,
  } satisfies Row);
  store.persist("refunds");
  writeAudit({
    actor_id: null, actor_role: "system", action: "refund.queued",
    entity_type: "payment_order", entity_id: String(order.id),
    reason: "A second payment was captured for an order already paid",
    metadata: { refund_id: refundId, amount_paise: amountPaise, reason_code: "duplicate_charge",
                intent_key: key, gateway_payment_id: paymentId, external_event_id: externalId,
                payee_user_id: order.payer_user_id ?? order.learner_id },
  });
  if (event) { event.processed_at = nowIso(); event.error = "second capture on a paid order; refund queued"; }
  store.persist("payment_events");
  writeAudit({
    actor_id: null, actor_role: "system", action: "payment.second_capture",
    entity_type: "payment_order", entity_id: String(order.id),
    metadata: { external_event_id: externalId, amount_paise: amountPaise, gateway_payment_id: paymentId,
                order_gateway_payment_id: order.gateway_payment_id, refund_id: refundId },
  });
  return { duplicate: false, moved_money: true, order_id: order.id, second_capture: true,
           refund_id: refundId, seated: false };
}

/** The only entry point rpc.ts routes to. */
export function money267RpcMock(
  store: MockStore, name: string, params: Record<string, unknown>,
  uid: string | null, isService: boolean, helpers: Money267Helpers,
): RpcResult {
  switch (name) {
    case "park_refund_awaiting_payment_reference": return parkRefund(store, params, uid, isService, helpers);
    case "finance_refunds_needing_attention": return financeRefundsNeedingAttention(store, params, uid, isService, helpers);
    default: return fail(`NOT_FOUND: no such function ${name}`);
  }
}
