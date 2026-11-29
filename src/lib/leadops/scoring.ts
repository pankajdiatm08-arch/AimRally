/**
 * ═══════════════════════════════════════════════════════════════════════
 *  LEAD LIKELIHOOD — AN EXPLAINABLE WORK ORDER, NOT A PREDICTION
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  THIS IS NOT A PROBABILITY OF PURCHASE, AND THE UI MUST NEVER SAY
 *      IT IS.
 *
 *      There is no historical outcome data in this product to calibrate
 *      against — no lead has converted yet, because the module did not
 *      exist. A number with a percent sign next to it reads as "73%
 *      likely to buy", and that claim would be fabricated. The reference
 *      implementation rendered exactly that (`<strong>{row.score}%</strong>`)
 *      and it is the single most misleading thing in the package.
 *
 *      What this IS: a ranked work order. It answers "who should I call
 *      first this morning", which is a question you can answer from
 *      observed signals alone, and it shows its arithmetic so a human can
 *      disagree with it.
 *
 *  ⚠️  NO SENSITIVE OR INFERRED TRAIT IS AN INPUT. Not caste, religion,
 *      gender, health, politics or region. Not a name-based inference of
 *      any of them. Every component is something the person DID.
 *
 *  ⚠️  LANGUAGE COUNTS ONLY AS "CAN THEY FOLLOW THE CLASS" (leadops-v2,
 *      owner case S3 #98). It compares the language of the TEXT they wrote
 *      with the languages the source's classes are TAUGHT in, as the
 *      operator declared them — a fact about the post and the class, not a
 *      trait inferred about the person. It can only ADD points, and with no
 *      language declared it plays no part at all.
 *
 *  Every component returns its own contribution, so the console can show
 *  the breakdown rather than a bare number. 215 enforces that at the
 *  database: `lead_scores.reasons` must be a non-empty array, so an
 *  unexplained score is not storable.
 * ═══════════════════════════════════════════════════════════════════════
 */
import type { LeadScore, ScoreComponent, ScoreFeatures } from "./types";

export const SCORE_MODEL_VERSION = "leadops-v2";

/**
 * The label a human sees. Never "probability", never a percent sign.
 * Exported so the console and any future export share one string.
 */
export const SCORE_LABEL = "Priority score";
export const SCORE_CAVEAT =
  "A ranking aid built from what this person did, not a prediction that they will buy. Nothing here is calibrated against a sale.";

const clamp01 = (n: number): number =>
  Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0;

/**
 * Recency as a step function rather than a curve.
 *
 * A step is defensible to a person reading the breakdown ("seen in the
 * last two days") in a way `exp(-t/14)` is not, and the false precision of
 * a curve would imply a calibration that does not exist.
 */
export function recencyWeight(days: number): number {
  if (!Number.isFinite(days) || days < 0) return 0;
  if (days <= 2) return 1;
  if (days <= 7) return 0.85;
  if (days <= 30) return 0.6;
  if (days <= 90) return 0.35;
  return 0.1;
}

/** Plain English for the recency band, for the breakdown. */
function recencyDetail(days: number): string {
  if (!Number.isFinite(days) || days < 0) return "No dated activity.";
  if (days <= 2) return "Seen in the last 2 days.";
  if (days <= 7) return "Seen in the last week.";
  if (days <= 30) return "Seen in the last month.";
  if (days <= 90) return "Seen in the last 3 months.";
  return "Nothing recent.";
}

/**
 * The weights. They sum to 100 so a component's weight IS its maximum
 * contribution in points, which is what makes the breakdown readable
 * without a second column of arithmetic.
 */
const WEIGHTS = {
  explicitIntent: 24,
  recency: 22,
  // v2 took 4 from here and 2 from priorEngagement (an input that is
  // always 0 today) to make room for languageFit, so the sum stays 100.
  domainMatch: 12,
  repeatActivity: 14,
  contactRoute: 10,
  sourceConfidence: 8,
  priorEngagement: 4,
  languageFit: 6,
} as const;

export const TOTAL_WEIGHT = Object.values(WEIGHTS).reduce((a, b) => a + b, 0);

export function scoreLead(features: ScoreFeatures): LeadScore {
  /**
   * ⚠️  SUPPRESSION IS A SHORT CIRCUIT, NOT A PENALTY.
   *
   *     Subtracting points would leave somebody who asked to be left
   *     alone sitting at 61 in a list sorted by score, above people it is
   *     perfectly fine to call. Zero, with one reason, is the only
   *     honest output — and the database enforces the same thing with a
   *     trigger, so a caller that forgets this cannot write a stale high
   *     score either.
   */
  if (features.suppressed) {
    return {
      score: 0,
      band: "low",
      modelVersion: SCORE_MODEL_VERSION,
      components: [
        {
          key: "suppressed",
          label: "Asked not to be contacted",
          value: 0,
          weight: 0,
          contribution: 0,
          detail: "Every other component is ignored while this is true.",
        },
      ],
    };
  }

  const recency = recencyWeight(features.recencyDays);

  const components: ScoreComponent[] = [
    {
      key: "explicitIntent",
      label: "Said what they want",
      value: clamp01(features.explicitIntent),
      weight: WEIGHTS.explicitIntent,
      contribution: 0,
      detail:
        clamp01(features.explicitIntent) >= 0.9
          ? "Asked for teaching, or offered it, in as many words."
          : clamp01(features.explicitIntent) >= 0.5
            ? "Asked a learning question without naming what they need."
            : "Nothing in the text says what they are after.",
    },
    {
      key: "recencyDays",
      label: "Asked recently",
      value: recency,
      weight: WEIGHTS.recency,
      contribution: 0,
      detail: recencyDetail(features.recencyDays),
    },
    {
      key: "domainMatch",
      label: "Fits a track we teach",
      value: clamp01(features.domainMatch),
      weight: WEIGHTS.domainMatch,
      contribution: 0,
      detail:
        clamp01(features.domainMatch) >= 0.5
          ? "The topic matches a track we already run."
          : "No clear match to anything we teach.",
    },
    {
      key: "repeatActivity",
      label: "Came back",
      value: clamp01(features.repeatActivity),
      weight: WEIGHTS.repeatActivity,
      contribution: 0,
      detail:
        clamp01(features.repeatActivity) >= 0.5
          ? "More than one signal in the last month."
          : "One signal only.",
    },
    {
      key: "contactRoute",
      label: "Reachable with consent",
      value: clamp01(features.contactRoute),
      weight: WEIGHTS.contactRoute,
      contribution: 0,
      detail:
        clamp01(features.contactRoute) >= 0.9
          ? "They gave us a way to reach them."
          : clamp01(features.contactRoute) >= 0.4
            ? "A public profile only, so reachable on the platform."
            : "No route we are allowed to use.",
    },
    {
      key: "sourceConfidence",
      label: "Source we trust",
      value: clamp01(features.sourceConfidence),
      weight: WEIGHTS.sourceConfidence,
      contribution: 0,
      detail:
        clamp01(features.sourceConfidence) >= 0.85
          ? "An authorised export or an OAuth integration."
          : "A public API read.",
    },
    {
      key: "priorEngagement",
      label: "Responded before",
      value: clamp01(features.priorEngagement),
      weight: WEIGHTS.priorEngagement,
      contribution: 0,
      detail:
        clamp01(features.priorEngagement) > 0
          ? "A previous conversation went somewhere."
          : "No outreach yet.",
    },
    {
      key: "languageFit",
      label: "Writes in the class's language",
      value: features.languageFit == null ? 0 : clamp01(features.languageFit),
      weight: WEIGHTS.languageFit,
      contribution: 0,
      detail:
        features.languageFit == null
          ? "This source declares no teaching language, so language does not count."
          : clamp01(features.languageFit) >= 1
            ? "Wrote in a language these classes are taught in."
            : "Wrote in a language these classes are not taught in.",
    },
  ];

  let total = 0;
  for (const c of components) {
    // Rounded per component, and the total is the sum of the rounded
    // parts — so the breakdown adds up to the number beside it. Summing
    // unrounded and rounding once produces a column that visibly does
    // not, which is the fastest way to make a person distrust the whole
    // screen.
    c.contribution = Math.round(c.value * c.weight);
    total += c.contribution;
  }

  const score = Math.max(0, Math.min(100, total));
  const band = score >= 70 ? "high" : score >= 40 ? "medium" : "low";

  return { score, band, modelVersion: SCORE_MODEL_VERSION, components };
}

/**
 * The components worth showing first: biggest contribution, then biggest
 * weight, so a zero on a heavy component still surfaces. A breakdown that
 * only lists what helped is a sales pitch, not an explanation.
 */
export function topComponents(score: LeadScore, n = 3): ScoreComponent[] {
  return [...score.components]
    .sort((a, b) => b.contribution - a.contribution || b.weight - a.weight)
    .slice(0, n);
}
