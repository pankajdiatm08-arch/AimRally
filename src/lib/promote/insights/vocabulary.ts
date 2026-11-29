/**
 * 246 — Promote insights. The flag and the numbers, in one place.
 *
 * ⚠️  CLIENT-SAFE, like `../vocabulary.ts`: the staff facts console is a
 *     client component and imports this module directly.
 */

/** A child of `enablePromoteChannels`. Ships `rollout='none'`, every audience explicitly off. */
export const PROMOTE_INSIGHTS_FLAG = "enablePromoteInsights";

/** Each one is also written into migration 246; `insights.test.ts` pins the pair together. */
export const INSIGHT_LIMITS = {
  maxTopics: 20,
  noteMax: 300,
  reasonMin: 3,
  reasonMax: 300,
} as const;
