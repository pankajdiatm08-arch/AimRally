/**
 * 284. Everything the Terms and Refund policy need to know about the live
 * platform, read once per render. Each switchable clause is decided by its
 * own flag here, so the documents never describe a rule that is off.
 *
 * ⚠️  NEVER THROWS. A read that fails leaves that clause out (or, for the
 *     business model, reads marketplace — `getBusinessModel` fails closed).
 *     A legal page that 500s is worse than one that says a little less.
 */
import { brand } from "@/config/brand";
import { getBusinessModel, getConfig } from "@/lib/config/flags";
import { getRuntimeTerms } from "@/lib/config/runtime-terminology";
import { store } from "@/lib/db";
import type { LegalContext } from "./documents";

export async function legalContext(): Promise<LegalContext> {
  const [model, config, terms] = await Promise.all([getBusinessModel(), getConfig(), getRuntimeTerms()]);
  const on = (key: string) => config.flags[key] === true;

  let refundTiers: LegalContext["refundTiers"] = null;
  if (on("enableRefundPolicies")) {
    try {
      const tiers = await store().refundPolicies.tiers();
      refundTiers = tiers.map((t) => ({ label: t.label, description: t.description }));
    } catch { refundTiers = null; }
  }

  let disputes: LegalContext["disputes"] = null;
  if (on("enableDisputes")) {
    try {
      const s = await store().disputes.settings();
      disputes = { windowHours: s.windowHours, majorityPercent: Math.ceil(s.majorityBps / 100) };
    } catch { disputes = null; }
  }

  return {
    model,
    brandName: brand.name,
    partner: terms.partner,
    partnerLower: terms.partnerLower,
    partnersLower: terms.partnersLower,
    disclaimer: brand.disclaimer,
    refundTiers,
    withdrawalRefundsOn: on("enableLearnerWithdrawalRefunds"),
    disputes,
    chargebacksOn: on("enableChargebacks"),
    storeCreditOn: on("enableStoreCreditRail"),
  };
}
