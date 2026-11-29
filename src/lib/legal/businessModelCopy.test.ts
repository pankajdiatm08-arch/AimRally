import { describe, expect, it } from "vitest";
import {
  invoiceSupplierLine, partnerPayoutExplanation, refundIssuerClause, sharedPaymentPromise, termsContractClause,
} from "./businessModelCopy";
import { refundPolicySections, termsSections, DRAFT_NOTICE, type LegalContext } from "./documents";

/**
 * 284 — every line that depends on who sells the class, in both models.
 *
 * The rule under test: with `enableSellerModel` ON, nothing a learner reads
 * may say that a licensed provider holds their money or collects it on
 * somebody else's behalf; with it OFF, the invoice says exactly what it said
 * before 284.
 */
const names = { brandName: "AimRally", partnerLower: "learning partner" };

/** A claim that the money sits with a licensed provider, or is collected for someone else. */
const PROVIDER_HOLDS = /licen[sc]ed[^.]*\b(hold|holds|held)\b|\b(hold|holds|held)\b[^.]*licen[sc]ed|on (the [^.]*'s |your |their )?behalf|does not hold/i;

describe("284 — invoiceSupplierLine", () => {
  it("marketplace is byte-for-byte the pre-284 invoice sentence", () => {
    expect(invoiceSupplierLine("marketplace", names)).toBe(
      "Collected on behalf of your learning partner by a licensed payment aggregator. AimRally does not hold learner funds.",
    );
  });

  it("seller names the platform as the seller, and claims no licensed holder", () => {
    const line = invoiceSupplierLine("seller", names);
    expect(line).toBe("Sold by AimRally, which received this payment. AimRally pays your learning partner for teaching this class.");
    expect(line).not.toMatch(PROVIDER_HOLDS);
  });
});

describe("284 — the Terms contract clause, the refund issuer and the partner payout explanation", () => {
  it("each renders differently in the two models", () => {
    for (const fn of [termsContractClause, refundIssuerClause] as const) {
      expect(fn("seller", names)).not.toBe(fn("marketplace", names));
    }
    expect(partnerPayoutExplanation("seller", names)).not.toBe(partnerPayoutExplanation("marketplace", names));
  });

  it("marketplace: the partner sells, and the payment partner collects for them", () => {
    expect(termsContractClause("marketplace", names)).toMatch(/your contract for that class is with them/);
    expect(termsContractClause("marketplace", names)).toMatch(/on the learning partner's behalf/);
    expect(partnerPayoutExplanation("marketplace", names)).toMatch(/You sell your paid classes through AimRally/);
  });

  it("seller: the platform sells and pays the partner, and no line claims a licensed holder", () => {
    expect(termsContractClause("seller", names)).toMatch(/AimRally is the seller and your contract for that class is with AimRally/);
    expect(partnerPayoutExplanation("seller", names)).toMatch(/AimRally pays you your share/);
    for (const line of [
      termsContractClause("seller", names), refundIssuerClause("seller", names),
      partnerPayoutExplanation("seller", names), invoiceSupplierLine("seller", names),
    ]) {
      expect(line).not.toMatch(PROVIDER_HOLDS);
    }
  });

  it("the shared promise names no custodian, so it is true in both", () => {
    const line = sharedPaymentPromise(names);
    expect(line).toBe("You pay through AimRally. If the class does not go ahead, you get a full refund. Your learning partner is paid after the class.");
    expect(line).not.toMatch(PROVIDER_HOLDS);
  });
});

const base: LegalContext = {
  model: "marketplace", brandName: "AimRally", partner: "Learning Partner", partnerLower: "learning partner",
  partnersLower: "learning partners", disclaimer: "does not guarantee selection, employment, rank or earnings.",
  refundTiers: null, withdrawalRefundsOn: true, disputes: null, chargebacksOn: false, storeCreditOn: false,
};
const text = (sections: { heading: string; paragraphs: string[] }[]) =>
  sections.map((s) => `${s.heading}\n${s.paragraphs.join("\n")}`).join("\n\n");

describe("284 — the Terms and Refund policy follow the model", () => {
  it("open with the draft notice", () => {
    expect(DRAFT_NOTICE).toBe("Draft — last updated 16 October 2026. Review before relying on it.");
  });

  it("with the seller model on, neither document claims a licensed provider holds the money", () => {
    const seller = { ...base, model: "seller" as const, storeCreditOn: true, chargebacksOn: true, disputes: { windowHours: 72, majorityPercent: 50 } };
    expect(text(termsSections(seller))).not.toMatch(PROVIDER_HOLDS);
    expect(text(refundPolicySections(seller))).not.toMatch(PROVIDER_HOLDS);
    expect(text(termsSections(seller))).toContain(termsContractClause("seller", names));
    expect(text(refundPolicySections(seller))).toContain(refundIssuerClause("seller", names));
  });

  it("with it off, the Terms carry the marketplace clause", () => {
    expect(text(termsSections(base))).toContain(termsContractClause("marketplace", names));
    expect(text(refundPolicySections(base))).toContain(refundIssuerClause("marketplace", names));
  });

  it("states a switchable rule only while its switch is on", () => {
    const off = text(refundPolicySections(base)) + text(termsSections(base));
    expect(off).not.toMatch(/raise a dispute/i);
    expect(off).not.toMatch(/store credit/i);
    expect(off).not.toMatch(/reverses a payment/i);
    expect(off).toMatch(/If you withdraw before the class starts, you get a full refund\./);

    const on = { ...base, storeCreditOn: true, chargebacksOn: true, disputes: { windowHours: 72, majorityPercent: 50 },
      refundTiers: [{ label: "Flexible", description: "Full refund up to 48 hours before the session, half after that." }] };
    const onText = text(refundPolicySections(on)) + text(termsSections(on));
    expect(onText).toMatch(/within 72 hours/);
    expect(onText).toMatch(/at least 50%/);
    expect(onText).toMatch(/store credit/);
    expect(onText).toMatch(/reverses a payment/);
    expect(onText).toMatch(/Flexible: Full refund up to 48 hours/);
    expect(onText).not.toMatch(/If you withdraw before the class starts, you get a full refund\./);
  });

  it("never promises a refund time the code does not control", () => {
    const all = text(refundPolicySections(base));
    expect(all).not.toMatch(/working days|within \d+ (hours|days) of (your|the) (request|refund)/i);
  });
});
