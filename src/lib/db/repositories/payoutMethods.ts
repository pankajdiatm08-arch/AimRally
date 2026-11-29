/**
 * 283 — how a released payout reaches the partner, the partner's UPI ID,
 * payments recorded by hand, the automatic queue and the GST limit tracker.
 *
 * Every call is an RPC; the finance scope, the partner's own identity and
 * the service role are each checked in Postgres. Amounts are integer paise.
 */
import type {
  AutomaticPayoutQueueItem, GstTurnover, ManualPayoutRecord, PartnerPayoutSetup, Payout,
  PayoutMethod, PayoutMethodSettings, PayoutReceipt, PayoutToPay,
} from "../types";
import { asRows, assertOk, type Client } from "./support";

type ClientGetter = () => Promise<Client>;

const text = (v: unknown): string | null => (v == null ? null : String(v));
const num = (v: unknown): number => Number(v ?? 0);
const obj = (v: unknown): Record<string, unknown> =>
  ((typeof v === "string" ? JSON.parse(v) : v) ?? {}) as Record<string, unknown>;
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
const method = (v: unknown): PayoutMethod => (v === "manual" || v === "automatic" ? v : "route");
const day = (v: unknown): string => String(v ?? "").slice(0, 10);

export function payoutMethodsRepo(client: ClientGetter) {
  return {
    /** Finance. Raises CONFIGURATION_REQUIRED when the method cannot be read. */
    async settings(): Promise<PayoutMethodSettings> {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_payout_settings", {});
      assertOk(error);
      const r = obj(data);
      return {
        method: method(r.method),
        automaticSchedule: r.automatic_schedule === "after_class" ? "after_class" : "weekly",
        automaticWeekday: num(r.automatic_weekday) || 1,
        automaticDaysAfterClass: num(r.automatic_days_after_class),
        updatedAt: text(r.updated_at),
        updatedByName: text(r.updated_by_name),
      };
    },

    async setMethod(next: PayoutMethod, reason: string): Promise<{ method: PayoutMethod; previous: PayoutMethod; changed: boolean }> {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_set_payout_method", { p_method: next, p_reason: reason });
      assertOk(error);
      const r = obj(data);
      return { method: method(r.method), previous: method(r.previous), changed: r.changed === true };
    },

    async setAutomaticSchedule(input: {
      schedule: "weekly" | "after_class"; weekday: number; daysAfterClass: number; reason: string;
    }): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("admin_set_automatic_payout_schedule", {
        p_schedule: input.schedule, p_weekday: input.weekday,
        p_days_after_class: input.daysAfterClass, p_reason: input.reason,
      });
      assertOk(error);
    },

    async toPay(limit = 200): Promise<PayoutToPay[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_payouts_to_pay", { p_limit: limit });
      assertOk(error);
      return asRows<Record<string, unknown>>(data).map((r) => ({
        payoutId: String(r.payout_id),
        orderId: text(r.order_id),
        mentorId: String(r.mentor_id),
        mentorName: text(r.mentor_name),
        mentorUsername: text(r.mentor_username),
        sessionId: text(r.session_id),
        sessionTitle: text(r.session_title),
        tranche: num(r.tranche) || 1,
        grossPaise: num(r.gross_paise),
        owedPaise: num(r.owed_paise),
        releasedAt: String(r.released_at ?? ""),
        vpa: text(r.vpa),
        holdReasons: strings(r.hold_reasons),
      }));
    },

    async history(limit = 100): Promise<ManualPayoutRecord[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_manual_payout_history", { p_limit: limit });
      assertOk(error);
      return asRows<Record<string, unknown>>(data).map((r) => ({
        recordId: String(r.record_id),
        payoutId: String(r.payout_id),
        mentorId: String(r.mentor_id),
        mentorName: text(r.mentor_name),
        sessionTitle: text(r.session_title),
        amountPaise: num(r.amount_paise),
        reference: String(r.reference ?? ""),
        paidOn: day(r.paid_on),
        paidToVpa: String(r.paid_to_vpa ?? ""),
        recordedByName: text(r.recorded_by_name),
        recordedAt: String(r.recorded_at ?? ""),
      }));
    },

    /** Finance. Idempotent: the same payout and reference returns the same record (`created: false`). */
    async recordManualPayment(input: {
      payoutId: string; reference: string; amountPaise: number; paidOn: string; note?: string | null;
    }): Promise<{ recordId: string; payoutId: string; reference: string; amountPaise: number; paidOn: string; created: boolean }> {
      const sb = await client();
      const { data, error } = await sb.rpc("record_manual_payout", {
        p_payout_id: input.payoutId, p_reference: input.reference,
        p_amount_paise: input.amountPaise, p_paid_on: input.paidOn, p_note: input.note ?? null,
      });
      assertOk(error);
      const r = obj(data);
      return {
        recordId: String(r.record_id), payoutId: String(r.payout_id), reference: String(r.reference),
        amountPaise: num(r.amount_paise), paidOn: day(r.paid_on), created: r.created === true,
      };
    },

    /** Finance, or the service role: automatic payouts not yet paid, when each is due and what holds it. */
    async automaticQueue(limit = 200): Promise<AutomaticPayoutQueueItem[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("automatic_payout_queue", { p_limit: limit });
      assertOk(error);
      return asRows<Record<string, unknown>>(data).map((r) => ({
        payoutId: String(r.payout_id),
        mentorId: String(r.mentor_id),
        mentorName: text(r.mentor_name),
        sessionTitle: text(r.session_title),
        tranche: num(r.tranche) || 1,
        owedPaise: num(r.owed_paise),
        status: (["pending", "processing", "paid", "failed"].includes(String(r.status)) ? r.status : "pending") as Payout["status"],
        attempts: num(r.attempts),
        dueAt: text(r.due_at),
        isDue: r.is_due === true,
        holdReasons: strings(r.hold_reasons),
        hasUpi: r.has_upi === true,
      }));
    },

    /** Service role only. Claims due, unheld automatic payouts that have a UPI ID. */
    async claimDueAutomatic(limit = 50): Promise<Array<{ payoutId: string; mentorId: string; owedPaise: number; vpa: string }>> {
      const sb = await client();
      const { data, error } = await sb.rpc("claim_due_automatic_payouts", { p_limit: limit });
      assertOk(error);
      const rows = typeof data === "string" ? JSON.parse(data) : data;
      return (Array.isArray(rows) ? rows as Record<string, unknown>[] : []).map((r) => ({
        payoutId: String(r.payout_id), mentorId: String(r.mentor_id),
        owedPaise: num(r.owed_paise), vpa: String(r.vpa ?? ""),
      }));
    },

    /** The partner's own. */
    async mySetup(): Promise<PartnerPayoutSetup> {
      const sb = await client();
      const { data, error } = await sb.rpc("my_payout_setup", {});
      assertOk(error);
      const r = obj(data);
      return { vpa: text(r.vpa), usesUpi: r.uses_upi === true, methodKnown: r.method_known === true };
    },

    async setMyUpi(vpa: string): Promise<{ vpa: string; changed: boolean }> {
      const sb = await client();
      const { data, error } = await sb.rpc("set_my_payout_upi", { p_vpa: vpa });
      assertOk(error);
      const r = obj(data);
      return { vpa: String(r.vpa ?? ""), changed: r.changed === true };
    },

    async myReceipts(): Promise<PayoutReceipt[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("my_payout_receipts", {});
      assertOk(error);
      return asRows<Record<string, unknown>>(data).map((r) => ({
        payoutId: String(r.payout_id), payoutMethod: method(r.payout_method),
        paidOn: day(r.paid_on), referenceLast4: String(r.reference_last4 ?? ""),
      }));
    },

    /** Finance. `on` (YYYY-MM-DD) picks the financial year; today in India by default. */
    async gstTurnover(on: string | null = null): Promise<GstTurnover> {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_gst_turnover", { p_on: on });
      assertOk(error);
      const r = obj(data);
      const level = String(r.level);
      return {
        financialYear: String(r.financial_year ?? ""),
        fromDate: day(r.from_date),
        toDate: day(r.to_date),
        capturedPaise: num(r.captured_paise),
        refundedPaise: num(r.refunded_paise),
        netPaise: num(r.net_paise),
        thresholdPaise: num(r.threshold_paise),
        usedBps: num(r.used_bps),
        level: level === "warning" || level === "urgent" || level === "over" ? level : "ok",
      };
    },

    async setGstThreshold(thresholdPaise: number, reason: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("admin_set_gst_threshold", { p_threshold_paise: thresholdPaise, p_reason: reason });
      assertOk(error);
    },
  };
}

export type PayoutMethodsRepo = ReturnType<typeof payoutMethodsRepo>;
