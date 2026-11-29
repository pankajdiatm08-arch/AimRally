/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE FAQ RULES, IN ONE PLACE
 * ═══════════════════════════════════════════════════════════════════════
 *  Migration 214 defines `faq_question_is_money_related` and
 *  `faq_outcome_guarantee_flagged` in SQL, and **the database is the
 *  authority** — every write goes through an RPC, so the SQL is what
 *  actually decides. These are the same two rules in TypeScript, for two
 *  narrower jobs:
 *
 *    · the mock driver, which has no Postgres to ask;
 *    · telling the author BEFORE they press save, so a refusal is not the
 *      first they hear of a rule.
 *
 *  ⚠️  IF YOU CHANGE ONE, CHANGE BOTH. `rules.test.ts` pins the phrases
 *      these two copies must agree on. A divergence here is the shape that
 *      hid the partner-refund defect for weeks: the mock said yes, the
 *      function said no, and every test agreed with the mock.
 */

/**
 * Fifteen custom entries per pool or class. The number is enforced by a
 * database trigger (214) with an advisory lock, because two tabs saving at
 * once must not turn 14 into 16. This constant is for the UI copy and the
 * client-side stop, neither of which is authority.
 */
export const MAX_FAQ_ENTRIES = 15;

export const FAQ_QUESTION_MIN = 5;
export const FAQ_QUESTION_MAX = 200;
export const FAQ_ANSWER_MIN = 10;
export const FAQ_ANSWER_MAX = 1500;

/**
 * Guardrail 1. A question ABOUT money is answered by the generated system
 * entry, which reads the frozen refund policy — so it is never stored as
 * creator text that could contradict it.
 *
 * Applied to the QUESTION only. An answer may mention what something costs
 * in passing without the whole entry being about money.
 */
const MONEY_QUESTION =
  /\b(refund|refunds|refunded|refundable|refunding|cancellation|cancellations|chargeback|chargebacks|price|prices|pricing|cost|costs|fee|fees|discount|discounts|instalment|instalments|installment|installments|emi|payment|payments|pay|paying|paid|charge|charges|charged|money)\b/i;

export function isMoneyQuestion(text: string | null | undefined): boolean {
  return MONEY_QUESTION.test(text ?? "");
}

/**
 * Guardrail 4. Outcome-guarantee language. **This flags for review; it
 * does not block**, and that is a deliberate departure from the spec.
 *
 * ⚠️  IT MATCHES "I cannot guarantee selection", ON PURPOSE. A phrase list
 *     cannot tell a claim from its denial, and the most honest answer a
 *     partner can give to "will this get me selected?" contains the phrase.
 *     Blocking would refuse it; routing it to a person costs thirty
 *     seconds and publishes it.
 *
 *     A phrase list is also trivially evaded — "everyone who attends clears
 *     it" makes the same claim and matches nothing here. What carries the
 *     legal position is `outcomeDisclaimer()` below, which is rendered on
 *     every FAQ unconditionally and is not a setting.
 */
const OUTCOME_GUARANTEE = new RegExp(
  [
    "guarantee(s|d)?\\s+(selection|rank|job|placement|result|results|score|admission)",
    "(selection|rank|job|placement|result|admission)\\s+guarantee(d|s)?",
    "assured\\s+(selection|rank|job|placement|result|results|score|admission)",
    "sure\\s+(shot\\s+)?(job|selection|rank)",
    "100\\s*(%|percent)\\s*(pass|selection|result|results|placement|success)",
    "(pass|selection|placement|success)\\s*(rate\\s*)?(of\\s*)?100\\s*(%|percent)",
  ].join("|"),
  "i",
);

export function mentionsOutcomeGuarantee(text: string | null | undefined): boolean {
  return OUTCOME_GUARANTEE.test(text ?? "");
}

/**
 * The standing disclaimer. Non-optional on every rendered FAQ — there is
 * no flag, no setting and no creator choice that removes it.
 *
 * Takes the plural partner term rather than hardcoding "Learning
 * Partners": the word is runtime-configurable and this sentence is the one
 * place it would be most obviously wrong after a rename.
 */
export function outcomeDisclaimer(partnersLabel: string): string {
  return `${partnersLabel} don’t guarantee selection, rank, employment or earnings.`;
}

/**
 * Who wrote it, in the reader's words. Derived from the FROZEN
 * `author_role` on the row, never from the author's current relationship
 * to the pool — a partner who later withdraws must not silently restyle
 * what they already wrote.
 */
export function faqAuthorLabel(
  role: "originator" | "partner",
  partnerLabel: string,
): string {
  return role === "originator"
    ? "Added by the pool organiser"
    : `Answered by the ${partnerLabel}`;
}
