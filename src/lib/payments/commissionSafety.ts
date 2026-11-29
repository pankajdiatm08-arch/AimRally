/**
 * ═══════════════════════════════════════════════════════════════════════
 *  COMMISSION SAFETY — does the platform's cut cover the gateway's?
 * ═══════════════════════════════════════════════════════════════════════
 *  A payment split is `platform_fee_paise + mentor_amount_paise =
 *  amount_paise` (019). It does not model the gateway's fee: about 2% of
 *  the charge, plus 18% GST on that fee, ≈ 2.36%. Under the seller model
 *  that fee comes out of the platform's settlement, so a commission below
 *  it loses money on every paid seat.
 *
 *  WARN, NEVER BLOCK. The owner may run a class at a loss on purpose; this
 *  only makes sure it is on purpose. Pure, so the console and its test
 *  read the same rule.
 */

/** ≈ 2% gateway fee + 18% GST on it = 2.36%, rounded up to a round 3%. */
export const COMMISSION_FLOOR_BPS = 300;
export const GATEWAY_COST_NOTE = "about 2% gateway fee plus 18% GST on it, roughly 2.36% of each payment";

export type CommissionRuleInput = { id: string; name: string; feeBps: number; enabled: boolean };
export type BaseRateInput = { verticalKey: string | null; label: string; feeBps: number };

export type CommissionWarning = { key: string; message: string };

export function commissionWarnings(input: {
  /** enablePayments is not switched off (`rollout` is not 'none'). */
  paymentsOn: boolean;
  /** enablePlatformFee is not switched off. Off means every order carries 0%. */
  platformFeeOn: boolean;
  rules: CommissionRuleInput[];
  baseRates: BaseRateInput[];
  floorBps?: number;
}): CommissionWarning[] {
  if (!input.paymentsOn) return [];
  const floor = input.floorBps ?? COMMISSION_FLOOR_BPS;
  const pct = (bps: number) => `${(bps / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}%`;

  if (!input.platformFeeOn) {
    return [{
      key: "fee-off",
      message: `Payments are on but the platform commission switch is off, so every paid order carries 0% commission. The gateway still takes ${GATEWAY_COST_NOTE}, and under the seller model that comes out of the platform's settlement.`,
    }];
  }

  const out: CommissionWarning[] = [];
  // No default base rate is the same as a 0% default: an order no rule matches pays nothing.
  const defaults = input.baseRates.filter((r) => r.verticalKey === null);
  const defaultBps = defaults.length ? Math.min(...defaults.map((r) => r.feeBps)) : 0;
  if (defaultBps < floor) {
    out.push({
      key: "base-default",
      message: `The default commission is ${pct(defaultBps)}, below ${pct(floor)}. An order that no rule matches pays it, which does not cover ${GATEWAY_COST_NOTE}.`,
    });
  }
  for (const r of input.baseRates.filter((x) => x.verticalKey !== null && x.feeBps < floor)) {
    out.push({ key: `base-${r.verticalKey}`, message: `The ${r.label} base commission is ${pct(r.feeBps)}, below ${pct(floor)}.` });
  }
  for (const r of input.rules.filter((x) => x.enabled && x.feeBps < floor)) {
    out.push({ key: `rule-${r.id}`, message: `The rule “${r.name}” charges ${pct(r.feeBps)}, below ${pct(floor)}.` });
  }
  return out;
}
