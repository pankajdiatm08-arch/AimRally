/**
 * ═══════════════════════════════════════════════════════════════════════
 *  284 — THE SENTENCES THAT DEPEND ON WHO SELLS THE CLASS
 * ═══════════════════════════════════════════════════════════════════════
 *  Two business models (owner decision, 16 Oct 2026), switched by
 *  `enableSellerModel` and read through `getBusinessModel()`:
 *
 *    marketplace  the partner sells; a licensed aggregator collects on
 *                 their behalf and splits the payment
 *    seller       the platform sells; learners pay the platform; the
 *                 platform pays the partner after the class
 *
 *  ⚠️  EVERYTHING ELSE IS WRITTEN TO BE TRUE IN BOTH. Only the lines that
 *      legally have to differ live here — the seller an invoice names, the
 *      Terms clause on who the contract is with, who makes a refund, and the
 *      partner's payout explanation. The owner never edits text when
 *      switching: these render from the setting.
 *
 *  ⚠️  THE MARKETPLACE INVOICE LINE IS BYTE-FOR-BYTE WHAT THE INVOICE SAID
 *      BEFORE 284, so switching nothing changes nothing on a document a
 *      learner may already have forwarded to a tax adviser.
 *
 *  The payment partner is named generically: which provider is underneath
 *  is a separate switch.
 */
import type { BusinessModel } from "@/lib/config/flags";

export type { BusinessModel };

type Names = { brandName: string; partnerLower: string };

/**
 * The shared promise — true in both models, so it is NOT a function of the
 * model. Used wherever a learner reads how paying works.
 */
export function sharedPaymentPromise({ brandName, partnerLower }: Names): string {
  return `You pay through ${brandName}. If the class does not go ahead, you get a full refund. Your ${partnerLower} is paid after the class.`;
}

/** The supplier line printed on an invoice, from the model it was ISSUED under. */
export function invoiceSupplierLine(model: BusinessModel, { brandName, partnerLower }: Names): string {
  return model === "seller"
    ? `Sold by ${brandName}, which received this payment. ${brandName} pays your ${partnerLower} for teaching this class.`
    : `Collected on behalf of your ${partnerLower} by a licensed payment aggregator. ${brandName} does not hold learner funds.`;
}

/** The Terms clause on who a learner's contract for a paid class is with. */
export function termsContractClause(model: BusinessModel, { brandName, partnerLower }: Names): string {
  return model === "seller"
    ? `When you book a paid class, you buy it from ${brandName}. ${brandName} is the seller and your contract for that class is with ${brandName}. You pay ${brandName}, and ${brandName} pays the ${partnerLower} who teaches it after the class.`
    : `When you book a paid class, you buy it from the ${partnerLower} who teaches it, and your contract for that class is with them. ${brandName} runs the platform you book and pay through. Our payment partner collects the payment on the ${partnerLower}'s behalf and pays them their share after the class.`;
}

/** Who sends a refund back, for the Refund Policy. */
export function refundIssuerClause(model: BusinessModel, { brandName, partnerLower }: Names): string {
  return model === "seller"
    ? `${brandName} makes the refund, through our payment partner, back to the way you paid.`
    : `Our payment partner makes the refund, from the payment it collected for your ${partnerLower}, back to the way you paid.`;
}

/** The partner-facing explanation of how they are paid. */
export function partnerPayoutExplanation(model: BusinessModel, { brandName }: { brandName: string }): string {
  return model === "seller"
    ? `${brandName} sells your paid classes and receives the payments for them. ${brandName} pays you your share after each class is delivered.`
    : `You sell your paid classes through ${brandName}. Our payment partner collects each payment on your behalf, and your share is paid to you after each class is delivered.`;
}
