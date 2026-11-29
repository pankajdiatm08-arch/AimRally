import { beforeAll, describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";
import { callRpc } from "../mock/rpc";
import { MockStore } from "../mock/store";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  227 — A LEARNER CHOOSES PERSONALIZED RANKING, AGAINST REAL POSTGRES
 * ═══════════════════════════════════════════════════════════════════════
 *  · the new column defaults to NULL (never chosen) and round-trips
 *    true / false / null through the only writer;
 *  · RLS: a learner can neither read nor write another learner's choice;
 *  · the writer fails closed on the admin flag, refuses anonymous and
 *    non-learner callers, and the 093 settings writer cannot clobber it;
 *  · the classic ranker returns exactly what the existing explore returns
 *    with the admin flag off — through the exploration MIX branch, which
 *    only compiles when a real learner with a focus calls it (the 117/171
 *    blind spot), and keeps returning it with the flag on;
 *  · and the mock driver gives the same answers to the same sequence.
 */

const L = "72270000-0000-4000-8000-0000000000a1"; // learner with a focus
const B = "72270000-0000-4000-8000-0000000000b2"; // another learner
const P = "72270000-0000-4000-8000-0000000000c3"; // holds no learner role
const M = "72270000-0000-4000-8000-0000000000d4"; // partner who teaches the classes

const IN_TERM = "zzpgateinfieldalpha";
const OUT_TERM = "zzpgateoutfieldbeta";

const service: SessionContext = { role: "service_role", userId: null };
const anon: SessionContext = { role: "anon", userId: null };
const as = (userId: string): SessionContext => ({ role: "authenticated", userId });

const BOOT_MS = 300_000;

async function setHyperFlag(on: boolean): Promise<void> {
  await withSession(service, async (sql) => {
    await sql.query(
      `update public.feature_flags
          set rollout = $1, learner_enabled = $2, updated_at = now()
        where key = 'enableHyperPersonalRecommendations'`,
      [on ? "all" : "none", on],
    );
  });
}

async function setChoice(ctx: SessionContext, value: boolean | null): Promise<{ value?: boolean | null; error?: string }> {
  try {
    const out = await withSession(ctx, (sql) =>
      sql.query<{ v: boolean | null }>("select public.set_recommendation_personalization($1) as v", [value]),
    );
    return { value: out.rows[0]?.v ?? null };
  } catch (e) {
    const message = String((e as Error).message);
    return { error: message.match(/[A-Z_]{6,}/)?.[0] ?? message };
  }
}

/** What the database holds, read past RLS. */
async function stored(userId: string): Promise<boolean | null | "no row"> {
  const { rows } = await withSession(service, (sql) =>
    sql.query<{ personalized: boolean | null }>(
      "select personalized from public.recommendation_preferences where user_id = $1", [userId]),
  );
  return rows.length === 0 ? "no row" : rows[0]!.personalized;
}

async function explore(fn: "recommend_learning_feed_explore" | "recommend_learning_feed_explore_classic", ctx: SessionContext, query: string) {
  const args = fn === "recommend_learning_feed_explore" ? "$1, null, null, 10, 0, false, false" : "$1, null, null, 10, 0";
  const { rows } = await withSession(ctx, (sql) =>
    sql.query<Record<string, unknown>>(`select * from public.${fn}(${args})`, [query]));
  return rows;
}

beforeAll(async () => {
  await withSession(service, async (sql) => {
    const { rows: tracks } = await sql.query<{ key: string }>(
      "select key from public.verticals where enabled and key <> 'general' order by key limit 1");
    const track = tracks[0]?.key;
    if (!track) throw new Error("227 test: no enabled track to teach in");

    await sql.query("insert into auth.users (id) values ($1), ($2), ($3), ($4) on conflict (id) do nothing", [L, B, P, M]);
    await sql.query(
      `insert into public.profiles (id, full_name) values ($1,'227 learner'), ($2,'227 other'), ($3,'227 partner only'), ($4,'227 partner')
       on conflict (id) do update set full_name = excluded.full_name`, [L, B, P, M]);
    // The signup trigger grants every new account a learner role; P must not hold one.
    await sql.query("delete from public.role_memberships where user_id = $1 and role = 'learner'", [P]);
    await sql.query(
      `insert into public.role_memberships (user_id, role, status) values
         ($1,'learner','active'), ($2,'learner','active'), ($3,'mentor','active'), ($4,'mentor','active')
       on conflict (user_id, role) do update set status = 'active'`, [L, B, P, M]);
    await sql.query(
      "insert into public.mentor_profiles (user_id, verified_title) values ($1,'227 partner') on conflict (user_id) do nothing", [M]);
    await sql.query(
      `insert into public.mentor_credentials (user_id, domain, verified_title, evidence_class)
       values ($1, $2, '227 partner', 'document')`, [M, track]);

    // Two private domains, so the classifier's answer is ours and nobody else's.
    await sql.query(
      `insert into public.learning_domain_terms (term, domain_key, level, active)
       values ($1, 'zz_pgate_in', 1, true), ($2, 'zz_pgate_out', 1, true) on conflict (term) do nothing`,
      [IN_TERM, OUT_TERM]);
    await sql.query(
      `insert into public.learner_profiles (user_id, primary_vertical_key, current_level, area_of_study)
       values ($1, $2, 1, $3)
       on conflict (user_id) do update set primary_vertical_key = excluded.primary_vertical_key,
         current_level = excluded.current_level, area_of_study = excluded.area_of_study`,
      [L, track, IN_TERM]);

    // The OUT class also matches in its description, so the BASE feed ranks
    // it first. Only the exploration mix can put the in-field class ahead —
    // which is how the test below knows the mix branch actually ran.
    await sql.query(
      `insert into public.sessions
         (mentor_id, title, description, vertical_key, price_paise, mode, language,
          scheduled_at, duration_minutes, timezone, floor_learners, capacity, status)
       values ($1, $2, null, $4, 10000, 'video', 'en', now() + interval '10 days', 60, 'Asia/Kolkata', 1, 10, 'scheduled'),
              ($1, $3, 'zzpgate practice', $4, 10000, 'video', 'en', now() + interval '12 days', 60, 'Asia/Kolkata', 1, 10, 'scheduled')`,
      [M, `${IN_TERM} workshop zzpgate`, `${OUT_TERM} clinic zzpgate`, track]);
  });
}, BOOT_MS);

describe("227 — the column and its only writer, on real Postgres", () => {
  it("never chosen is NULL: no row reads as null, and a row made by another writer defaults to null", async () => {
    expect(await stored(L)).toBe("no row");
    await withSession(as(B), (sql) => sql.query("select public.set_search_exploration_preference(true)"));
    expect(await stored(B)).toBeNull();
  }, BOOT_MS);

  it("fails closed while the admin flag is off, and writes nothing", async () => {
    await setHyperFlag(false);
    expect(await setChoice(as(L), true)).toEqual({ error: "FEATURE_DISABLED" });
    expect(await stored(L)).toBe("no row");
  }, BOOT_MS);

  it("refuses an anonymous caller and a caller who holds no learner role", async () => {
    await setHyperFlag(true);
    expect(await setChoice(anon, true)).toEqual({ error: "UNAUTHENTICATED" });
    expect(await setChoice(as(P), true)).toEqual({ error: "ROLE_NOT_HELD" });
  }, BOOT_MS);

  it("round-trips true, false and null for the caller, and the caller reads it back through RLS", async () => {
    await setHyperFlag(true);
    for (const value of [true, false, null, true] as const) {
      expect(await setChoice(as(L), value)).toEqual({ value });
      expect(await stored(L)).toBe(value);
      const { rows } = await withSession(as(L), (sql) =>
        sql.query<{ personalized: boolean | null }>(
          "select personalized from public.recommendation_preferences where user_id = $1", [L]));
      expect(rows).toEqual([{ personalized: value }]);
    }
  }, BOOT_MS);

  it("RLS: another learner can neither read nor change it, and their own write lands on their own row", async () => {
    await setHyperFlag(true);
    expect(await setChoice(as(L), true)).toEqual({ value: true });

    const seen = await withSession(as(B), (sql) =>
      sql.query<{ n: number }>("select count(*)::int as n from public.recommendation_preferences where user_id = $1", [L]));
    expect(seen.rows[0]!.n).toBe(0);

    const updated = await withSession(as(B), (sql) =>
      sql.query("update public.recommendation_preferences set personalized = false where user_id = $1", [L]));
    expect(updated.affectedRows ?? 0).toBe(0);

    await expect(withSession(as(B), (sql) =>
      sql.query("insert into public.recommendation_preferences (user_id, personalized) values ($1, false)", [L]),
    )).rejects.toThrow(/row-level security|permission denied/i);

    expect(await setChoice(as(B), false)).toEqual({ value: false });
    expect(await stored(L)).toBe(true);
    expect(await stored(B)).toBe(false);
  }, BOOT_MS);

  it("saving digest settings through 093's writer leaves the choice alone", async () => {
    await setHyperFlag(true);
    expect(await setChoice(as(L), true)).toEqual({ value: true });
    await withSession(as(L), (sql) =>
      sql.query("select public.set_recommendation_preferences(true, false, 'weekly', 4, true)"));
    expect(await stored(L)).toBe(true);
  }, BOOT_MS);
});

describe("227 — the classic ranker, on real Postgres", () => {
  it("with the admin flag OFF it returns exactly what the existing explore returns — passthrough AND mix", async () => {
    await setHyperFlag(false);
    for (const ctx of [anon, as(B), as(L)]) {
      const existing = await explore("recommend_learning_feed_explore", ctx, "zzpgate");
      const classic = await explore("recommend_learning_feed_explore_classic", ctx, "zzpgate");
      expect(classic).toEqual(existing);
    }
    // L has a resolvable focus, so that call ran the MIX branch. Proven by
    // the order: the base feed ranks the out-of-field class first, and only
    // the mix's in-field weighting can put the in-field one ahead.
    const focus = await withSession(service, (sql) =>
      sql.query<{ domain_key: string }>("select domain_key from public.strict_learning_context_for_user($1)", [L]));
    expect(focus.rows[0]?.domain_key).toBe("zz_pgate_in");
    const base = await withSession(as(L), (sql) =>
      sql.query<{ title: string }>("select * from public.recommend_learning_feed('zzpgate', null, null, 10, 0)"));
    expect(base.rows[0]?.title).toBe(`${OUT_TERM} clinic zzpgate`);
    const mixed = await explore("recommend_learning_feed_explore_classic", as(L), "zzpgate");
    const titles = mixed.map((r) => String(r.title));
    expect(titles).toEqual([`${IN_TERM} workshop zzpgate`, `${OUT_TERM} clinic zzpgate`]);
  }, BOOT_MS);

  it("with the admin flag ON it still returns the flag-OFF ranking, while the existing explore keeps running", async () => {
    await setHyperFlag(false);
    const before = await explore("recommend_learning_feed_explore_classic", as(L), "zzpgate");
    await setHyperFlag(true);
    const after = await explore("recommend_learning_feed_explore_classic", as(L), "zzpgate");
    expect(after).toEqual(before);
    // The personalized path (171's explore, hyper on) still executes cleanly
    // for an opted-in learner — the mix branch over `_hyper`.
    const personal = await explore("recommend_learning_feed_explore", as(L), "zzpgate");
    expect(personal.length).toBeGreaterThan(0);
  }, BOOT_MS);
});

describe("227 — mock and Postgres agree on the writer", () => {
  it("the same sequence gives the same answers and leaves the same stored value", async () => {
    const PL = "72270000-0000-4000-8000-0000000000e5";
    const mock = new MockStore(false, true);
    mock.rows("profiles").push({ id: PL, full_name: "parity" }, { id: P, full_name: "partner only" });
    mock.rows("role_memberships").push(
      { user_id: PL, role: "learner", status: "active" },
      { user_id: P, role: "mentor", status: "active" },
    );
    const mockFlag = (on: boolean) => {
      const rows = mock.rows("feature_flags");
      const value = { key: "enableHyperPersonalRecommendations", enabled: on, rollout: on ? "all" : "none", learner_enabled: on, mentor_enabled: false, anonymous_enabled: false };
      const row = rows.find((r) => r.key === value.key);
      if (row) Object.assign(row, value); else rows.push(value);
    };

    await withSession(service, async (sql) => {
      await sql.query("insert into auth.users (id) values ($1) on conflict (id) do nothing", [PL]);
      await sql.query("insert into public.profiles (id, full_name) values ($1,'parity') on conflict (id) do nothing", [PL]);
      await sql.query(
        "insert into public.role_memberships (user_id, role, status) values ($1,'learner','active') on conflict (user_id, role) do nothing", [PL]);
    });

    type Step = { flag: boolean; who: "learner" | "anon" | "partner"; value: boolean | null };
    const steps: Step[] = [
      { flag: false, who: "learner", value: true },
      { flag: true, who: "anon", value: true },
      { flag: true, who: "partner", value: true },
      { flag: true, who: "learner", value: true },
      { flag: true, who: "learner", value: false },
      { flag: true, who: "learner", value: null },
      { flag: true, who: "learner", value: true },
    ];

    for (const step of steps) {
      await setHyperFlag(step.flag);
      mockFlag(step.flag);
      const uid = step.who === "learner" ? PL : step.who === "partner" ? P : null;
      const pg = await setChoice(uid ? as(uid) : anon, step.value);
      const m = await callRpc(mock, "set_recommendation_personalization", { p_personalized: step.value }, uid);
      const mockAnswer = m.error ? { error: m.error.message } : { value: m.data as boolean | null };
      expect(mockAnswer, JSON.stringify(step)).toEqual(pg);

      const pgStored = await stored(PL);
      const mockRow = mock.rows("recommendation_preferences").find((r) => r.user_id === PL);
      expect(mockRow ? (mockRow.personalized as boolean | null) : "no row", JSON.stringify(step)).toBe(pgStored);
    }
  }, BOOT_MS);
});
