import { beforeAll, describe, expect, it } from "vitest";
import type { LearningRecommendation } from "@/lib/db";
import { fellBackToClassic, personalizedLearningRecommendations, type PersonalizedDeps } from "@/lib/recommendations/personalized";
import { DUAL_ROLE_ID, GITA_ID, LEARNER_ID, RAHUL_ID, RAJ_ID } from "../mock/store";
import { withSession, type SessionContext } from "./instance";

/**
 * The owner's Search suites with EVERY new flag ON (10 Oct 2026), on real
 * Postgres and the demo dataset, through the same TypeScript the /search page
 * runs (`personalizedLearningRecommendations`) — only HTTP is missing.
 *
 *   1. S6 #1, S7 A3/C16/D18/H32/S7-N1, S8 D14 — the class whose title was
 *      typed fell to #3 for Ravi and Rahul. Needs the hyper flag, the
 *      learner's own choice, and AI search understanding with a stored
 *      concept: 239's linked candidates are scored as if their concept had
 *      been typed, and personalized.ts only put back an exact match that was
 *      MISSING, never one that was buried. Fixed in personalized.ts.
 *   2. S8 D15 — "quant" returned no results.
 *   3. S7 A4 — a word only in a class's description was not found.
 *      Both need only the hyper flag: 249's exploration cap with NOTHING in
 *      the learner's field emptied the main list. Fixed in 269.
 *   4. Nothing else moved: wherever the field has a match, 269 returns
 *      exactly what it returned before, query by query.
 *   5. S6 #36 — page 2 empty — is the cap's designed bound, not a paging
 *      fault: the pages agree with the total they report.
 */
const service: SessionContext = { role: "service_role", userId: null };
const BOOT_MS = 600_000;
type Q = { query: <T = Record<string, unknown>>(q: string, p?: unknown[]) => Promise<{ rows: T[] }>; exec: (q: string) => Promise<unknown> };

// Exactly the set probe-owner-search-suites switched ON (its run log, 10 Oct),
// ancestors included; the three it was told to keep are left as shipped.
const NEW_FLAGS = [
  "enableReferralDeepLinks", "enableHyperPersonalRecommendations", "enablePromoteChannels", "enableInAppCalls",
  "enableMobileBottomNav", "enableCampaignDemandSignals", "enablePromoteChannelConnections", "enableAiUnderstanding",
  "enableAiSearchUnderstanding", "enableAiDemandUnderstanding", "enablePromoteInsights",
  "enableRecommendationExplicitConstraints", "enableReferralInviterName", "enableChangeRequestLink",
];
const D18 = { id: "11111111-1111-4111-8111-000000000001", title: "BPSC Mains answer structure — free walkthrough" };
const D18_TYPED = [D18.title, "BPSC Mains answer structure - free walkthrough", "BPSC Mains answer structure free walkthrough"];
// What the free-AI layer may answer for that title. The ON run's top card
// carried "related to your search: answer writing" with no lexicon source —
// a reason r3 writes only for an AI link — so this is stored the way
// `expandQueryForRanking` stores it, through `remember_query_expansion`.
const AI_CONCEPTS = ["answer writing", "bpsc mains", "bpsc"];
const SYLLOGISMS_CLASS = "11111111-1111-4111-8111-000000000012";
const PERSONAS: [string, string | null][] = [
  ["anonymous", null], ["learner", LEARNER_ID], ["dual", DUAL_ROLE_ID], ["rahul", RAHUL_ID], ["raj", RAJ_ID], ["gita", GITA_ID],
];
const GOLDEN_QUERIES = ["", "bpsc", "polity", "history", "ssc", "interview", "sql", "anita", "geography", "zzzxxqqq123"];
const FILTERS: [string | null, string | null][] = [[null, null], ["bpsc", null], [null, "hi"], ["bpsc", "en"]];

type Raw = Record<string, unknown>;
const toRecommendation = (row: Raw): LearningRecommendation => ({
  kind: String(row.kind ?? "session") as LearningRecommendation["kind"],
  entityId: String(row.entity_id ?? ""),
  title: String(row.title ?? ""),
  subtitle: String(row.subtitle ?? ""),
  href: String(row.href ?? "/discover"),
  score: Number(row.score ?? 0),
  rankReasons: Array.isArray(row.rank_reasons) ? row.rank_reasons.map(String) : [],
  metadata: row.metadata && typeof row.metadata === "object" ? row.metadata as Record<string, unknown> : {},
  totalCount: Number(row.total_count ?? 0),
});

async function as(sql: Q, uid: string | null): Promise<void> {
  await sql.exec("reset role");
  await sql.query(`select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true)`,
    [uid ?? "", JSON.stringify({ sub: uid, role: uid ? "authenticated" : "anon" })]);
  await sql.exec(uid ? "set local role authenticated" : "set local role anon");
}

/** A function call as `uid`, through RLS — or as the owner with `uid`'s claims (internal references). */
function call(fn: string, uid: string | null, args: unknown[], owner = false): Promise<Raw[]> {
  return withSession(service, async (sql) => {
    const q = sql as unknown as Q;
    await as(q, uid);
    if (owner) await q.exec("reset role");
    const r = await q.query<Raw>(`select * from public.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")})`, args);
    await q.exec("reset role");
    return r.rows;
  });
}
const asRows = async (p: Promise<Raw[]>) => (await p).map(toRecommendation);

async function setNewFlags(on: boolean): Promise<void> {
  await withSession(service, async (sql) => {
    const q = sql as unknown as Q;
    await q.exec("reset role");
    // rollout decides `enabled` (125/178); audiences set too, as flag-switch.mjs does.
    await q.query(on
      ? `update public.feature_flags set rollout = 'all', learner_enabled = true, mentor_enabled = true, anonymous_enabled = true where key = any($1::text[])`
      : `update public.feature_flags set rollout = 'none' where key = any($1::text[])`, [NEW_FLAGS]);
  });
}

const warnings: string[] = [];
/** personalized.ts's dependencies, each one the real RPC the repositories call. */
function depsFor(uid: string): PersonalizedDeps {
  return {
    active: async () => true,
    flag: async (key) => (await call("feature_flags_for_current_user", uid, ["learner"])).some((f) => f.key === key && f.enabled === true),
    listStrict: (i) => asRows(call("recommend_learning_feed_strict", uid, [i.query, i.vertical, i.language, i.limit, i.offset, i.useTone, i.useBehavior])),
    listExplore: (i) => asRows(call("recommend_learning_feed_explore", uid, [i.query, i.vertical, i.language, i.limit, i.offset, i.useTone, i.useBehavior])),
    listExploreClassic: (i) => asRows(call("recommend_learning_feed_explore_classic", uid, [i.query, i.vertical, i.language, i.limit, i.offset])),
    timeoutMs: 300_000, // serial PGlite under a busy machine; a timeout here would test the fallback instead
    warn: (message) => warnings.push(message),
    // The concept is stored before the search instead (see AI_CONCEPTS): the
    // real seam has a 1.5 s budget, and a missed budget would make the case vacuous.
  };
}
const search = (uid: string, query: string, limit = 10, page = 1) =>
  personalizedLearningRecommendations({ query, vertical: null, language: null, page, limit }, depsFor(uid));

describe("search stays query-first with every new flag ON (owner suites S6/S7/S8, 10 Oct)", () => {
  beforeAll(async () => {
    const before = { seed: process.env.PGLITE_SEED_CSV, dir: process.env.MOCK_DATA_DIR, ro: process.env.MOCK_DATA_READONLY };
    process.env.PGLITE_SEED_CSV = "1";
    process.env.MOCK_DATA_DIR = "mock-data";
    process.env.MOCK_DATA_READONLY = "1";
    try {
      await withSession(service, async (sql) => (sql as unknown as Q).query("select 1"));
    } finally {
      for (const [key, value] of [["PGLITE_SEED_CSV", before.seed], ["MOCK_DATA_DIR", before.dir], ["MOCK_DATA_READONLY", before.ro]] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
    await setNewFlags(true);
    // The probe's ON pass: both learner personas choose personalization.
    for (const uid of [LEARNER_ID, RAHUL_ID]) {
      expect((await call("set_recommendation_personalization", uid, [true]))[0]).toBeDefined();
    }
  }, BOOT_MS);

  it("1. the exact title — copied, hyphenated or unpunctuated — leads for Ravi and Rahul, even with an AI concept that outscores it", async () => {
    const buried: string[] = [];
    const wrong: string[] = [];
    for (const [name, uid] of [["learner", LEARNER_ID], ["rahul", RAHUL_ID]] as const) {
      for (const typed of D18_TYPED) {
        const stored = await call("remember_query_expansion", uid, [typed, AI_CONCEPTS, "test/free-ai"]);
        expect(Object.values(stored[0] ?? {})[0], `${name}: the AI concept was stored`).toBe(true);
        // The scenario is real: the SQL ranking alone puts linked items above the typed title.
        const ranked = (await asRows(call("recommend_learning_feed_explore", uid, [typed, null, null, 10, 0, false, false])))
          .filter((r) => !r.metadata.section);
        const at = ranked.findIndex((r) => r.entityId === D18.id);
        if (at > 0) buried.push(`${name} "${typed}": SQL #${at + 1}`);

        const page = await search(uid, typed);
        const ids = page.items.map((r) => r.entityId);
        if (ids[0] !== D18.id) wrong.push(`${name} "${typed}": ${ids.indexOf(D18.id) + 1 || "absent"} of ${ids.length} — first is "${page.items[0]?.title}"`);
        expect(new Set(ids).size, `${name} "${typed}": no row twice`).toBe(ids.length);
        expect(ids.length).toBeLessThanOrEqual(10);
        expect(fellBackToClassic(page), `${name} "${typed}": personalised, not the fallback`).toBe(false);
      }
    }
    expect(buried.length, "the AI-linked candidates outrank the typed title in SQL for every persona and variant").toBe(6);
    expect(wrong).toEqual([]);
    expect(warnings).toEqual([]);
  }, BOOT_MS);

  it("2. 'quant' — every match outside Ravi's field — returns those matches as results, each saying why (S8 D15)", async () => {
    const page = await search(LEARNER_ID, "quant", 20);
    expect(page.items.length).toBeGreaterThanOrEqual(2);
    expect(page.total).toBe(page.items.length);
    for (const item of page.items) {
      expect(item.rankReasons.length, item.title).toBeGreaterThan(0);
      if (item.rankReasons.includes("matches your words in the title")) expect(item.title).toMatch(/quant/i);
    }
    expect(page.items.some((r) => /quant/i.test(r.title))).toBe(true);
    // Not shown twice: nothing in the results is also "Also worth a look".
    const main = new Set(page.items.map((r) => r.entityId));
    expect((page.sections?.alsoWorthALook ?? []).filter((r) => main.has(r.entityId))).toEqual([]);
  }, BOOT_MS);

  it("3. a word only in a class's description finds that class on the page engine (S7 A4)", async () => {
    const page = await search(LEARNER_ID, "syllogisms", 12);
    expect(page.items.map((r) => r.entityId)).toContain(SYLLOGISMS_CLASS);
  }, BOOT_MS);

  it("4. wherever the field HAS a match, 269 returns exactly the pre-269 rows; it differs only where pre-269 had no results at all", async () => {
    let compared = 0;
    const unexplained: string[] = [];
    const changed: string[] = [];
    for (const [name, uid] of PERSONAS) {
      for (const text of [...GOLDEN_QUERIES, "quant", "syllogisms", "interview prep"]) {
        for (const [vertical, language] of FILTERS) {
          for (const offset of [0, 10]) {
            const args = [text, vertical, language, 10, offset, false, false];
            const ref = await call("recommend_learning_feed_explore_hyper_pre269", uid, args, true);
            const live = await call("recommend_learning_feed_explore_hyper", uid, args);
            compared++;
            if (JSON.stringify(ref) === JSON.stringify(live)) continue;
            changed.push(`${name} "${text}" v=${vertical ?? "-"} l=${language ?? "-"} off=${offset}`);
            // The only case 269 is allowed to change: pre-269's main list was empty
            // (offset 0) because nothing was in the field.
            const refMain = offset === 0
              ? ref.filter((r) => !(r.metadata as Raw | null)?.section).length
              : (await call("recommend_learning_feed_explore_hyper_pre269", uid, [text, vertical, language, 10, 0, false, false], true))
                .filter((r) => !(r.metadata as Raw | null)?.section).length;
            if (refMain !== 0) unexplained.push(`${name} "${text}" v=${vertical ?? "-"} l=${language ?? "-"} off=${offset}: pre-269 had ${refMain} main row(s)`);
          }
        }
      }
    }
    expect(compared).toBe(PERSONAS.length * (GOLDEN_QUERIES.length + 3) * FILTERS.length * 2);
    expect(unexplained).toEqual([]);
    // Not vacuous: the two failing queries did change for Ravi.
    expect(changed).toEqual(expect.arrayContaining([`learner "quant" v=- l=- off=0`, `learner "syllogisms" v=- l=- off=0`]));
    // And 249's cap still works where the field has matches (eval #26): Ravi's "interview".
    const interview = await call("recommend_learning_feed_explore_hyper", LEARNER_ID, ["interview", null, null, 10, 0, false, false]);
    expect(interview.some((r) => (r.metadata as Raw)?.section === "also_worth_a_look")).toBe(true);
  }, BOOT_MS);

  it("5. S6 #36 is consistent, not broken: 'Anita' as Ravi pages exactly through the total it reports", async () => {
    const p1 = await search(LEARNER_ID, "Anita", 10, 1);
    const p2 = await search(LEARNER_ID, "Anita", 10, 2);
    const ids1 = p1.items.map((r) => r.entityId), ids2 = p2.items.map((r) => r.entityId);
    expect(ids2.filter((id) => ids1.includes(id))).toEqual([]);
    expect(ids1.length + ids2.length).toBe(p1.total);
    expect(p1.pages).toBe(Math.ceil(p1.total / 10));
    // The cap at work (249 #26): fewer than a page of main results, the rest set apart.
    expect(p1.total).toBeLessThanOrEqual(10);
    expect(ids2).toEqual([]);
    expect(p1.sections?.alsoWorthALook.length ?? 0).toBeGreaterThan(0);
  }, BOOT_MS);

  it("6. every new flag OFF: the engine is the pre-230 path, so neither 269 nor the exact-match guard is reached", async () => {
    await setNewFlags(false);
    try {
      for (const [name, uid] of PERSONAS) {
        for (const text of [...GOLDEN_QUERIES, "quant", "syllogisms", D18.title]) {
          const live = await call("recommend_learning_feed_explore", uid, [text, null, null, 10, 0, false, false]);
          const off = await call("recommend_learning_feed_explore_pre230", uid, [text, null, null, 10, 0, false, false], true);
          expect(JSON.stringify(live), `${name} "${text}"`).toBe(JSON.stringify(off));
        }
      }
      const flags = await call("feature_flags_for_current_user", LEARNER_ID, ["learner"]);
      expect(flags.find((f) => f.key === "enableHyperPersonalRecommendations")?.enabled).toBe(false);
    } finally {
      await setNewFlags(true);
    }
  }, BOOT_MS);
});
