import type { Vertical } from "@/lib/config/flags";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  WHICH PARTNERS CAN ACTUALLY TAKE AN ADVISORY REQUEST
 * ═══════════════════════════════════════════════════════════════════════
 *  Advisory is a WORKPLACE feature and its own copy says so:
 *
 *    · "Prepare for my first 30 days as a data analyst"
 *    · "Joining a mid-sized product company…"
 *    · "Do not name confidential projects, clients, unreleased products or
 *       internal systems."
 *    · kinds: career_advisory · portfolio_review · mock_interview ·
 *       onboarding_readiness
 *
 *  ⚠️  IT WAS BEING OFFERED ON EVERY VERIFIED PARTNER'S PROFILE, INCLUDING
 *      EXAM COACHES, and that is a contradiction the product cannot honour.
 *
 *      The gate was `advisoryOn && viewer && !isOwnProfile` — a flag, a
 *      login and "not yourself". Nothing about the field. So a BPSC Mains
 *      qualifier's page invited learners to ask her about their onboarding
 *      at a product company, and the server accepted the request, because
 *      it checked only that the partner was VERIFIED — never at what.
 *
 *      The learner then waits on a request nobody can serve, and the partner
 *      gets a question they have no standing to answer. Both halves are now
 *      closed: the invitation is not shown, and a crafted request is
 *      refused.
 *
 *  ⚠️  EXAM INTERVIEW COACHING IS A REAL NEED AND THIS IS NOT IT. A BPSC
 *      selection has an interview stage, and one demo partner's own bio
 *      says "interview panel prep". That is a different product with
 *      different copy and no employer-confidentiality boundary — worth
 *      building, not worth pretending this already is.
 */

/**
 * Vertical categories where private professional guidance applies.
 *
 * `exam` is out: an exam qualifier's standing is the exam, not employment.
 * `wellness` is out: a fitness or nutrition partner has no standing on
 * somebody's career either.
 */
export const ADVISORY_CATEGORIES = ["tech", "vocational", "research"] as const;

export type AdvisoryCategory = (typeof ADVISORY_CATEGORIES)[number];

/**
 * ⚠️  FAILS CLOSED — an unknown or missing category is NOT offered.
 *
 *     Getting this wrong in the permissive direction costs a learner a
 *     request that dies, and a partner a question they cannot answer.
 *     Getting it wrong in the strict direction costs one hidden button on a
 *     profile. Those are not symmetric, so absence means no.
 */
export function categoryTakesAdvisory(category: string | null | undefined): boolean {
  return ADVISORY_CATEGORIES.includes(String(category ?? "") as AdvisoryCategory);
}

/**
 * Can this partner take an advisory request?
 *
 * Checks EVERY verified domain, not just the primary one. Somebody who
 * qualified in BPSC and later in a technology track can advise on the
 * second — refusing them because their first credential is an exam would
 * repeat the same mistake in the opposite direction.
 */
export function partnerTakesAdvisory(
  domains: readonly (string | null | undefined)[],
  verticals: readonly Pick<Vertical, "key" | "category">[]
): boolean {
  const categoryOf = new Map(verticals.map((v) => [v.key, v.category]));
  return domains.some((d) => d != null && categoryTakesAdvisory(categoryOf.get(d)));
}

/**
 * What to say when it does not apply — in the learner's terms, naming the
 * partner's actual field rather than our rule.
 */
export function advisoryUnavailableReason(fieldLabel: string | null): string {
  return fieldLabel
    ? `${fieldLabel} partners do not take career and workplace requests.`
    : "This partner does not take career and workplace requests.";
}
