/**
 * ═══════════════════════════════════════════════════════════════════════
 *  263 — THE MOCK'S COPY OF TWO MONEY-DOCUMENT RULES THAT LIVE IN POSTGRES
 * ═══════════════════════════════════════════════════════════════════════
 *  1. How an invoice or credit note is numbered: `document_number(kind, fy,
 *     n)`. Brand-neutral, at most 16 characters (GST rule 46(b)), widened
 *     past seven digits rather than truncated, refused beyond sixteen.
 *
 *         invoice      IN/2627/0000001
 *         credit note  CN/2627/0000001
 *
 *  2. The neutral sentence stored when the order's own learner or payer
 *     asks for a refund without giving a reason (the CASE in 263's
 *     `request_refund`). Staff never get one.
 *
 *  ⚠️  ONE COPY, PINNED TO THE SQL. `documents.test.ts` reads migration 263
 *      and fails if either rule here drifts from it — the 211 lesson, where
 *      the mock's list was right, Postgres's was wrong, and every test
 *      agreed with the mock.
 *
 *  Issued numbers are never rewritten: rows numbered `MP/…` before 263
 *  stay exactly as they were issued.
 */

export type DocumentKind = "invoice" | "credit_note";

const PREFIX: Readonly<Record<DocumentKind, string>> = { invoice: "IN", credit_note: "CN" };

/** The longest serial GST rule 46(b) allows. */
export const DOCUMENT_NUMBER_MAX_LENGTH = 16;

/**
 * Mirrors `public.document_number`. Throws `VALIDATION_FAILED: …` wherever
 * the SQL raises it, so a caller can return the same refusal.
 */
export function documentNumber(kind: DocumentKind, financialYear: string, n: number): string {
  const prefix = PREFIX[kind] as string | undefined;
  if (!prefix) throw new Error(`VALIDATION_FAILED: unknown document kind ${String(kind)}`);

  const fy = /^(\d{4})-(\d{2})$/.exec(financialYear);
  if (!fy) {
    throw new Error(`VALIDATION_FAILED: a financial year is written like 2026-27, not ${financialYear}`);
  }
  const start = fy[1] ?? "";
  const end = fy[2] ?? "";
  if ((Number(start) + 1) % 100 !== Number(end)) {
    throw new Error(`VALIDATION_FAILED: ${financialYear} is not one financial year`);
  }

  if (!Number.isInteger(n) || n < 1) throw new Error("VALIDATION_FAILED: a document number starts at 1");

  // Widen, never truncate — same as the SQL's greatest(7, length(n)).
  const digits = String(n);
  const label = `${prefix}/${start.slice(2)}${end}/${digits.padStart(Math.max(7, digits.length), "0")}`;
  if (label.length > DOCUMENT_NUMBER_MAX_LENGTH) {
    throw new Error(`VALIDATION_FAILED: ${label} is longer than the 16 characters GST rule 46(b) allows`);
  }
  return label;
}

/**
 * The neutral sentence for each reason code a learner's own refund can
 * carry. Exactly the three in 263's CASE; anything else has none.
 */
export const LEARNER_REFUND_DEFAULT_REASON: ReadonlyMap<string, string> = new Map([
  ["policy_withdrawal", "Withdrawn from the class"],
  ["non_delivery", "Refund requested: the class did not go ahead as booked"],
  ["partial_delivery", "Refund requested: part of the class was not delivered"],
]);

/**
 * What `request_refund` stores as the reason.
 *
 * A reason of three characters or more is kept as given. Below that, the
 * order's own learner or payer gets the default for their code — and only
 * they do: `callerIsParty` is false for staff and for a call with no user,
 * whose blank reason passes through so the intent guard refuses it with
 * REASON_REQUIRED, exactly as before 263.
 */
export function learnerRefundReason(
  given: string,
  reasonCode: string | null,
  callerIsParty: boolean,
): string {
  if (given.trim().length >= 3 || !callerIsParty || reasonCode === null) return given;
  return LEARNER_REFUND_DEFAULT_REASON.get(reasonCode) ?? given;
}
