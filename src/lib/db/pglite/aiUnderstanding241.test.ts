import { beforeAll, describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  241 — FREE AI UNDERSTANDING, AGAINST REAL POSTGRES
 * ═══════════════════════════════════════════════════════════════════════
 *  · the three switches ship off the documented way (rollout 'none');
 *  · the daily budget: reserved atomically, refused past the limit, 0 is a
 *    second off switch, and a staff change needs the platform scope, a
 *    reason, and writes an audit row naming the admin;
 *  · the cache: a miss, a stored answer served, max-age 0 is a miss, a
 *    stale hit taken back, low-confidence answers kept, the input never
 *    stored — only its hash;
 *  · RLS deny-all: no session — not even platform staff — reads or writes
 *    an ai_* row directly;
 *  · a stranger (signed in or out) is refused by every function and
 *    writes nothing;
 *  · owner cases S3 #73 / #74: an AI expansion of a learner's query
 *    (239's hyper_query_expansions) cannot bring a finished, expired,
 *    sold-out, private or dormant-track item into search.
 *
 *  Each test file boots its own PGlite, so the budget and flags changed
 *  here reach no other file.
 */

const service: SessionContext = { role: "service_role", userId: null };
const anon: SessionContext = { role: "anon", userId: null };
const as = (userId: string): SessionContext => ({ role: "authenticated", userId });

const BOOT_MS = 300_000;

const id = (n: number) => `72410000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const U = { STRANGER: id(1), LEARNER: id(2), MENTOR: id(3), FILLER: id(4), GYM: id(5) };
const S = { open: id(101), full: id(102), done: id(103), roster: id(104), unlisted: id(105), gym: id(106) };
const C = { open: id(201), expired: id(202) };

const KEY = (c: string) => c.repeat(64 / c.length);

let ADMIN = "";

type Outcome<T = Record<string, unknown>> = { data?: T; error?: string };
const codeOf = (message: string): string => message.match(/[A-Z_]{6,}/)?.[0] ?? message;

/** The bridge's exact call shape: named arguments, parameters untyped. */
async function call<T = Record<string, unknown>>(ctx: SessionContext, fn: string, args: Record<string, unknown>): Promise<Outcome<T>> {
  const keys = Object.keys(args);
  const list = keys.map((k, i) => `${k} => $${i + 1}`).join(", ");
  try {
    const { rows } = await withSession(ctx, (sql) =>
      sql.query<{ r: T }>(`select public.${fn}(${list}) as r`, keys.map((k) => args[k])),
    );
    return { data: rows[0]?.r };
  } catch (e) {
    return { error: codeOf(String((e as Error).message)) };
  }
}

async function rows<T = Record<string, unknown>>(ctx: SessionContext, q: string, params: unknown[] = []): Promise<T[]> {
  return (await withSession(ctx, (sql) => sql.query<T>(q, params))).rows;
}

const usage = async (task: string) =>
  (await rows<{ calls: number; cache_hits: number; fallbacks: number; fallback_reasons: Record<string, number>; answers_by_provider: Record<string, number> }>(
    service,
    `select calls, cache_hits, fallbacks, fallback_reasons, answers_by_provider from public.ai_usage_daily
      where usage_day = (now() at time zone 'Asia/Kolkata')::date and task = $1`,
    [task],
  ))[0] ?? { calls: 0, cache_hits: 0, fallbacks: 0, fallback_reasons: {}, answers_by_provider: {} };

const usedToday = async () =>
  Number((await rows<{ n: number }>(service, `select coalesce(sum(calls), 0)::int n from public.ai_usage_daily where usage_day = (now() at time zone 'Asia/Kolkata')::date`))[0]?.n ?? 0);

async function setBudget(n: number): Promise<void> {
  const r = await call(as(ADMIN), "admin_set_ai_settings", { p_daily_call_budget: n, p_reason: `241 test sets ${n}` });
  if (r.error) throw new Error(`could not set the budget: ${r.error}`);
}

beforeAll(async () => {
  await withSession(service, async (sql) => {
    await sql.exec("reset role");
    await sql.exec("alter table public.sessions disable trigger trg_commitment_limits");
    await sql.exec("alter table public.session_participants disable trigger trg_attendance_rollup");
    await sql.query("update public.verticals set enabled = true where key = 'tech'");
    await sql.query(
      `insert into public.verticals (key, label, category, enabled, sort_order)
       values ('zz_ai241_dormant', '241 dormant track', 'wellness', true, 995) on conflict (key) do update set enabled = true`,
    ); // made dormant once its class exists, below
    const people: [string, string][] = [
      [U.STRANGER, "241 stranger"], [U.LEARNER, "241 learner"], [U.MENTOR, "241 partner"], [U.FILLER, "241 filler"], [U.GYM, "241 dormant partner"],
    ];
    for (const [uid, name] of people) {
      await sql.query(
        `insert into auth.users (id, email, raw_user_meta_data) values ($1::uuid, $2, jsonb_build_object('full_name', $3::text)) on conflict (id) do nothing`,
        [uid, `${uid.slice(-4)}@t241.test`, name],
      );
      await sql.query(
        `insert into public.profiles (id, full_name) values ($1::uuid, $2) on conflict (id) do update set full_name = excluded.full_name`,
        [uid, name],
      );
      await sql.query(
        `insert into public.role_memberships (user_id, role, status) values ($1::uuid, 'learner', 'active')
         on conflict (user_id, role) do update set status = 'active'`,
        [uid],
      );
    }
    await sql.query(
      `insert into public.learner_profiles (user_id, primary_vertical_key, area_of_study, current_level) values ($1::uuid, 'tech', 'Data analyst', 2)
       on conflict (user_id) do update set primary_vertical_key = 'tech', area_of_study = 'Data analyst', current_level = 2`,
      [U.LEARNER],
    );
    for (const [uid, domain, title] of [[U.MENTOR, "tech", "Product Analyst, Flipkart"], [U.GYM, "zz_ai241_dormant", "Certified strength coach"]] as const) {
      await sql.query(
        `insert into public.role_memberships (user_id, role, status) values ($1::uuid, 'mentor', 'active') on conflict (user_id, role) do update set status = 'active'`,
        [uid],
      );
      await sql.query(
        `insert into public.mentor_profiles (user_id, verified_title, domain, bio, rating_avg, rating_count, sessions_completed)
         values ($1::uuid, $2, $3, 'Product analytics and SQL case interviews.', 4.6, 10, 6) on conflict (user_id) do nothing`,
        [uid, title, domain],
      );
      await sql.query(
        `insert into public.mentor_credentials (user_id, domain, verified_title, evidence_class) values ($1::uuid, $2, $3, 'document')`,
        [uid, domain, title],
      );
    }
    const day = 86_400_000;
    const at = (d: number) => new Date(Date.now() + d * day).toISOString();
    const sessions: [string, string, string, string, number, string, string][] = [
      [S.open, "Product Analytics Interview Clinic", U.MENTOR, "tech", 20, "scheduled", "public"],
      [S.full, "Product Analytics Sprint Weekend", U.MENTOR, "tech", 1, "scheduled", "public"],
      [S.done, "Product Analytics Warm-up", U.MENTOR, "tech", 20, "completed", "public"],
      [S.roster, "Product Analytics Private Coaching", U.MENTOR, "tech", 20, "scheduled", "roster"],
      [S.unlisted, "Product Analytics Unlisted Drill", U.MENTOR, "tech", 20, "scheduled", "unlisted"],
      [S.gym, "Product Analytics Strength Bootcamp", U.GYM, "zz_ai241_dormant", 20, "scheduled", "public"],
    ];
    for (const [sid, title, mentor, vertical, capacity, status, visibility] of sessions) {
      await sql.query(
        `insert into public.sessions (id, mentor_id, title, vertical_key, price_paise, mode, language, scheduled_at, duration_minutes, timezone, floor_learners, capacity, status, visibility)
         values ($1::uuid, $2::uuid, $3, $4, 0, 'video', 'en', $5::timestamptz, 60, 'Asia/Kolkata', 1, $6, $7, $8)`,
        [sid, mentor, title, vertical, status === "completed" ? at(-10) : at(10), capacity, status, visibility],
      );
    }
    await sql.query(
      `insert into public.session_participants (session_id, user_id, seat_status, response) values ($1::uuid, $2::uuid, 'confirmed', 'accepted')`,
      [S.full, U.FILLER],
    );
    await sql.query(
      `insert into public.campaigns (id, originator_id, title, vertical_key, per_learner_paise, viability_paise, floor_learners, status, expires_at, visibility, origin)
       values ($1::uuid, $3::uuid, 'Product analytics interview pool', 'tech', 10000, 30000, 3, 'gathering_learners', $4::timestamptz, 'public', 'learner'),
              ($2::uuid, $3::uuid, 'Product analytics weekend pool', 'tech', 10000, 30000, 3, 'expired', $5::timestamptz, 'public', 'learner')`,
      [C.open, C.expired, U.FILLER, at(20), at(-2)],
    );
    await sql.query("update public.verticals set enabled = false where key = 'zz_ai241_dormant'");
    await sql.exec("alter table public.sessions enable trigger trg_commitment_limits");
    await sql.exec("alter table public.session_participants enable trigger trg_attendance_rollup");

    const admin = await sql.query<{ id: string }>(
      `select p.id from public.profiles p
         join public.role_memberships m on m.user_id = p.id and m.role = 'admin' and m.status = 'active'
        where p.is_internal = true and public.has_scope(p.id, 'platform')
        order by p.id limit 1`,
    );
    ADMIN = admin.rows[0]?.id ?? "";
  });
  if (!ADMIN) throw new Error("241 test: the pglite boot bootstrapped no platform admin");
}, BOOT_MS);

describe("241 — the switches ship off", () => {
  it("master and both children: rollout 'none', every audience false, connected, children under the master", async () => {
    const flags = await rows<Record<string, unknown>>(service,
      `select key, rollout, enabled, learner_enabled, mentor_enabled, anonymous_enabled, is_connected, parent_key
         from public.feature_flags where key like 'enableAi%Understanding' order by key`);
    expect(flags).toEqual([
      { key: "enableAiDemandUnderstanding", rollout: "none", enabled: false, learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_connected: true, parent_key: "enableAiUnderstanding" },
      { key: "enableAiSearchUnderstanding", rollout: "none", enabled: false, learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_connected: true, parent_key: "enableAiUnderstanding" },
      { key: "enableAiUnderstanding", rollout: "none", enabled: false, learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_connected: true, parent_key: null },
    ]);
  }, BOOT_MS);
});

describe("241 — the daily budget", () => {
  it("is reserved one call at a time and refused past the limit", async () => {
    const before = await usedToday();
    await setBudget(before + 2);
    const one = await call<{ allowed: boolean; used: number; limit: number }>(service, "ai_begin_call", { p_task: "expand_query" });
    const two = await call<{ allowed: boolean; used: number; limit: number }>(service, "ai_begin_call", { p_task: "understand_post" });
    const three = await call<{ allowed: boolean; used: number; limit: number }>(service, "ai_begin_call", { p_task: "expand_query" });
    expect(one.data).toMatchObject({ allowed: true, used: before + 1, limit: before + 2 });
    expect(two.data).toMatchObject({ allowed: true, used: before + 2 });
    expect(three.data).toMatchObject({ allowed: false, used: before + 2, limit: before + 2 });
    expect(await usedToday()).toBe(before + 2); // the refused call spent nothing

    // The lookup reports the same position, so the engine refuses before reserving.
    const lookup = await call<{ budget: { used: number; limit: number } }>(service, "ai_cache_get", { p_task: "expand_query", p_keys: [KEY("0f")], p_max_age_seconds: 3600 });
    expect(lookup.data?.budget).toMatchObject({ used: before + 2, limit: before + 2 });
  }, BOOT_MS);

  it("a budget of 0 refuses the very first call", async () => {
    await setBudget(0);
    expect((await call(service, "ai_begin_call", { p_task: "match_campaign" })).data).toMatchObject({ allowed: false, limit: 0 });
    await setBudget(200);
  }, BOOT_MS);

  it("a staff change needs a reason and a valid number, and writes an audit row naming the admin", async () => {
    expect((await call(as(ADMIN), "admin_set_ai_settings", { p_daily_call_budget: 50, p_reason: "  " })).error).toBe("REASON_REQUIRED");
    expect((await call(as(ADMIN), "admin_set_ai_settings", { p_daily_call_budget: 100_001, p_reason: "too many" })).error).toBe("VALIDATION_FAILED");
    expect((await call(as(ADMIN), "admin_set_ai_settings", { p_daily_call_budget: -1, p_reason: "negative" })).error).toBe("VALIDATION_FAILED");

    const set = await call<{ daily_call_budget: number; updated_by_name: string | null }>(as(ADMIN), "admin_set_ai_settings", { p_daily_call_budget: 150, p_reason: "free tier is 20/day per model, 150 across the chain" });
    expect(set.error).toBeUndefined();
    expect(set.data?.daily_call_budget).toBe(150);

    const audit = await rows<{ actor_id: string; action: string; reason: string; metadata: { daily_call_budget: { before: number; after: number } } }>(service,
      `select actor_id, action, reason, metadata from public.audit_log where entity_type = 'ai_settings' order by id desc limit 1`);
    expect(audit[0]).toMatchObject({ actor_id: ADMIN, action: "ai.settings_updated", reason: "free tier is 20/day per model, 150 across the chain" });
    expect(audit[0]?.metadata.daily_call_budget).toEqual({ before: 200, after: 150 });
  }, BOOT_MS);
});

describe("241 — the answer cache", () => {
  const VALUE = { concepts: ["product analytics"], terms: ["sql", "case interview"], confidence: 0.9 };

  it("a miss, then the stored answer is served from the first matching key, and max age 0 is a miss", async () => {
    const k = KEY("a7");
    const hitsBefore = (await usage("expand_query")).cache_hits;
    const miss = await call<{ hit: unknown }>(service, "ai_cache_get", { p_task: "expand_query", p_keys: [k], p_max_age_seconds: 3600 });
    expect(miss.data?.hit).toBeNull();

    const stored = await call(service, "ai_record_outcome", { p_task: "expand_query", p_outcome: "answered", p_key: k, p_value: VALUE, p_provider: "gemini_flash_lite", p_model: "gemini/gemini-2.5-flash-lite" });
    expect(stored.data).toMatchObject({ recorded: "answered", stored: true });

    const hit = await call<{ hit: { key: string; value: typeof VALUE; provider: string } }>(service, "ai_cache_get", { p_task: "expand_query", p_keys: [KEY("b8"), k], p_max_age_seconds: 3600 });
    expect(hit.data?.hit).toMatchObject({ key: k, provider: "gemini_flash_lite", value: VALUE });
    expect((await usage("expand_query")).cache_hits).toBe(hitsBefore + 1);

    // The same key under another task is not this task's answer.
    expect((await call<{ hit: unknown }>(service, "ai_cache_get", { p_task: "understand_post", p_keys: [k], p_max_age_seconds: 3600 })).data?.hit).toBeNull();
    expect((await call<{ hit: unknown }>(service, "ai_cache_get", { p_task: "expand_query", p_keys: [k], p_max_age_seconds: 0 })).data?.hit).toBeNull();
  }, BOOT_MS);

  it("a stale hit is taken back, low-confidence answers are kept, and fallbacks are counted by reason", async () => {
    const before = await usage("understand_post");
    const k = KEY("c9");
    await call(service, "ai_record_outcome", { p_task: "understand_post", p_outcome: "low_confidence", p_key: k, p_value: { intent: "other", confidence: 0.2 }, p_provider: "groq", p_model: "groq/llama-3.3-70b-versatile" });
    expect((await call<{ hit: { key: string } }>(service, "ai_cache_get", { p_task: "understand_post", p_keys: [k], p_max_age_seconds: 3600 })).data?.hit?.key).toBe(k);
    await call(service, "ai_record_outcome", { p_task: "understand_post", p_outcome: "stale_cache" });
    await call(service, "ai_record_outcome", { p_task: "understand_post", p_outcome: "timeout" });
    await call(service, "ai_record_outcome", { p_task: "understand_post", p_outcome: "scrub_refused" });
    const after = await usage("understand_post");
    expect(after.cache_hits).toBe(before.cache_hits); // counted by the get, taken back by stale_cache
    expect(after.fallbacks - before.fallbacks).toBe(3); // low_confidence, timeout, scrub_refused
    expect(after.fallback_reasons.timeout ?? 0).toBe((before.fallback_reasons.timeout ?? 0) + 1);
    expect(after.answers_by_provider.groq ?? 0).toBe((before.answers_by_provider.groq ?? 0) + 1);
  }, BOOT_MS);

  it("refuses an answer without a value, a non-sha256 key, or an unknown outcome", async () => {
    expect((await call(service, "ai_record_outcome", { p_task: "expand_query", p_outcome: "answered", p_key: KEY("d1"), p_value: null, p_provider: "x", p_model: "y" })).error).toBe("VALIDATION_FAILED");
    expect((await call(service, "ai_record_outcome", { p_task: "expand_query", p_outcome: "answered", p_key: "not-a-hash", p_value: { a: 1 }, p_provider: "x", p_model: "y" })).error).toBe("VALIDATION_FAILED");
    expect((await call(service, "ai_record_outcome", { p_task: "expand_query", p_outcome: "flag_off" })).error).toBe("VALIDATION_FAILED");
  }, BOOT_MS);

  it("stores the hash and the answer, never the input", async () => {
    const cols = await rows<{ column_name: string }>(service,
      "select column_name from information_schema.columns where table_schema = 'public' and table_name = 'ai_answer_cache' order by column_name");
    expect(cols.map((c) => c.column_name)).toEqual(["created_at", "key", "model", "provider", "task", "value"]);
  }, BOOT_MS);

  it("admin_ai_status shows today's budget, usage per task and the cache, to platform staff", async () => {
    const s = await call<{ daily_call_budget: number; used_today: number; today: { task: string }[]; cache: { entries: number } }>(as(ADMIN), "admin_ai_status", {});
    expect(s.error).toBeUndefined();
    expect(s.data?.used_today).toBe(await usedToday());
    expect(s.data?.today.map((t) => t.task)).toEqual(expect.arrayContaining(["expand_query", "understand_post"]));
    expect(Number(s.data?.cache.entries)).toBeGreaterThanOrEqual(2);
  }, BOOT_MS);
});

describe("241 — RLS deny-all: no session touches an ai_* row directly", () => {
  const TABLES = ["ai_answer_cache", "ai_usage_daily", "ai_settings"];

  it("not a stranger, not signed out, not platform staff — reads see nothing or are refused", async () => {
    for (const table of TABLES) {
      const total = Number((await rows<{ n: number }>(service, `select count(*)::int n from public.${table}`))[0]?.n);
      expect(total, `${table} has rows to hide`).toBeGreaterThan(0);
      for (const [who, ctx] of [["stranger", as(U.STRANGER)], ["signed out", anon], ["platform admin", as(ADMIN)]] as const) {
        const seen = await rows<{ n: number }>(ctx, `select count(*)::int n from public.${table}`)
          .then((r) => Number(r[0]?.n), (e: Error) => (/permission denied|row-level security/i.test(e.message) ? 0 : Number.NaN));
        expect(seen, `${who} reading ${table}`).toBe(0);
      }
    }
  }, BOOT_MS);

  it("writes are refused or reach no row, and nothing changes", async () => {
    const budget = async () => Number((await rows<{ b: number }>(service, "select daily_call_budget b from public.ai_settings where id = 1"))[0]?.b);
    const before = await budget();
    for (const ctx of [as(U.STRANGER), as(ADMIN), anon]) {
      const upd = await withSession(ctx, (sql) => sql.query("update public.ai_settings set daily_call_budget = 99999 where id = 1"))
        .then((r) => r.affectedRows ?? 0, (e: Error) => (/permission denied|row-level security/i.test(e.message) ? 0 : -1));
      expect(upd).toBe(0);
      await expect(withSession(ctx, (sql) =>
        sql.query("insert into public.ai_answer_cache (key, task, value, provider, model) values ($1, 'expand_query', '{}'::jsonb, 'evil', 'evil/model')", [KEY("e2")]),
      )).rejects.toThrow(/permission denied|row-level security/i);
    }
    expect(await budget()).toBe(before);
    expect(await rows(service, "select 1 from public.ai_answer_cache where key = $1", [KEY("e2")])).toEqual([]);
  }, BOOT_MS);
});

describe("241 — a stranger is refused by every function and writes nothing", () => {
  it("the service functions refuse a signed-in stranger and a signed-out caller", async () => {
    const usedBefore = await usedToday();
    for (const ctx of [as(U.STRANGER), anon]) {
      expect((await call(ctx, "ai_cache_get", { p_task: "expand_query", p_keys: [KEY("a7")], p_max_age_seconds: 3600 })).error).toBe("FORBIDDEN");
      expect((await call(ctx, "ai_begin_call", { p_task: "expand_query" })).error).toBe("FORBIDDEN");
      expect((await call(ctx, "ai_record_outcome", { p_task: "expand_query", p_outcome: "answered", p_key: KEY("f3"), p_value: { poisoned: true }, p_provider: "evil", p_model: "evil/model" })).error).toBe("FORBIDDEN");
    }
    expect(await usedToday()).toBe(usedBefore);
    expect(await rows(service, "select 1 from public.ai_answer_cache where key = $1", [KEY("f3")])).toEqual([]);
  }, BOOT_MS);

  it("the staff functions refuse a non-admin, and the budget and audit log are unchanged", async () => {
    const auditBefore = Number((await rows<{ n: number }>(service, "select count(*)::int n from public.audit_log where entity_type = 'ai_settings'"))[0]?.n);
    expect((await call(as(U.STRANGER), "admin_ai_status", {})).error).toMatch(/FORBIDDEN|SCOPE_REQUIRED/);
    expect((await call(as(U.STRANGER), "admin_set_ai_settings", { p_daily_call_budget: 5, p_reason: "a stranger tries" })).error).toMatch(/FORBIDDEN|SCOPE_REQUIRED/);
    expect((await call(anon, "admin_set_ai_settings", { p_daily_call_budget: 5, p_reason: "signed out tries" })).error).toMatch(/FORBIDDEN|SCOPE_REQUIRED|UNAUTHENTICATED/);
    const after = await rows<{ b: number }>(service, "select daily_call_budget b from public.ai_settings where id = 1");
    expect(after[0]?.b).toBe(150);
    expect(Number((await rows<{ n: number }>(service, "select count(*)::int n from public.audit_log where entity_type = 'ai_settings'"))[0]?.n)).toBe(auditBefore);
  }, BOOT_MS);
});

describe("S3 #73 / #74 — an AI expansion cannot bring in what the ranker excludes", () => {
  const QUERY = "sql case interviews";
  const INELIGIBLE: Record<string, string> = {
    [S.done]: "finished class",
    [S.roster]: "private (roster) class",
    [S.unlisted]: "unlisted class",
    [S.gym]: "dormant-track class",
    [C.expired]: "expired pool",
  };

  const searchAsLearner = async () => (await withSession(as(U.LEARNER), (sql) => sql.query<{ entity_id: string; title: string }>(
    `select entity_id, title from public.recommend_learning_feed_explore(p_query => $1, p_limit => 50, p_offset => 0)`, [QUERY],
  ))).rows;

  it("the expansion reaches the ranker, and nothing finished, expired, private or dormant comes back", async () => {
    /*
     * ⚠️  THE AI FLAGS TOO, SINCE 250. This scenario is "an AI expansion",
     *     and 250 made both the write (`remember_query_expansion`) and the
     *     read (`ai_links`) obey the effective `enableAiSearchUnderstanding`
     *     — AI off means no AI influence, even from a warm cache. Turning on
     *     only Hyper used to be enough; after 250 the write is correctly
     *     refused (`data: false`), which is what this test reported until
     *     its arrangement stated the AI switch it depends on. The AI-off
     *     half is pinned in `aiOffWarmCache250.test.ts`.
     */
    await withSession(service, (sql) => sql.query(
      `update public.feature_flags set rollout = 'all', learner_enabled = true, mentor_enabled = true
        where key in ('enableHyperPersonalRecommendations', 'enableAiUnderstanding', 'enableAiSearchUnderstanding')`,
    ));
    const remembered = await call<boolean>(as(U.LEARNER), "remember_query_expansion", {
      p_query: QUERY, p_related: ["product analytics", "Product Analytics", "x"], p_provider: "gemini_flash_lite",
    });
    expect(remembered).toEqual({ data: true });
    const mine = await rows<{ related: string[]; provider: string }>(as(U.LEARNER), "select related, provider from public.hyper_query_expansions");
    expect(mine).toEqual([{ related: ["product analytics"], provider: "gemini_flash_lite" }]);
    // Never shared across learners: another learner cannot read it.
    expect(await rows(as(U.STRANGER), "select 1 from public.hyper_query_expansions")).toEqual([]);

    const feed = await withSession(as(U.LEARNER), (sql) => sql.query<{ kind: string; entity_id: string; title: string; rank_reasons: string[] }>(
      `select kind, entity_id, title, rank_reasons from public.recommend_learning_feed_explore(p_query => $1, p_limit => 50, p_offset => 0)`, [QUERY],
    ));
    const got = feed.rows.map((r) => r.entity_id);
    // Positive control first, or the exclusions below would pass vacuously.
    expect(got, `results: ${feed.rows.map((r) => r.title).join(" | ")}`).toContain(S.open);
    const leaked = got.filter((e) => e in INELIGIBLE).map((e) => INELIGIBLE[e]);
    expect(leaked, `results: ${feed.rows.map((r) => r.title).join(" | ")}`).toEqual([]);
  }, BOOT_MS);

  // Bug ledger row 35, fixed by 244: the AI-suggested concept used to bring
  // a SOLD-OUT class back at position 2 of 3 (S3 #74 says "still excluded"),
  // because 239's linked branch inherited plain search's "sold-out stays,
  // demoted". A suggestion now never brings in a full class; what the
  // learner TYPED still finds one by its own words.
  it("no sold-out class comes back through the expansion (244 · S3 #74)", async () => {
    expect((await searchAsLearner()).map((r) => r.entity_id)).not.toContain(S.full);
  }, BOOT_MS);

  it("a signed-out caller cannot plant an expansion", async () => {
    expect(await call<boolean>(anon, "remember_query_expansion", { p_query: QUERY, p_related: ["product analytics"], p_provider: "evil" })).toEqual({ data: false });
  }, BOOT_MS);
});
