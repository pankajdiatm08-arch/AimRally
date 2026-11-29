/**
 * ═══════════════════════════════════════════════════════════════════════
 *  283 — HOW A RELEASED PAYOUT REACHES THE PARTNER: THE PURE RULES
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  Postgres is authoritative (migration 283). These are the same rules,
 *  word for word, for the three places that need them without a database
 *  round trip: Zod at the boundary, the mock driver, and the screens.
 *  `payoutMethods.test.ts` pins each one to the SQL's behaviour.
 *
 *  ⚠️  RULE 9. A partner is paid at a UPI ID (VPA) and nothing else. A VPA
 *      of the `<account>@<ifsc>.ifsc.npci` form carries an account number
 *      and an IFSC, and a handle of 9–18 digits that is not a mobile number
 *      is an account number: both are refused, here and in the database.
 */
import type { AutomaticPayoutSchedule, GstTurnoverLevel, PayoutMethod } from "@/lib/db/types";
import { indiaCalendarDay } from "@/lib/format/financialYear";

export const PAYOUT_METHODS: readonly PayoutMethod[] = ["route", "manual", "automatic"];

export const PAYOUT_METHOD_LABEL: Record<PayoutMethod, string> = {
  route: "Razorpay Route (split at payment)",
  manual: "Manual (we pay each partner's UPI ID)",
  automatic: "Automatic (payout account, on a schedule)",
};

export const PAYOUT_METHOD_DETAIL: Record<PayoutMethod, string> = {
  route: "Each released payout is sent to the partner's Razorpay linked account. Needs Route on the Razorpay account.",
  manual: "Each released payout waits under Tutors to pay. Pay the partner's UPI ID from the business account, then record the reference here.",
  automatic: "Released payouts are sent through a payout account on the schedule below, and held while a refund request or dispute is open. Needs a payout account, which is not connected yet.",
};

const VPA_SHAPE = /^[a-z0-9][a-z0-9._-]{1,99}@[a-z][a-z0-9]{1,49}$/;
/** 286: an Indian mobile number linked to UPI — any UPI app can pay it. */
const UPI_NUMBER_SHAPE = /^[6-9][0-9]{9}$/;
const REFERENCE_SHAPE = /^[A-Z0-9][A-Z0-9/-]{5,39}$/;

/**
 * As the database stores it (`normalise_payout_upi`, 286): lower case, no
 * spaces. A UPI number also loses the separators and the +91 / 0 people type
 * out of habit, so "+91 98765-43210" and "9876543210" are the same payee.
 */
export function normaliseVpa(input: string): string {
  const s = input.replace(/\s/g, "").toLowerCase();
  if (s.includes("@")) return s;
  const digits = s.replace(/[-()]/g, "");
  const m = /^(?:\+?91|0)?([0-9]{10})$/.exec(digits);
  return m ? m[1]! : digits;
}

export type UpiKind = "upi_id" | "upi_number";

/** Run only on a value `vpaRefusal` accepted. */
export function upiKind(vpa: string): UpiKind {
  return vpa.includes("@") ? "upi_id" : "upi_number";
}

/**
 * Why this UPI ID or UPI number is refused, in the database's words, or
 * null. Mirrors `set_my_payout_upi` and `enforce_upi_is_not_bank_details`
 * (283, widened to UPI numbers by 286).
 */
export function vpaRefusal(input: string): string | null {
  const vpa = normaliseVpa(input);
  if (!vpa.includes("@")) {
    if (UPI_NUMBER_SHAPE.test(vpa)) return null;
    if (/^[0-9]{10}$/.test(vpa)) return "VALIDATION_FAILED: a mobile number starts with 6, 7, 8 or 9";
    if (/^[0-9]{9,18}$/.test(vpa)) {
      return "VALIDATION_FAILED: that looks like a bank account number - use the UPI ID from your UPI app";
    }
    return "VALIDATION_FAILED: enter a UPI ID like name@bank, or the 10-digit mobile number linked to your UPI";
  }
  if (!VPA_SHAPE.test(vpa)) {
    // `…@sbin0001234.ifsc.npci` fails the shape (a dot after the @) before
    // the account-number check can name it, exactly as in Postgres.
    return "VALIDATION_FAILED: a UPI ID looks like name@bank";
  }
  const handle = vpa.split("@")[0]!;
  if (/ifsc|npci/i.test(vpa)) {
    return "VALIDATION_FAILED: that UPI ID carries a bank account number - use the UPI ID from your UPI app";
  }
  if (/^[0-9]{9,18}$/.test(handle) && !/^[0-9]{10}$/.test(handle) && !/^91[0-9]{10}$/.test(handle)) {
    return "VALIDATION_FAILED: that looks like a bank account number - use the UPI ID from your UPI app";
  }
  if (/^[a-z]{5}[0-9]{4}[a-z]$/i.test(handle)) {
    return "VALIDATION_FAILED: that looks like a PAN - never enter it here";
  }
  return null;
}

/** The UTR or UPI reference as stored: upper case, no spaces. */
export function normaliseReference(input: string): string {
  return input.replace(/\s/g, "").toUpperCase();
}

export function referenceIsValid(input: string): boolean {
  return REFERENCE_SHAPE.test(normaliseReference(input));
}

/** "…1234": what a partner is shown of the reference. */
export function referenceTail(reference: string): string {
  return `…${reference.slice(-4)}`;
}

/** Today's date in India, YYYY-MM-DD. A payment day is an Indian day. */
export function indiaToday(now: Date = new Date()): string {
  return indiaCalendarDay(now);
}

/** The Indian calendar day of an instant, YYYY-MM-DD. */
export function indiaDay(instant: Date): string {
  return indiaToday(instant);
}

const IST_OFFSET_MS = 330 * 60_000;

/**
 * When an automatic payout falls due. Mirrors `payout_schedule_due_at` (283):
 *   weekly       00:00 Asia/Kolkata on the first `weekday` (ISO, 1 = Monday)
 *                on or after the day it was released
 *   after_class  `days` days after the class completed (released, if none)
 * Asia/Kolkata has no daylight saving, so a fixed offset is exact.
 */
export function payoutScheduleDueAt(input: {
  releasedAt: Date;
  completedAt: Date | null;
  schedule: AutomaticPayoutSchedule;
  weekday: number;
  days: number;
}): Date {
  if (input.schedule === "after_class") {
    const from = input.completedAt ?? input.releasedAt;
    return new Date(from.getTime() + Math.max(0, input.days) * 86_400_000);
  }
  // The released instant as an Indian wall-clock date.
  const ist = new Date(input.releasedAt.getTime() + IST_OFFSET_MS);
  const isoDow = ((ist.getUTCDay() + 6) % 7) + 1;
  const ahead = (input.weekday - isoDow + 7) % 7;
  const midnightIst = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + ahead) - IST_OFFSET_MS;
  return new Date(midnightIst);
}

export const WEEKDAYS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 1, label: "Monday" }, { value: 2, label: "Tuesday" }, { value: 3, label: "Wednesday" },
  { value: 4, label: "Thursday" }, { value: 5, label: "Friday" }, { value: 6, label: "Saturday" },
  { value: 7, label: "Sunday" },
];

/** The tracker's level for a share of the threshold. Mirrors `admin_gst_turnover`. */
export function gstLevel(usedBps: number): GstTurnoverLevel {
  if (usedBps >= 10_000) return "over";
  if (usedBps >= 9_000) return "urgent";
  if (usedBps >= 7_500) return "warning";
  return "ok";
}

/**
 * The refusals 283's functions raise, as the sentence a person is shown.
 * Matched by their exact wording, so driver text that is not one of these
 * (a constraint name, an internal error) is never passed through.
 */
const REFUSAL_COPY: ReadonlyArray<readonly [RegExp, string | ((m: RegExpMatchArray) => string)]> = [
  [/the partner has not added a UPI ID/, "This partner has not added a UPI ID yet, so there is nowhere on record to have paid. Ask them to add one under Getting paid."],
  [/that reference is already recorded against another payout/, "That reference is already recorded against another payout. Check the reference and try again."],
  [/this payout is already recorded as paid under another reference/, "This payout is already recorded as paid under a different reference."],
  [/the ledger owes (\d+) paise/, (m) => `The amount must be exactly what is owed: ₹${(Number(m[1]) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2 })}.`],
  [/this payment was recorded for (\d+) paise/, (m) => `This payment is already recorded, for ₹${(Number(m[1]) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2 })}.`],
  [/you cannot record a payment made to yourself/, "You cannot record a payment made to yourself. Ask another finance admin."],
  [/this payout was released to be paid by (\w+), not by hand/, (m) => `This payout was released to be paid by ${m[1]}, not by hand, so it cannot be recorded here.`],
  [/only a payout waiting to be paid can be recorded as paid/, "Only a payout that is waiting to be paid can be recorded as paid."],
  [/the day it was paid cannot be in the future/, "The payment date cannot be in the future."],
  [/the day it was paid cannot be before the payout was released/, "The payment date cannot be before the payout was released."],
  [/the reference is the UTR or UPI reference number/, "Enter the UTR or UPI reference number of the transfer."],
  [/a UPI ID looks like name@bank/, "A UPI ID looks like name@bank, for example yourname@okaxis."],
  [/enter a UPI ID like name@bank, or the 10-digit mobile number/, "Enter a UPI ID like yourname@okaxis, or the 10-digit mobile number linked to your UPI."],
  [/a mobile number starts with 6, 7, 8 or 9/, "A mobile number starts with 6, 7, 8 or 9. Check the number, or use your UPI ID instead."],
  [/that UPI ID carries a bank account number/, "That UPI ID contains a bank account number. Use the UPI ID shown in your UPI app instead."],
  [/that looks like a bank account number/, "That looks like a bank account number. Use the UPI ID shown in your UPI app instead."],
  [/that looks like a PAN/, "That looks like a PAN. Never enter it here; use your UPI ID."],
  [/only a partner adds a payout UPI ID/, "Only a partner can add a payout UPI ID."],
  [/the payout method cannot be read/, "The payout method cannot be read, so nothing was released. Nothing has moved."],
  [/Automatic payouts need a payout account/, "Automatic payouts need a payout account, which is not connected. Nothing was released. Choose Manual or Route under Payout method."],
  [/the GST threshold cannot be read/, "The GST threshold cannot be read."],
];

export function payoutRefusalCopy(message: string): string | null {
  for (const [re, copy] of REFUSAL_COPY) {
    const m = message.match(re);
    if (m) return typeof copy === "string" ? copy : copy(m);
  }
  return null;
}

/** Start (1 April) and end (31 March) of the Indian financial year holding `day` (YYYY-MM-DD). */
export function indianFinancialYearRange(day: string): { from: string; to: string; label: string } {
  const [y, m] = day.split("-").map(Number) as [number, number];
  const start = m >= 4 ? y : y - 1;
  return {
    from: `${start}-04-01`,
    to: `${start + 1}-03-31`,
    label: `${start}-${String((start + 1) % 100).padStart(2, "0")}`,
  };
}
