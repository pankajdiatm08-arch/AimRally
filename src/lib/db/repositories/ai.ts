/**
 * 241 — the AI understanding layer's answer cache, daily budget and usage.
 *
 * ⚠️  THREE TABLES WITH RLS ON AND NO POLICY. The `ai_*` service functions
 *     are executable by `service_role` only and check that role inside their
 *     bodies too, so `cacheLookup`, `reserveCall` and `recordOutcome` work
 *     ONLY through `serviceStore()` — the layer runs for signed-out
 *     searches and background sweeps, where there is no user to scope to.
 *     The two `admin_*` functions check the `platform` scope in Postgres and
 *     are called through the request-scoped `store()`.
 */
import { assertOk, type Client } from "./support";

type ClientGetter = () => Promise<Client>;

export type AiCacheHit = { key: string; value: unknown; provider: string; model: string; createdAt: string | null };
export type AiBudgetPosition = { used: number; limit: number; day: string | null };
export type AiCacheLookup = { hit: AiCacheHit | null; budget: AiBudgetPosition };
export type AiReservation = { allowed: boolean; used: number; limit: number; day: string | null };

export type AiUsageToday = {
  task: string;
  calls: number;
  cacheHits: number;
  fallbacks: number;
  fallbackReasons: Record<string, number>;
  answersByProvider: Record<string, number>;
};

export type AiAdminStatus = {
  day: string | null;
  dailyCallBudget: number;
  usedToday: number;
  updatedAt: string | null;
  updatedByName: string | null;
  today: AiUsageToday[];
  week: Array<{ day: string; calls: number; cacheHits: number; fallbacks: number }>;
  cache: { entries: number; oldest: string | null; newest: string | null };
};

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const num = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0);
const strOrNull = (v: unknown): string | null => (v === null || v === undefined || v === "" ? null : String(v));
const counts = (v: unknown): Record<string, number> =>
  Object.fromEntries(Object.entries(obj(typeof v === "string" ? safeJson(v) : v)).map(([k, n]) => [k, num(n)]));
function safeJson(s: string): unknown {
  try { return JSON.parse(s) as unknown; } catch { return {}; }
}

function toStatus(data: unknown): AiAdminStatus {
  const r = obj(data);
  const cache = obj(r.cache);
  return {
    day: strOrNull(r.day),
    dailyCallBudget: num(r.daily_call_budget),
    usedToday: num(r.used_today),
    updatedAt: strOrNull(r.updated_at),
    updatedByName: strOrNull(r.updated_by_name),
    today: (Array.isArray(r.today) ? r.today : []).map((row) => {
      const t = obj(row);
      return {
        task: String(t.task ?? ""),
        calls: num(t.calls),
        cacheHits: num(t.cache_hits),
        fallbacks: num(t.fallbacks),
        fallbackReasons: counts(t.fallback_reasons),
        answersByProvider: counts(t.answers_by_provider),
      };
    }),
    week: (Array.isArray(r.week) ? r.week : []).map((row) => {
      const w = obj(row);
      return { day: String(w.day ?? ""), calls: num(w.calls), cacheHits: num(w.cache_hits), fallbacks: num(w.fallbacks) };
    }),
    cache: { entries: num(cache.entries), oldest: strOrNull(cache.oldest), newest: strOrNull(cache.newest) },
  };
}

export function aiRepo(client: ClientGetter) {
  return {
    /** Service role only. One round trip: the first fresh cached answer among `keys` (the hit is counted) and today's budget. */
    async cacheLookup(input: { task: string; keys: string[]; maxAgeSeconds: number }): Promise<AiCacheLookup> {
      const sb = await client();
      const { data, error } = await sb.rpc("ai_cache_get", {
        p_task: input.task, p_keys: input.keys, p_max_age_seconds: Math.floor(input.maxAgeSeconds),
      });
      assertOk(error);
      const r = obj(data);
      const hit = r.hit ? obj(r.hit) : null;
      const budget = obj(r.budget);
      return {
        hit: hit && hit.key
          ? { key: String(hit.key), value: typeof hit.value === "string" ? safeJson(hit.value) : hit.value, provider: String(hit.provider ?? ""), model: String(hit.model ?? ""), createdAt: strOrNull(hit.created_at) }
          : null,
        budget: { used: num(budget.used), limit: num(budget.limit), day: strOrNull(budget.day) },
      };
    },

    /** Service role only. Takes one call from today's budget, atomically; `allowed: false` when it is spent. */
    async reserveCall(task: string): Promise<AiReservation> {
      const sb = await client();
      const { data, error } = await sb.rpc("ai_begin_call", { p_task: task });
      assertOk(error);
      const r = obj(data);
      return { allowed: r.allowed === true, used: num(r.used), limit: num(r.limit), day: strOrNull(r.day) };
    },

    /** Service role only. `answered` and `low_confidence` store the answer; everything but `answered` counts a fallback. */
    async recordOutcome(input: { task: string; outcome: string; key?: string; value?: unknown; provider?: string; model?: string }): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("ai_record_outcome", {
        p_task: input.task,
        p_outcome: input.outcome,
        p_key: input.key ?? null,
        p_value: input.value === undefined ? null : input.value,
        p_provider: input.provider ?? null,
        p_model: input.model ?? null,
      });
      assertOk(error);
    },

    /** `platform` scope, checked in Postgres. */
    async adminStatus(): Promise<AiAdminStatus> {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_ai_status", {});
      assertOk(error);
      return toStatus(data);
    },

    /** `platform` scope, a reason, and an audit row — all in Postgres. */
    async adminSetBudget(input: { dailyCallBudget: number; reason: string }): Promise<AiAdminStatus> {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_set_ai_settings", {
        p_daily_call_budget: input.dailyCallBudget, p_reason: input.reason,
      });
      assertOk(error);
      return toStatus(data);
    },
  };
}
export type AiRepo = ReturnType<typeof aiRepo>;
