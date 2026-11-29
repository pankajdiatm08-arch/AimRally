/**
 * ═══════════════════════════════════════════════════════════════════════
 *  Mock mirror of migration 283 — the payout method, UPI IDs, payments
 *  recorded by hand, the automatic queue and the GST limit tracker
 * ═══════════════════════════════════════════════════════════════════════
 *  Its own module, as 265 and 267's are: rpc.ts routes here and is edited
 *  by several people at once. Same codes, same order and same words as the
 *  SQL; where the two differ the SQL is authoritative. The pure rules
 *  (UPI ID shape, schedule, GST level) are `@/lib/payments/payoutMethods`.
 */
import { randomUUID } from "crypto";
import type { MockStore, Row } from "./store";
import {
  gstLevel, indianFinancialYearRange, indiaDay, indiaToday, normaliseReference, normaliseVpa,
  payoutScheduleDueAt, vpaRefusal,
} from "@/lib/payments/payoutMethods";

type RpcResult = { data: unknown; error: { message: string } | null };

const fail = (message: string): RpcResult => ({ data: null, error: { message } });
const ok = (data: unknown): RpcResult => ({ data, error: null });
const nowIso = (): string => new Date().toISOString();
const REFERENCE_SHAPE = /^[A-Z0-9][A-Z0-9/-]{5,39}$/;
const UNREADABLE = "CONFIGURATION_REQUIRED: the payout method cannot be read, so no money moves";

export type PayoutMethodsHelpers = {
  writeAudit: (entry: Row) => void;
  /** Mirrors `require_scope`: an error to return, or null when permitted. */
  requireScope: (scope: string) => RpcResult | null;
};

export const PAYOUT_METHODS_RPCS = new Set([
  "admin_payout_settings", "admin_set_payout_method", "admin_set_automatic_payout_schedule",
  "admin_payouts_to_pay", "admin_manual_payout_history", "record_manual_payout",
  "automatic_payout_queue", "claim_due_automatic_payouts", "my_payout_setup", "set_my_payout_upi",
  "my_payout_receipts", "admin_gst_turnover", "admin_set_gst_threshold",
]);

/**
 * The settings row. ⚠️  AN EMPTY TABLE HERE IS A STORE BUILT BY HAND IN A
 * TEST, where 283's seed row never ran — so it reads as that seed row
 * (route). Postgres cannot lose the row (a delete trigger refuses) and
 * refuses every release without it; `pglite/payoutMethods283.test.ts`
 * proves that on real Postgres. A row that IS present but unreadable
 * (a method that is not one of the three) refuses here as there.
 */
function settingsRow(store: MockStore): Row | undefined {
  const rows = store.rows("payout_method_settings");
  if (rows.length === 0) {
    rows.push({ id: true, method: "route", automatic_schedule: "weekly", automatic_weekday: 1,
      automatic_days_after_class: 7, updated_by: null, updated_at: nowIso() });
  }
  return rows[0];
}

/** The GST threshold row; an empty table reads as the seed row (₹20,00,000), as above. */
function gstRow(store: MockStore): Row | undefined {
  const rows = store.rows("gst_limit_settings");
  if (rows.length === 0) rows.push({ id: true, threshold_paise: 200_000_000, updated_by: null, updated_at: nowIso() });
  return rows[0];
}

/** `payout_method_in_force()`: the method, or null when it cannot be read (the caller refuses). */
export function payoutMethodInForceMock(store: MockStore): "route" | "manual" | "automatic" | null {
  const m = settingsRow(store)?.method;
  return m === "route" || m === "manual" || m === "automatic" ? m : null;
}

/** A row written before 283 has no method; Route was the only one there was. */
export function payoutMethodOfRow(p: Row): string {
  return p.payout_method == null || p.payout_method === "" ? "route" : String(p.payout_method);
}

/** `payout_hold_reasons(id)`. */
export function payoutHoldReasonsMock(store: MockStore, p: Row): string[] {
  const out: string[] = [];
  if (p.order_id && store.rows("refunds").some((r) => r.order_id === p.order_id && r.status === "pending")) {
    out.push("a refund request is open on this order");
  }
  if (p.session_id && store.rows("session_disputes").some(
    (d) => d.session_id === p.session_id && (d.status === "gathering" || d.status === "open"))) {
    out.push("a dispute is open on this class");
  }
  if (store.rows("recovery_cases").some((c) => c.mentor_id === p.mentor_id && c.status === "open")) {
    out.push("a recovery case is open against this partner");
  }
  if (store.rows("payout_accounts").some((a) => a.user_id === p.mentor_id && a.payouts_held === true)) {
    out.push("payouts are held for this partner");
  }
  return out;
}

function dueAt(store: MockStore, p: Row): Date | null {
  const s = settingsRow(store);
  if (!s) return null;
  const session = store.rows("sessions").find((x) => x.id === p.session_id);
  return payoutScheduleDueAt({
    releasedAt: new Date(String(p.created_at ?? nowIso())),
    completedAt: session?.completed_at ? new Date(String(session.completed_at)) : null,
    schedule: s.automatic_schedule === "after_class" ? "after_class" : "weekly",
    weekday: Number(s.automatic_weekday ?? 1),
    days: Number(s.automatic_days_after_class ?? 7),
  });
}

const vpaOf = (store: MockStore, uid: unknown): string | null => {
  const v = store.rows("partner_payout_upi").find((u) => u.user_id === uid)?.vpa;
  return v == null || v === "" ? null : String(v);
};
const nameOf = (store: MockStore, uid: unknown): string | null => {
  const n = store.rows("profiles").find((p) => p.id === uid)?.full_name;
  return n == null ? null : String(n);
};
const titleOf = (store: MockStore, sid: unknown): string | null => {
  const t = store.rows("sessions").find((s) => s.id === sid)?.title;
  return t == null ? null : String(t);
};
const owedOf = (p: Row): number => Number(p.net_paise ?? p.amount_paise ?? 0);
const isMentor = (store: MockStore, uid: string): boolean =>
  store.rows("role_memberships").some((m) => m.user_id === uid && m.role === "mentor" && m.status === "active");

export function payoutMethodsRpcMock(
  store: MockStore, name: string, params: Record<string, unknown>, uid: string | null,
  isService: boolean, h: PayoutMethodsHelpers,
): RpcResult {
  switch (name) {
    case "admin_payout_settings": {
      const denied = h.requireScope("finance");
      if (denied) return denied;
      const s = settingsRow(store);
      if (!s || !payoutMethodInForceMock(store)) return fail(UNREADABLE);
      return ok({
        method: s.method, automatic_schedule: s.automatic_schedule ?? "weekly",
        automatic_weekday: Number(s.automatic_weekday ?? 1),
        automatic_days_after_class: Number(s.automatic_days_after_class ?? 7),
        updated_at: s.updated_at ?? null, updated_by_name: s.updated_by ? nameOf(store, s.updated_by) : null,
      });
    }

    case "admin_set_payout_method": {
      const denied = h.requireScope("finance");
      if (denied) return denied;
      const next = String(params.p_method ?? "");
      if (!["route", "manual", "automatic"].includes(next)) {
        return fail("VALIDATION_FAILED: the payout method is route, manual or automatic");
      }
      const reason = String(params.p_reason ?? "").trim();
      if (reason.length < 5) return fail("REASON_REQUIRED: say why the payout method is changing");
      const s = settingsRow(store);
      const prev = payoutMethodInForceMock(store);
      if (!s || !prev) return fail(UNREADABLE);
      if (prev === next) return ok({ method: next, previous: prev, changed: false });
      Object.assign(s, { method: next, updated_by: uid, updated_at: nowIso() });
      store.persist("payout_method_settings");
      h.writeAudit({
        actor_id: uid, actor_role: "admin", action: "payout.method_changed", entity_type: "payout_method_settings",
        entity_id: "payout_method", reason, metadata: { from: prev, to: next },
      });
      return ok({ method: next, previous: prev, changed: true });
    }

    case "admin_set_automatic_payout_schedule": {
      const denied = h.requireScope("finance");
      if (denied) return denied;
      const schedule = String(params.p_schedule ?? "");
      const weekday = Number(params.p_weekday);
      const days = Number(params.p_days_after_class);
      if (!["weekly", "after_class"].includes(schedule)) return fail("VALIDATION_FAILED: the schedule is weekly or after_class");
      if (!Number.isInteger(weekday) || weekday < 1 || weekday > 7) return fail("VALIDATION_FAILED: the weekday is 1 (Monday) to 7 (Sunday)");
      if (!Number.isInteger(days) || days < 0 || days > 60) return fail("VALIDATION_FAILED: days after the class is 0 to 60");
      const reason = String(params.p_reason ?? "").trim();
      if (reason.length < 5) return fail("REASON_REQUIRED: say why the payout schedule is changing");
      const s = settingsRow(store);
      if (!s) return fail("CONFIGURATION_REQUIRED: the payout schedule cannot be read, so no money moves");
      const from = { schedule: s.automatic_schedule, weekday: s.automatic_weekday, days_after_class: s.automatic_days_after_class };
      Object.assign(s, { automatic_schedule: schedule, automatic_weekday: weekday, automatic_days_after_class: days, updated_by: uid, updated_at: nowIso() });
      store.persist("payout_method_settings");
      h.writeAudit({
        actor_id: uid, actor_role: "admin", action: "payout.schedule_changed", entity_type: "payout_method_settings",
        entity_id: "automatic_schedule", reason, metadata: { from, to: { schedule, weekday, days_after_class: days } },
      });
      return ok({ schedule, weekday, days_after_class: days });
    }

    case "admin_payouts_to_pay": {
      const denied = h.requireScope("finance");
      if (denied) return denied;
      const rows = store.rows("payouts")
        .filter((p) => payoutMethodOfRow(p) === "manual" && p.status === "pending")
        .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
        .map((p) => {
          const profile = store.rows("profiles").find((x) => x.id === p.mentor_id);
          return {
            payout_id: p.id, order_id: p.order_id ?? null, mentor_id: p.mentor_id,
            mentor_name: profile?.full_name ?? null, mentor_username: profile?.username ?? null,
            session_id: p.session_id ?? null, session_title: titleOf(store, p.session_id), tranche: Number(p.tranche ?? 1),
            gross_paise: Number(p.amount_paise), owed_paise: owedOf(p), released_at: p.created_at,
            vpa: vpaOf(store, p.mentor_id), hold_reasons: payoutHoldReasonsMock(store, p),
          };
        });
      return ok(rows.slice(0, Math.max(1, Math.min(Number(params.p_limit ?? 200), 500))));
    }

    case "admin_manual_payout_history": {
      const denied = h.requireScope("finance");
      if (denied) return denied;
      const rows = [...store.rows("manual_payout_payments")]
        .sort((a, b) => String(b.recorded_at).localeCompare(String(a.recorded_at)))
        .map((m) => {
          const p = store.rows("payouts").find((x) => x.id === m.payout_id);
          return {
            record_id: m.id, payout_id: m.payout_id, mentor_id: p?.mentor_id ?? null, mentor_name: nameOf(store, p?.mentor_id),
            session_title: titleOf(store, p?.session_id), amount_paise: Number(m.amount_paise), reference: m.reference,
            paid_on: m.paid_on, paid_to_vpa: m.paid_to_vpa, recorded_by_name: nameOf(store, m.recorded_by), recorded_at: m.recorded_at,
          };
        });
      return ok(rows.slice(0, Math.max(1, Math.min(Number(params.p_limit ?? 100), 500))));
    }

    case "record_manual_payout": {
      const denied = h.requireScope("finance");
      if (denied) return denied;
      const ref = normaliseReference(String(params.p_reference ?? ""));
      const amount = Number(params.p_amount_paise);
      const paidOn = params.p_paid_on == null ? "" : String(params.p_paid_on).slice(0, 10);
      const note = params.p_note == null ? null : String(params.p_note);
      if (!REFERENCE_SHAPE.test(ref)) return fail("VALIDATION_FAILED: the reference is the UTR or UPI reference number of the transfer");
      if (!Number.isInteger(amount) || amount <= 0) return fail("VALIDATION_FAILED: the amount is in paise and above zero");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn)) return fail("VALIDATION_FAILED: the day it was paid is required");
      if (note != null && note.length > 500) return fail("VALIDATION_FAILED: the note is at most 500 characters");

      const payout = store.rows("payouts").find((p) => p.id === params.p_payout_id);
      if (!payout) return fail("NOT_FOUND: no such payout");
      if (payout.mentor_id === uid) return fail("FORBIDDEN: you cannot record a payment made to yourself");

      const records = store.rows("manual_payout_payments");
      const same = records.find((m) => m.payout_id === payout.id && m.reference === ref);
      if (same) {
        if (Number(same.amount_paise) !== amount) {
          return fail(`AMOUNT_MISMATCH: this payment was recorded for ${same.amount_paise} paise`);
        }
        return ok({ record_id: same.id, payout_id: payout.id, reference: same.reference,
          amount_paise: Number(same.amount_paise), paid_on: same.paid_on, created: false });
      }
      if (records.some((m) => m.payout_id === payout.id)) {
        return fail("CONFLICT: this payout is already recorded as paid under another reference");
      }
      if (records.some((m) => m.reference === ref)) {
        return fail("CONFLICT: that reference is already recorded against another payout");
      }
      const method = payoutMethodOfRow(payout);
      if (method !== "manual") return fail(`CONFLICT: this payout was released to be paid by ${method}, not by hand`);
      if (payout.status !== "pending") return fail("CONFLICT: only a payout waiting to be paid can be recorded as paid");
      const owed = owedOf(payout);
      if (amount !== owed) return fail(`AMOUNT_MISMATCH: the ledger owes ${owed} paise for this payout`);
      if (paidOn > indiaToday()) return fail("VALIDATION_FAILED: the day it was paid cannot be in the future");
      if (paidOn < indiaDay(new Date(String(payout.created_at ?? nowIso())))) {
        return fail("VALIDATION_FAILED: the day it was paid cannot be before the payout was released");
      }
      const vpa = vpaOf(store, payout.mentor_id);
      if (!vpa) return fail("CONFLICT: the partner has not added a UPI ID, so there is nowhere on record to have paid");

      const id = randomUUID();
      const trimmed = note?.trim() || null;
      records.push({ id, payout_id: payout.id, reference: ref, amount_paise: amount, paid_on: paidOn,
        paid_to_vpa: vpa, note: trimmed, recorded_by: uid, recorded_at: nowIso() });
      store.persist("manual_payout_payments");
      // Noon in India on the day paid, never later than now.
      const noon = Date.parse(`${paidOn}T12:00:00+05:30`);
      Object.assign(payout, { status: "paid", paid_at: new Date(Math.min(Date.now(), noon)).toISOString(),
        failure_reason: null, next_retry_at: null });
      store.persist("payouts");
      h.writeAudit({
        actor_id: uid, actor_role: "admin", action: "payout.manual_payment_recorded", entity_type: "payout",
        entity_id: String(payout.id), reason: trimmed,
        metadata: { record_id: id, reference: ref, amount_paise: amount, paid_on: paidOn, paid_to_vpa: vpa,
                    mentor_id: payout.mentor_id, order_id: payout.order_id ?? null, payout_method: "manual" },
      });
      return ok({ record_id: id, payout_id: payout.id, reference: ref, amount_paise: amount, paid_on: paidOn, created: true });
    }

    case "automatic_payout_queue": {
      if (!isService) {
        const denied = h.requireScope("finance");
        if (denied) return denied;
      }
      const now = Date.now();
      const rows = store.rows("payouts")
        .filter((p) => payoutMethodOfRow(p) === "automatic" && ["pending", "processing", "failed"].includes(String(p.status)))
        .map((p) => {
          const due = dueAt(store, p);
          return {
            payout_id: p.id, mentor_id: p.mentor_id, mentor_name: nameOf(store, p.mentor_id), session_id: p.session_id ?? null,
            session_title: titleOf(store, p.session_id), tranche: Number(p.tranche ?? 1), owed_paise: owedOf(p),
            status: p.status, attempts: Number(p.attempts ?? 0), due_at: due?.toISOString() ?? null,
            is_due: due != null && due.getTime() <= now, hold_reasons: payoutHoldReasonsMock(store, p),
            has_upi: vpaOf(store, p.mentor_id) != null,
          };
        })
        .sort((a, b) => String(a.due_at).localeCompare(String(b.due_at)));
      return ok(rows.slice(0, Math.max(1, Math.min(Number(params.p_limit ?? 200), 500))));
    }

    case "claim_due_automatic_payouts": {
      if (!isService) return fail("FORBIDDEN");
      if (!payoutMethodInForceMock(store)) return fail(UNREADABLE);
      const now = Date.now();
      const staleMs = 15 * 60_000;
      const claimed = store.rows("payouts").filter((p) => {
        if (payoutMethodOfRow(p) !== "automatic") return false;
        if (Number(p.attempts ?? 0) >= Number(p.max_attempts ?? 3)) return false;
        const retryDue = p.next_retry_at == null || Date.parse(String(p.next_retry_at)) <= now;
        const stale = p.last_attempt_at != null && Date.parse(String(p.last_attempt_at)) <= now - staleMs;
        if (!(p.status === "pending" || (p.status === "failed" && retryDue) || (p.status === "processing" && stale))) return false;
        const due = dueAt(store, p);
        return due != null && due.getTime() <= now && payoutHoldReasonsMock(store, p).length === 0
          && vpaOf(store, p.mentor_id) != null;
      }).slice(0, Math.max(1, Math.min(Number(params.p_limit ?? 50), 200)));
      for (const p of claimed) Object.assign(p, { status: "processing", last_attempt_at: nowIso() });
      if (claimed.length) store.persist("payouts");
      return ok(claimed.map((p) => ({ payout_id: p.id, mentor_id: p.mentor_id, order_id: p.order_id ?? null,
        owed_paise: owedOf(p), attempts: Number(p.attempts ?? 0), vpa: vpaOf(store, p.mentor_id) })));
    }

    case "my_payout_setup": {
      if (!uid) return fail("UNAUTHENTICATED");
      const method = payoutMethodInForceMock(store);
      return ok({ vpa: vpaOf(store, uid), uses_upi: method === "manual" || method === "automatic", method_known: method != null });
    }

    case "set_my_payout_upi": {
      if (!uid) return fail("UNAUTHENTICATED");
      if (!isMentor(store, uid)) return fail("FORBIDDEN: only a partner adds a payout UPI ID");
      const vpa = normaliseVpa(String(params.p_vpa ?? ""));
      const refusal = vpaRefusal(vpa);
      if (refusal) return fail(refusal);
      const rows = store.rows("partner_payout_upi");
      const existing = rows.find((u) => u.user_id === uid);
      const prev = existing?.vpa == null ? null : String(existing.vpa);
      if (prev === vpa) return ok({ vpa, changed: false });
      if (existing) Object.assign(existing, { vpa, updated_at: nowIso() });
      else rows.push({ user_id: uid, vpa, created_at: nowIso(), updated_at: nowIso() });
      store.persist("partner_payout_upi");
      h.writeAudit({ actor_id: uid, actor_role: "mentor", action: "payout_upi.set", entity_type: "profile",
        entity_id: uid, metadata: { vpa, previous_vpa: prev } });
      return ok({ vpa, changed: true });
    }

    case "my_payout_receipts": {
      const mine = new Map(store.rows("payouts").filter((p) => p.mentor_id === uid).map((p) => [p.id, p]));
      return ok(store.rows("manual_payout_payments")
        .filter((m) => mine.has(m.payout_id))
        .sort((a, b) => String(b.paid_on).localeCompare(String(a.paid_on)))
        .map((m) => ({ payout_id: m.payout_id, payout_method: payoutMethodOfRow(mine.get(m.payout_id)!),
          paid_on: m.paid_on, reference_last4: String(m.reference).slice(-4) })));
    }

    case "admin_gst_turnover": {
      const denied = h.requireScope("finance");
      if (denied) return denied;
      const threshold = Number(gstRow(store)?.threshold_paise ?? 0);
      if (!(threshold > 0)) return fail("CONFIGURATION_REQUIRED: the GST threshold cannot be read");
      const on = params.p_on == null ? indiaToday() : String(params.p_on).slice(0, 10);
      const fy = indianFinancialYearRange(on);
      const inYear = (iso: unknown) => {
        if (iso == null || iso === "") return false;
        const d = indiaDay(new Date(String(iso)));
        return d >= fy.from && d <= fy.to;
      };
      const captured = store.rows("payment_orders")
        .filter((o) => inYear(o.paid_at) && ["paid_held", "released", "partially_refunded", "refunded"].includes(String(o.status)))
        .reduce((s, o) => s + Number(o.amount_paise ?? 0), 0);
      const refunded = store.rows("refunds")
        .filter((r) => r.status === "processed" && (r.gateway_payment_id == null || r.gateway_payment_id === "")
          && inYear(r.processed_at ?? r.created_at))
        .reduce((s, r) => s + Number(r.amount_paise ?? 0), 0);
      const net = captured - refunded;
      const usedBps = Math.floor((Math.max(net, 0) * 10_000) / threshold);
      return ok({ financial_year: fy.label, from_date: fy.from, to_date: fy.to, captured_paise: captured,
        refunded_paise: refunded, net_paise: net, threshold_paise: threshold, used_bps: usedBps, level: gstLevel(usedBps) });
    }

    case "admin_set_gst_threshold": {
      const denied = h.requireScope("finance");
      if (denied) return denied;
      const next = Number(params.p_threshold_paise);
      if (!Number.isInteger(next) || next < 10_000_000 || next > 1_000_000_000) {
        return fail("VALIDATION_FAILED: the threshold is between 1 lakh and 1 crore rupees, in paise");
      }
      const reason = String(params.p_reason ?? "").trim();
      if (reason.length < 5) return fail("REASON_REQUIRED: say why the GST threshold is changing");
      const row = gstRow(store);
      if (!row) return fail("CONFIGURATION_REQUIRED: the GST threshold cannot be read");
      const prev = Number(row.threshold_paise);
      Object.assign(row, { threshold_paise: next, updated_by: uid, updated_at: nowIso() });
      store.persist("gst_limit_settings");
      h.writeAudit({ actor_id: uid, actor_role: "admin", action: "gst.threshold_changed", entity_type: "gst_limit_settings",
        entity_id: "threshold", reason, metadata: { from_paise: prev, to_paise: next } });
      return ok({ threshold_paise: next, previous_paise: prev });
    }
  }
  return fail(`NOT_FOUND: no mock for ${name}`);
}
