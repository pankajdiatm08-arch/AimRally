/**
 * ═══════════════════════════════════════════════════════════════════════
 *  TAX — the only place application code learns a tax value
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  THERE IS NOT A SINGLE TAX NUMBER IN THIS FILE, AND THERE MUST NEVER
 *      BE ONE. Rates, SAC codes, TDS sections and thresholds are rows in
 *      `tax_rates`, effective-dated, inserted by migration 021 as
 *      PLACEHOLDERS that a chartered accountant has to confirm.
 *
 *      `tax.test.ts` scans the source and fails the build if a rate, a SAC
 *      code or a TDS section appears as a literal anywhere in src/.
 *
 *      The reason is not neatness. A rate baked into code is a rate that
 *      is wrong the day the finance act changes, wrong silently, and wrong
 *      on every invoice issued between then and whenever somebody notices.
 *      A rate in a table with an effective date means last year's invoices
 *      keep last year's rate, which is what an assessment actually asks
 *      for.
 *
 *  GST IS INCLUSIVE OF THE DISPLAYED PRICE. A learner shown ₹999 pays
 *  ₹999; the invoice decomposes it. `taxable + tax = amount`, exactly, in
 *  integer paise, with the remainder assigned to tax so the two always add
 *  back to what was actually charged.
 */
import { store, type Invoice, type TaxIdentity, type TaxRate } from "@/lib/db";
import { isEnabled } from "@/lib/config/flags";

export type TaxBreakdown = {
  amountPaise: number;
  taxableValuePaise: number;
  taxAmountPaise: number;
  rateBps: number;
  sacCode: string | null;
  /** True when no rate is configured, so the caller shows no tax line. */
  unconfigured: boolean;
};

/**
 * Decompose a tax-inclusive amount.
 *
 * Exported for the invoice renderer and for tests; it takes the rate as an
 * argument precisely so it cannot know one.
 */
export function decomposeInclusive(amountPaise: number, rateBps: number): {
  taxableValuePaise: number;
  taxAmountPaise: number;
} {
  if (rateBps <= 0) {
    return { taxableValuePaise: amountPaise, taxAmountPaise: 0 };
  }
  // Floor the taxable value and give the remainder to tax, so rounding can
  // never make the two disagree with the amount charged.
  const taxable = Math.floor((amountPaise * 10000) / (10000 + rateBps));
  return { taxableValuePaise: taxable, taxAmountPaise: amountPaise - taxable };
}

/** The rate in force today, or null. Never a fallback number. */
export async function gstRate(): Promise<TaxRate | null> {
  return store().finance.currentTaxRate("gst");
}

export async function tdsRate(): Promise<TaxRate | null> {
  return store().finance.currentTaxRate("tds");
}

export async function taxIdentity(): Promise<TaxIdentity | null> {
  return store().finance.taxIdentity();
}

/**
 * What to print for an amount we are about to charge.
 *
 * Returns `unconfigured` rather than guessing when no rate exists. An
 * invoice with an invented rate is worse than an invoice with no tax line,
 * because the second is obviously incomplete and the first is not.
 */
export async function breakdownFor(amountPaise: number): Promise<TaxBreakdown> {
  const rate = (await isEnabled("enableTaxOnInvoices")) ? await gstRate() : null;

  if (!rate) {
    return {
      amountPaise,
      taxableValuePaise: amountPaise,
      taxAmountPaise: 0,
      rateBps: 0,
      sacCode: null,
      unconfigured: true,
    };
  }

  const { taxableValuePaise, taxAmountPaise } = decomposeInclusive(amountPaise, rate.rateBps);
  return {
    amountPaise,
    taxableValuePaise,
    taxAmountPaise,
    rateBps: rate.rateBps,
    sacCode: rate.code,
    unconfigured: false,
  };
}

/**
 * The breakdown as ISSUED, read back off the invoice rather than
 * recomputed. An invoice reprinted at today's rate instead of the rate it
 * was issued at is the exact failure the effective-dating exists to stop.
 */
export function breakdownOfInvoice(invoice: Invoice): TaxBreakdown {
  const rateBps = invoice.taxRateBps ?? 0;
  return {
    amountPaise: invoice.amountPaise,
    taxableValuePaise: invoice.taxableValuePaise ?? invoice.amountPaise,
    taxAmountPaise: invoice.taxAmountPaise ?? 0,
    rateBps,
    sacCode: invoice.sacCode,
    unconfigured: invoice.taxRateBps == null,
  };
}

/** Formats basis points for display: 1800 -> "18%", 1825 -> "18.25%". */
export function formatRate(rateBps: number): string {
  const pct = rateBps / 100;
  return `${Number.isInteger(pct) ? pct : pct.toFixed(2)}%`;
}

/**
 * Whether an invoice can legally be issued.
 *
 * A GSTIN is required on the face of the invoice once the entity is
 * registered. Until `tax_identity` is filled in we can still issue — an
 * unregistered supplier does not print a GSTIN — but we must never print a
 * placeholder one, so this reports the state rather than inventing it.
 */
/**
 * ⚠️  EXPORTED AND CALLED BY NOBODY. Grepping the tree finds this function's
 *     definition and nothing else — no route, no page, no service. The
 *     invoice path therefore has no way to ask whether it may print tax, and
 *     the honest reading is that this was written for a screen that was
 *     never built. Wire it into the invoice/admin surface or delete it; a
 *     capability with no reachable path is the failure mode this codebase
 *     keeps rediscovering.
 */
export async function invoiceReadiness(): Promise<{
  canPrintTax: boolean;
  hasGstin: boolean;
  note: string;
}> {
  const [rate, identity, on] = await Promise.all([
    gstRate(),
    taxIdentity(),
    isEnabled("enableTaxOnInvoices"),
  ]);

  if (!on) {
    // Operator-facing when this is finally wired up (see below), but worded
    // as an outcome anyway — the note is one field away from an invoice.
    return { canPrintTax: false, hasGstin: false, note: "Invoices will not show tax." };
  }
  if (!rate) {
    return { canPrintTax: false, hasGstin: false, note: "No GST rate is configured." };
  }
  if (!identity?.gstin) {
    return {
      canPrintTax: true,
      hasGstin: false,
      note: "Registration details are not set, so the invoice will show no GSTIN.",
    };
  }
  return { canPrintTax: true, hasGstin: true, note: "" };
}
