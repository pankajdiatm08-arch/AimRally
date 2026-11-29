/**
 * ═══════════════════════════════════════════════════════════════════════
 *  HOW FAR A POOL IS FROM OPENING — AS ONE NUMBER
 * ═══════════════════════════════════════════════════════════════════════
 *  A learner-originated pool opens to Learning Partners when it is
 *  `viable`, and `summarise()` in the campaigns repository defines that as
 *  TWO conditions for a paid pool, not one:
 *
 *      pooledPaise >= viabilityPaise   AND   learnerCount >= floorLearners
 *
 *  ⚠️  A METER DRAWN FROM EITHER CONDITION ALONE WILL LIE. That is not
 *      hypothetical — the card used to render only the money gap, so a paid
 *      pool that had hit its money target but not its learner floor showed
 *      "Needs ₹0 more pooled." while `viable` was still false and no
 *      Learning Partner could see it. The learner is told nothing is
 *      missing, on a pool that cannot open.
 *
 *  ⚠️  BOTH CONDITIONS REDUCE TO A LEARNER COUNT, which is why one bar is
 *      honest here rather than a simplification. `pooledPaise` is not an
 *      independent quantity — the repository derives it as
 *      `learnerCount * perLearnerPaise`, and every member pays the same
 *      price by construction (`per_learner_paise` is "identical for every
 *      member", 010). So:
 *
 *          pooled >= viability  ⟺  learnerCount >= viability / perLearner
 *
 *      Both gates are therefore thresholds on the same axis, and the
 *      binding one is simply the larger. If per-learner pricing ever stops
 *      being uniform, this collapse stops holding and the meter must go
 *      back to showing two dimensions — hence this comment.
 * ═══════════════════════════════════════════════════════════════════════
 */

export type PoolGateInput = {
  learnerCount: number;
  perLearnerPaise: number;
  viabilityPaise: number;
  floorLearners: number;
};

export type PoolGate = {
  /** Learners committed so far. */
  joined: number;
  /** Learners needed before the pool can open. Always at least 1. */
  required: number;
  /** How many more are needed. Zero once the pool is viable. */
  shortfall: number;
  /** 0–100, clamped, for the meter width. */
  percent: number;
};

/**
 * ⚠️  MIRRORS `summarise()` — it does not replace it. `viable` stays the
 *     server's answer; this only says how far away the pool is, so a
 *     rounding difference here can never let a pool look open that the
 *     repository considers closed.
 */
export function poolGate(input: PoolGateInput): PoolGate {
  const { learnerCount, perLearnerPaise, viabilityPaise, floorLearners } = input;

  const joined = Math.max(0, learnerCount);
  // `floor_learners >= 1` is a CHECK constraint, but a mock row or a future
  // column default should not produce a divide-by-zero meter.
  const floor = Math.max(1, floorLearners);

  // A free pool has no money gate at all — `summarise()` skips it entirely
  // rather than comparing 0 against `viability_paise`, which is `> 0` by
  // CHECK and would otherwise make every free pool permanently unviable.
  const required =
    perLearnerPaise > 0
      ? Math.max(floor, Math.ceil(viabilityPaise / perLearnerPaise))
      : floor;

  const shortfall = Math.max(0, required - joined);
  const percent = Math.min(100, Math.round((joined / required) * 100));

  return { joined, required, shortfall, percent };
}
