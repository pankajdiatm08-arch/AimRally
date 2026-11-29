/**
 * Mock mirrors of migration 227's two functions. Kept out of `rpc.ts` so the
 * 17,000-line file gains two `case` lines and nothing else; the helpers this
 * needs from it are passed in rather than exported from it.
 *
 * Mock and Postgres must agree — `personalizationParity.test.ts` runs the
 * same sequence through both.
 */
import type { MockStore, Row } from "./store";

type RpcResult = { data: unknown; error: { message: string } | null };
type Domain = { domain: string; level: number };

const ok = (data: unknown): RpcResult => ({ data, error: null });
const fail = (message: string): RpcResult => ({ data: null, error: { message } });

/** 227 `set_recommendation_personalization`: same refusals, same order. */
export function setRecommendationPersonalizationMock(
  store: MockStore,
  params: Record<string, unknown>,
  uid: string | null,
  adminOnForLearner: () => boolean,
): RpcResult {
  if (!uid) return fail("UNAUTHENTICATED");
  const learner = store.rows("role_memberships")
    .some((r) => r.user_id === uid && r.role === "learner" && r.status === "active");
  if (!learner) return fail("ROLE_NOT_HELD");
  if (!adminOnForLearner()) return fail("FEATURE_DISABLED");

  const raw = params.p_personalized;
  const value = raw === true ? true : raw === false ? false : null;
  const now = new Date().toISOString();
  const rows = store.rows("recommendation_preferences");
  const row = rows.find((r) => r.user_id === uid);
  if (row) {
    row.personalized = value;
    row.updated_at = now;
  } else {
    // Column defaults from 093 and 117, exactly as the SQL insert takes them.
    rows.push({
      user_id: uid, enabled: true, behavior_signals_enabled: false, digest_cadence: "biweekly",
      max_cards: 6, quiet_mode: true, explore_outside_focus: true, personalized: value, updated_at: now,
    });
  }
  store.persist("recommendation_preferences");
  return ok(value);
}

export type ClassicExploreHelpers = {
  base: (store: MockStore, params: Record<string, unknown>, uid: string | null) => RpcResult;
  context: (store: MockStore, uid: string) => Domain | null;
  candidateDomain: (store: MockStore, row: Row) => Domain | null;
};

/**
 * 227 `recommend_learning_feed_explore_classic`: the explore mock with the
 * hyper branch removed — the passthrough goes to the base feed, and the mix
 * (which in the explore mock already draws from base) is unchanged.
 */
export function recommendLearningFeedExploreClassicMock(
  store: MockStore,
  params: Record<string, unknown>,
  uid: string | null,
  helpers: ClassicExploreHelpers,
): RpcResult {
  const ctx = uid ? helpers.context(store, uid) : null;
  const settingsRow = store.rows("search_exploration_settings").find((r) => r.id === 1);
  const pct = Number(settingsRow?.exploration_pct ?? 20);
  const prefRow = uid ? store.rows("recommendation_preferences").find((r) => r.user_id === uid) : undefined;
  const exploreOk = prefRow?.explore_outside_focus !== false;

  if (!ctx || !exploreOk || pct <= 0 || pct >= 100) {
    return helpers.base(store, params, uid);
  }

  const limit = Math.max(1, Math.min(Number(params.p_limit ?? 12), 30));
  const offset = Math.max(0, Number(params.p_offset ?? 0));
  const poolSize = Math.min(30, limit * 4);
  const pool = helpers.base(store, { ...params, p_limit: poolSize, p_offset: 0 }, uid);
  if (pool.error || !Array.isArray(pool.data)) return pool;

  const inDomain: Row[] = [];
  const outDomain: Row[] = [];
  for (const row of pool.data as Row[]) {
    const d = helpers.candidateDomain(store, row);
    (d && d.domain === ctx.domain ? inDomain : outDomain).push(row);
  }
  const positioned = [
    ...inDomain.map((row, i) => ({ row, pos: (i + 1) / (100 - pct) })),
    ...outDomain.map((row, i) => ({ row, pos: (i + 1) / pct })),
  ].sort((a, b) => a.pos - b.pos || Number(b.row.score) - Number(a.row.score));

  const total = positioned.length;
  return ok(positioned.slice(offset, offset + limit).map(({ row }) => ({ ...row, total_count: total })));
}
