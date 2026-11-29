/**
 * ═══════════════════════════════════════════════════════════════════════
 *  284 — THE TERMS OF USE AND THE REFUND POLICY, AS DATA
 * ═══════════════════════════════════════════════════════════════════════
 *  Drafts in plain English, built ONLY from rules the product enforces —
 *  each clause names, in a comment, what enforces it. A clause about a
 *  switchable feature (tiers, disputes, chargebacks, store credit) appears
 *  only while that feature is on, so the page never describes a rule that
 *  is not in force. Numbers (dispute window, tier bands) are read from the
 *  database by the page and passed in; when they cannot be read, the clause
 *  that needs them is left out rather than guessed.
 *
 *  ⚠️  A DRAFT. Every page opens with `DRAFT_NOTICE`. These need a lawyer's
 *      review before anybody relies on them — in particular, nothing here
 *      states a governing law, a grievance officer or a liability cap,
 *      because nothing in the code decides those.
 *
 *  Pure, so both business models can be asserted without a server.
 */
import {
  refundIssuerClause, sharedPaymentPromise, termsContractClause, type BusinessModel,
} from "./businessModelCopy";

/** The date the drafts were last revised. Change it with the text. */
export const LEGAL_LAST_UPDATED = "16 October 2026";
export const DRAFT_NOTICE = `Draft — last updated ${LEGAL_LAST_UPDATED}. Review before relying on it.`;

export type LegalSection = { heading: string; paragraphs: string[] };

export type LegalContext = {
  model: BusinessModel;
  brandName: string;
  partner: string;
  partnerLower: string;
  partnersLower: string;
  /** `brand.disclaimer` — the outcome boundary, without its subject. */
  disclaimer: string;
  /** enableRefundPolicies on, and the tiers that exist; null when off or unreadable. */
  refundTiers: { label: string; description: string }[] | null;
  /** enableLearnerWithdrawalRefunds */
  withdrawalRefundsOn: boolean;
  /** enableDisputes on and dispute_settings readable; null otherwise. */
  disputes: { windowHours: number; majorityPercent: number } | null;
  /** enableChargebacks */
  chargebacksOn: boolean;
  /** enableStoreCreditRail */
  storeCreditOn: boolean;
};

export function termsSections(c: LegalContext): LegalSection[] {
  const names = { brandName: c.brandName, partnerLower: c.partnerLower };
  return [
    {
      heading: `What ${c.brandName} is`,
      paragraphs: [
        `${c.brandName} is a platform for live classes, workshops and learning pools taught by verified ${c.partnersLower}. These terms cover using it, booking a class and paying for one.`,
        // brand.disclaimer — the outcome boundary rendered in every footer.
        `${c.brandName} ${c.disclaimer}`,
      ],
    },
    {
      heading: "Who your contract is with",
      // Mode-dependent: rendered from enableSellerModel, never edited.
      paragraphs: [termsContractClause(c.model, names)],
    },
    {
      heading: "Your account",
      paragraphs: [
        // phoneSignUp.ts PHONE_ALREADY_USED: a number belongs to one account.
        "A phone number can belong to only one account. Keep your sign-in codes to yourself: anyone who has them can act as you.",
        // deletion_blockers (209): accepted and held, never refused.
        "You can ask for your account to be deleted at any time from your privacy settings. If a payment, payout, dispute or class you teach is still open, the deletion waits until it is settled.",
      ],
    },
    {
      heading: `Verified ${c.partnersLower}`,
      paragraphs: [
        // verified_title is written once and immutable (005, 011).
        `Before a ${c.partnerLower} can teach, our team checks their qualification against the documents they provide. The verified title on their profile is set by that check and cannot be edited by them afterwards.`,
        `Verification records what was declared and the evidence shown. It is not a promise about any result from a class.`,
      ],
    },
    {
      heading: "Paying for a class",
      paragraphs: [
        sharedPaymentPromise(names),
        // Checkout shows the price and refund terms; the policy is frozen on
        // the order at payment (022 POLICY_FROZEN).
        "You see the full price and the class's refund terms before you pay. The refund terms that apply to your seat are fixed when you pay and do not change afterwards.",
        // campaigns/service.ts: nothing is captured while a pool is forming.
        `Joining a learning pool costs nothing. You are asked to pay only once a ${c.partnerLower} has confirmed a class.`,
        "Your card or UPI details go to our payment partner, not to us.",
        "Refunds follow the Refund policy.",
      ],
    },
    {
      heading: "Keep payment and contact on the platform",
      paragraphs: [
        // contentScan.ts: bios, FAQs and stage names refused; class text reviewed.
        // links.ts: payment and messaging links refused, every link reviewed.
        `Classes are paid for on ${c.brandName}, and the protections in these terms apply only to classes paid for here. Profiles, FAQs and payment stages that ask for payment elsewhere or share personal contact details are refused, and class descriptions that do are held for review. Links on a ${c.partnerLower}'s profile are checked before they appear, and payment and messaging links are not accepted.`,
      ],
    },
    ...(c.disputes
      ? [{
          heading: "Disputes",
          paragraphs: [disputeClause(c.disputes, c.partnerLower)],
        }]
      : []),
    ...(c.chargebacksOn
      ? [{
          heading: "Reversing a payment through your bank",
          paragraphs: [
            // record_chargeback (020): seat released; >= 2 needs approval.
            "If your bank reverses a payment, your seat on that class is released. An account with two or more reversed payments needs our approval before booking again. Asking us first is usually faster: see the Refund policy.",
          ],
        }]
      : []),
    {
      heading: "Questions",
      paragraphs: [`Write to us through Help, or use the details on the Contact page.`],
    },
  ];
}

export function refundPolicySections(c: LegalContext): LegalSection[] {
  const names = { brandName: c.brandName, partnerLower: c.partnerLower };
  const sections: LegalSection[] = [
    {
      heading: "If the class does not go ahead",
      paragraphs: [
        // compute_refund (264): mentor_cancelled, pool_not_filled,
        // mentor_no_show, not_held, platform_cancelled -> 100%; the CHECK
        // non_delivery_bps = 10000 (022) means no class can be sold without it.
        `If your ${c.partnerLower} cancels, does not turn up, the class is never held or we cancel it, you get a full refund of what you paid, whatever the class's usual refund terms say. No class can be sold with terms that take this away.`,
        // schedule_postponed -> 100% (264).
        "If the class is moved after you paid and you decide not to stay, you also get a full refund.",
        // detect_session_outcomes / mentor_withdraw auto-refund; cancel_session does not.
        "When we find that a class was not held, the refund starts by itself. In any other case, ask for it from Your payments or contact us.",
      ],
    },
    {
      heading: "If part of a class was delivered",
      paragraphs: [
        // partial_delivery: pro-rata by undelivered stages (264).
        "If a class is taught in payment stages and only some are delivered, you get back the share for the stages that were not delivered.",
      ],
    },
    {
      heading: "If you withdraw",
      paragraphs: [
        ...(c.refundTiers && c.refundTiers.length > 0
          ? [
              // refund_policies tiers, read from the database by the page.
              `Each class shows which refund terms it uses before you pay. ${c.refundTiers.map((t) => `${t.label}: ${t.description}`).join(" ")}`,
            ]
          : [
              // enableRefundPolicies off -> every tier-consulted quote is lifted to 100%.
              "If you withdraw before the class starts, you get a full refund.",
            ]),
        // learner_withdrawal on a live or completed class -> 0 (126, 161).
        "Once a class has started or been taught, withdrawing from it does not give a refund.",
        ...(c.withdrawalRefundsOn
          ? []
          : [
              // WITHDRAWAL_PAUSED_MESSAGE: refused means nothing changes.
              "If withdrawing is not available on a class page, your seat and payment stay exactly as they are. Contact us if you cannot attend.",
            ]),
      ],
    },
    {
      heading: "Where the money goes",
      paragraphs: [
        refundIssuerClause(c.model, names),
        // refunds.payee_user_id is the payer (024).
        "If somebody else paid for your seat, the refund goes back to them, because it returns to the payment it came from.",
        // refund_within_amount CHECK; idempotent per reason code (264).
        "A refund is never more than what was paid, and the same refund is never paid twice.",
        "How long it takes to reach your account after we send it depends on your bank.",
        ...(c.storeCreditOn
          ? [
              // enableStoreCreditRail: never the default for a class not delivered.
              "For a withdrawal you may be offered store credit instead. A class that did not go ahead is always refunded as money, never as credit.",
            ]
          : []),
      ],
    },
  ];
  if (c.disputes) {
    sections.push({ heading: "If you believe a stage was not delivered", paragraphs: [disputeClause(c.disputes, c.partnerLower)] });
  }
  sections.push({
    heading: "Questions",
    paragraphs: ["Write to us through Help, or use the details on the Contact page."],
  });
  return sections;
}

/** raise_dispute (020): paid learners only, within the window of being marked delivered. */
function disputeClause(d: { windowHours: number; majorityPercent: number }, partnerLower: string): string {
  return `If a payment stage of your class is marked delivered and you believe it was not, you can raise a dispute within ${d.windowHours} hours of it being marked delivered. Only learners who paid can raise one. Once at least ${d.majorityPercent}% of the paid learners in the class agree, that stage's payment to the ${partnerLower} is held while our team reviews it. If the dispute is upheld, you get back what has not already been paid out.`;
}
