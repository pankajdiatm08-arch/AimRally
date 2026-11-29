import type { Payout } from "@/lib/db";

/**
 * Words for the partner's money screens (earnings and payouts), in one place
 * so the two pages cannot drift.
 *
 * ⚠️  A HOLD REASON IS A CODE, NEVER A SENTENCE TO PRINT. `hold_reason` is
 *     written by the database (020 writes 'open recovery case') and both
 *     pages used to interpolate it straight into the copy — "Payouts are on
 *     hold — open recovery case Nothing is lost…" (owner's outside review,
 *     9 Oct). Known codes map to a sentence; an unknown one gets the general
 *     sentence rather than leaking whatever the next migration writes.
 */
const HOLD_REASON: Record<string, string> = {
  "open recovery case": "Payouts are paused while we finish checking your account.",
};

export function holdReasonSentence(code: string | null): string {
  const known = code ? HOLD_REASON[code.trim().toLowerCase()] : undefined;
  return known || "Payouts are paused while a payment issue is sorted out.";
}

/** A payout's state in words, never the raw enum (sentence case). */
export const PAYOUT_STATUS_LABEL: Record<Payout["status"], string> = {
  pending: "Waiting to send",
  processing: "On its way",
  paid: "Paid",
  failed: "Did not go through",
};

/**
 * A calendar day in India time — "1 Oct 2026", never the ISO "2026-10-01".
 * Pinned to Asia/Kolkata, not the server's zone: a payout made at 01:00 IST
 * is still 30 Sep in UTC, and the statement is an Indian financial year.
 */
const DAY = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Asia/Kolkata",
});

export function payoutDay(iso: string): string {
  const instant = new Date(iso);
  return Number.isNaN(instant.getTime()) ? "" : DAY.format(instant);
}
