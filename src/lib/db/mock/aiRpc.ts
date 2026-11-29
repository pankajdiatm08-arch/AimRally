/**
 * Mock mirrors of migration 241's five functions. Kept out of `rpc.ts`, which
 * only routes here — same refusals, same order, same JSON shapes.
 *
 * ⚠️  THE CACHE AND THE USAGE COUNTERS ARE MEMORY ON THIS DRIVER. They are
 *     runtime accounting, not fixtures: persisting them would ship a spent
 *     budget or someone's cached answers in mock-data/ (the `rate_limit_hits`
 *     lesson in pglite/seedCsv.ts). Only `ai_settings` persists. In Next dev a
 *     page and a route handler hold separate stores, so /admin/ai's counts can
 *     lag a test call on THIS driver — `dev:pglite` is the truthful one.
 */
import type { MockStore, Row } from "./store";
import { indiaCalendarDay } from "@/lib/format/financialYear";

type RpcResult = { data: unknown; error: { message: string } | null };
type Helpers = {
  isService: boolean;
  uid: string | null;
  /** rpc.ts's `requireScope`: FORBIDDEN for a non-admin, SCOPE_REQUIRED for an admin without it, null when allowed. */
  requireScope: (scope: string) => RpcResult | null;
  writeAudit: (entry: Row) => void;
};

const ok = (data: unknown): RpcResult => ({ data, error: null });
const fail = (message: string): RpcResult => ({ data: null, error: { message } });

const TASK = /^[a-z][a-z_]{1,40}$/;
const KEY = /^[0-9a-f]{64}$/;
const PROVIDER = /^[A-Za-z0-9_.:-]{1,80}$/;
const OUTCOMES = new Set(["answered", "low_confidence", "stale_cache", "scrub_refused", "budget_spent", "no_provider", "providers_failed", "invalid_answer", "timeout", "error"]);

/** The Asia/Kolkata calendar day, as `(now() at time zone 'Asia/Kolkata')::date`. */
export function aiDay(now = new Date()): string {
  return indiaCalendarDay(now);
}

function usageRow(store: MockStore, day: string, task: string): Row {
  const rows = store.rows("ai_usage_daily");
  let row = rows.find((r) => r.usage_day === day && r.task === task);
  if (!row) {
    row = { usage_day: day, task, calls: 0, cache_hits: 0, fallbacks: 0, fallback_reasons: {}, answers_by_provider: {}, updated_at: new Date().toISOString() };
    rows.push(row);
  }
  return row;
}

const bump = (map: unknown, key: string): Record<string, number> => {
  const m = { ...((map && typeof map === "object" ? map : {}) as Record<string, number>) };
  m[key] = Number(m[key] ?? 0) + 1;
  return m;
};

const usedToday = (store: MockStore, day: string): number =>
  store.rows("ai_usage_daily").filter((r) => r.usage_day === day).reduce((n, r) => n + Number(r.calls ?? 0), 0);

const budgetLimit = (store: MockStore): number => {
  const s = store.rows("ai_settings").find((r) => Number(r.id) === 1);
  return s ? Number(s.daily_call_budget ?? 0) : 0;
};

function status(store: MockStore): Record<string, unknown> {
  const day = aiDay();
  const settings = store.rows("ai_settings").find((r) => Number(r.id) === 1);
  const profile = settings?.updated_by ? store.rows("profiles").find((p) => p.id === settings.updated_by) : undefined;
  const usage = store.rows("ai_usage_daily");
  const today = usage.filter((r) => r.usage_day === day).sort((a, b) => String(a.task).localeCompare(String(b.task)));
  const weekStart = new Date(`${day}T00:00:00Z`).getTime() - 6 * 86_400_000;
  const byDay = new Map<string, { calls: number; cache_hits: number; fallbacks: number }>();
  for (const r of usage) {
    if (new Date(`${String(r.usage_day)}T00:00:00Z`).getTime() < weekStart) continue;
    const d = byDay.get(String(r.usage_day)) ?? { calls: 0, cache_hits: 0, fallbacks: 0 };
    d.calls += Number(r.calls ?? 0); d.cache_hits += Number(r.cache_hits ?? 0); d.fallbacks += Number(r.fallbacks ?? 0);
    byDay.set(String(r.usage_day), d);
  }
  const cache = store.rows("ai_answer_cache");
  const times = cache.map((c) => String(c.created_at)).sort();
  return {
    day,
    daily_call_budget: Number(settings?.daily_call_budget ?? 0),
    used_today: usedToday(store, day),
    updated_at: settings?.updated_at ?? null,
    updated_by_name: profile?.full_name ?? null,
    today: today.map((r) => ({ task: r.task, calls: r.calls, cache_hits: r.cache_hits, fallbacks: r.fallbacks, fallback_reasons: r.fallback_reasons, answers_by_provider: r.answers_by_provider })),
    week: [...byDay.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([d, v]) => ({ day: d, ...v })),
    cache: { entries: cache.length, oldest: times[0] ?? null, newest: times[times.length - 1] ?? null },
  };
}

export function aiRpcMock(store: MockStore, name: string, params: Record<string, unknown>, h: Helpers): RpcResult {
  const task = typeof params.p_task === "string" ? params.p_task : "";
  const day = aiDay();

  switch (name) {
    case "ai_cache_get": {
      if (!TASK.test(task)) return fail("VALIDATION_FAILED: unknown task");
      const keys = Array.isArray(params.p_keys) ? params.p_keys.map(String) : [];
      if (keys.length > 12) return fail("VALIDATION_FAILED: at most twelve cache keys");
      if (!h.isService) return fail("FORBIDDEN: the AI answer cache is reached by the service role only");
      const age = Math.max(0, Math.min(Number(params.p_max_age_seconds ?? 2_592_000), 31_536_000));
      const cutoff = Date.now() - age * 1000;
      const hits = store.rows("ai_answer_cache")
        .filter((c) => keys.includes(String(c.key)) && c.task === task && new Date(String(c.created_at)).getTime() > cutoff)
        .sort((a, b) => keys.indexOf(String(a.key)) - keys.indexOf(String(b.key)));
      const hit = hits[0];
      if (hit) {
        const row = usageRow(store, day, task);
        row.cache_hits = Number(row.cache_hits ?? 0) + 1;
      }
      return ok({
        hit: hit ? { key: hit.key, value: hit.value, provider: hit.provider, model: hit.model, created_at: hit.created_at } : null,
        budget: { used: usedToday(store, day), limit: budgetLimit(store), day },
      });
    }

    case "ai_begin_call": {
      if (!TASK.test(task)) return fail("VALIDATION_FAILED: unknown task");
      if (!h.isService) return fail("FORBIDDEN: the AI budget is spent by the service role only");
      const used = usedToday(store, day);
      const limit = budgetLimit(store);
      const allowed = limit > used;
      if (allowed) {
        const row = usageRow(store, day, task);
        row.calls = Number(row.calls ?? 0) + 1;
      }
      return ok({ allowed, used: used + (allowed ? 1 : 0), limit, day });
    }

    case "ai_record_outcome": {
      if (!TASK.test(task)) return fail("VALIDATION_FAILED: unknown task");
      const outcome = String(params.p_outcome ?? "").trim().toLowerCase();
      if (!OUTCOMES.has(outcome)) return fail("VALIDATION_FAILED: unknown outcome");
      const value = params.p_value ?? null;
      const stores = (outcome === "answered" || outcome === "low_confidence") && value !== null;
      if (outcome === "answered" && !stores) return fail("VALIDATION_FAILED: an answer carries its value");
      const key = typeof params.p_key === "string" ? params.p_key : "";
      const provider = typeof params.p_provider === "string" ? params.p_provider : "";
      const model = typeof params.p_model === "string" ? params.p_model : "";
      if (stores && !KEY.test(key)) return fail("VALIDATION_FAILED: an answer is stored under a sha256 key");
      if (stores && (!PROVIDER.test(provider) || model.length < 1 || model.length > 200)) return fail("VALIDATION_FAILED: an answer names its provider and model");
      if (stores && JSON.stringify(value).length > 16_000) return fail("VALIDATION_FAILED: an answer is at most 16000 bytes");
      if (!h.isService) return fail("FORBIDDEN: AI usage is recorded by the service role only");

      const now = new Date().toISOString();
      if (stores) {
        const cache = store.rows("ai_answer_cache");
        const existing = cache.find((c) => c.key === key);
        if (existing) Object.assign(existing, { task, value, provider, model, created_at: now });
        else cache.push({ key, task, value, provider, model, created_at: now });
        const cutoff = Date.now() - 90 * 86_400_000;
        for (let i = cache.length - 1; i >= 0; i--) {
          if (new Date(String(cache[i]?.created_at)).getTime() < cutoff) cache.splice(i, 1);
        }
        const row = usageRow(store, day, task);
        row.answers_by_provider = bump(row.answers_by_provider, provider);
      }
      if (outcome !== "answered" && outcome !== "stale_cache") {
        const row = usageRow(store, day, task);
        row.fallbacks = Number(row.fallbacks ?? 0) + 1;
        row.fallback_reasons = bump(row.fallback_reasons, outcome);
      }
      if (outcome === "stale_cache") {
        const row = store.rows("ai_usage_daily").find((r) => r.usage_day === day && r.task === task);
        if (row) row.cache_hits = Math.max(Number(row.cache_hits ?? 0) - 1, 0);
      }
      return ok({ recorded: outcome, stored: stores });
    }

    case "admin_ai_status": {
      const denied = h.requireScope("platform");
      if (denied) return denied;
      return ok(status(store));
    }

    case "admin_set_ai_settings": {
      const budget = Number(params.p_daily_call_budget);
      const reason = String(params.p_reason ?? "").trim();
      if (!Number.isInteger(budget) || budget < 0 || budget > 100_000) return fail("VALIDATION_FAILED: the daily call budget is between 0 and 100000");
      if (reason.length < 3) return fail("REASON_REQUIRED: say why the budget is changing");
      if (reason.length > 300) return fail("VALIDATION_FAILED: a reason is at most 300 characters");
      const denied = h.requireScope("platform");
      if (denied) return denied;
      const rows = store.rows("ai_settings");
      const row = rows.find((r) => Number(r.id) === 1);
      if (!row) return fail("CONFIGURATION_MISSING: the AI settings row is missing");
      const before = Number(row.daily_call_budget ?? 0);
      Object.assign(row, { daily_call_budget: budget, updated_by: h.uid, updated_at: new Date().toISOString() });
      store.persist("ai_settings");
      h.writeAudit({
        actor_id: h.uid, actor_role: "admin", action: "ai.settings_updated", entity_type: "ai_settings", entity_id: "1",
        reason, metadata: { daily_call_budget: { before, after: budget } },
      });
      return ok(status(store));
    }

    default:
      return fail(`Mock RPC "${name}" is not implemented — extend src/lib/db/mock/aiRpc.ts.`);
  }
}
