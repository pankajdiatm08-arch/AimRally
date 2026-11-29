import { beforeAll, describe, expect, it } from "vitest";
import { callRpc } from "../mock/rpc";
import { MockStore, type Row } from "../mock/store";
import { HYPER_DOMAIN_TERMS, hyperContentLevel, hyperDomainForText } from "../mock/hyperRecommendations";
import { withSession, type SessionContext } from "./instance";

/**
 * Migration 230 on real Postgres — and the same rules through the mock.
 *
 *  1. the hyper vocabulary, classifier and level markers are identical in
 *     SQL and in the mock;
 *  2. with the hyper flag OFF, every dispatcher returns exactly what its
 *     *_pre230 clone returns, for a signed-in learner on the MIX branch (the
 *     in-chain check in 230 can only exercise the signed-out passthrough);
 *  3. with the flag ON, each owner rule holds — on both drivers, from one
 *     shared fixture.
 */
const service: SessionContext = { role: "service_role", userId: null };
const BOOT_MS = 300_000;
type Q = { query: <T = Record<string, unknown>>(q: string, p?: unknown[]) => Promise<{ rows: T[] }>; exec: (q: string) => Promise<unknown> };

const id = (n: number) => `72000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const U = { L: id(1), D: id(2), P: id(3), B: id(4), LOW: id(5), G: id(6), GYM: id(7), F: id(8), OPT: id(9) };
const S = {
  open: id(101), run2: id(102), done: id(103), full: id(104), joined: id(105), soon: id(106), far: id(107),
  sql: id(108), bpscLow: id(109), bpscGood: id(110),
};
const C = { py: id(201), sql: id(202), old: id(203) };
const day = 86_400_000;
const at = (d: number) => new Date(Date.now() + d * day).toISOString();

const PEOPLE: { id: string; name: string; learner?: boolean; mentor?: boolean }[] = [
  { id: U.L, name: "Lata Learner", learner: true }, { id: U.D, name: "Aditya Analyst", learner: true },
  { id: U.P, name: "Ishaan Bose", mentor: true }, { id: U.B, name: "Vikram Sharma", mentor: true },
  { id: U.LOW, name: "Manoj Gupta", mentor: true }, { id: U.G, name: "Anita Sinha", learner: true, mentor: true },
  { id: U.GYM, name: "Ravi Coach", mentor: true }, { id: U.F, name: "Filler", learner: true },
  { id: U.OPT, name: "Opted Out", learner: true },
];
const FOCUS: Row[] = [
  { user_id: U.L, primary_vertical_key: "tech", area_of_study: "Python programming", current_level: 2 },
  { user_id: U.OPT, primary_vertical_key: "tech", area_of_study: "Python programming", current_level: 2 },
  { user_id: U.D, primary_vertical_key: "tech", area_of_study: "Data analyst", current_level: 2 },
  { user_id: U.G, primary_vertical_key: "bpsc", current_level: 1 },
];
const MENTORS: Row[] = [
  { user_id: U.P, verified_title: "Software Engineer (Python), Zoho", domain: "tech", bio: "Patient with beginners.", rating_avg: 4.6, rating_count: 10, sessions_completed: 4 },
  { user_id: U.B, verified_title: "BPSC 66th Mains Qualified", domain: "bpsc", bio: "Data analyst and SQL coach, ex-FAANG.", rating_avg: 4.0, rating_count: 8, sessions_completed: 10 },
  { user_id: U.LOW, verified_title: "BPSC 64th Prelims Qualified", domain: "bpsc", bio: "Shortcuts.", rating_avg: 2.0, rating_count: 15, sessions_completed: 12 },
  { user_id: U.G, verified_title: "BPSC 68th Revenue Officer", domain: "bpsc", bio: "Polity.", rating_avg: 4.6, rating_count: 40, sessions_completed: 60 },
  { user_id: U.GYM, verified_title: "Certified strength coach", domain: "gym", bio: "Python-paced workouts for coders.", rating_avg: 4.0, rating_count: 3, sessions_completed: 3 },
];
const SESSIONS: Row[] = [
  { id: S.open, title: "Python Interview Bootcamp", mentor_id: U.P, scheduled_at: at(10) },
  { id: S.run2, title: "Python Interview Bootcamp", mentor_id: U.P, scheduled_at: at(11) },
  { id: S.done, title: "Python Interview Warm-up", mentor_id: U.P, scheduled_at: at(-10), status: "completed" },
  { id: S.full, title: "Python Sprint Weekend", mentor_id: U.P, scheduled_at: at(12), capacity: 1 },
  { id: S.joined, title: "Python Data Structures Clinic", mentor_id: U.P, scheduled_at: at(13) },
  { id: S.soon, title: "Python Interview Mock Panel", mentor_id: U.P, scheduled_at: at(3) },
  { id: S.far, title: "Python Interview Long Prep", mentor_id: U.P, scheduled_at: at(40) },
  { id: S.sql, title: "Advanced SQL Case Interviews", mentor_id: U.P, scheduled_at: at(14) },
  { id: S.bpscLow, title: "BPSC Polity Shortcut Batch", mentor_id: U.LOW, scheduled_at: at(9), vertical_key: "bpsc" },
  { id: S.bpscGood, title: "BPSC Prelims Polity Crash Course", mentor_id: U.G, scheduled_at: at(15), vertical_key: "bpsc" },
];
const CAMPAIGNS: Row[] = [
  { id: C.py, title: "Python interview practice group", vertical_key: "tech", status: "gathering_learners", expires_at: at(20) },
  { id: C.sql, title: "SQL case interview prep group", vertical_key: "tech", status: "open_to_mentors", expires_at: at(20) },
  { id: C.old, title: "Python weekend pool", vertical_key: "tech", status: "expired", expires_at: at(-2) },
];

// ── Postgres side ─────────────────────────────────────────────────────────
async function seedPg(sql: Q): Promise<void> {
  await sql.exec(`reset role`);
  await sql.exec(`update public.verticals set enabled = true where key = 'tech'`);
  await sql.exec(`alter table public.sessions disable trigger trg_commitment_limits`);
  await sql.exec(`alter table public.session_participants disable trigger trg_attendance_rollup`);
  for (const p of PEOPLE) {
    await sql.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1::uuid, $2, jsonb_build_object('full_name', $3::text))`,
      [p.id, `${p.id.slice(-4)}@t230.test`, p.name]);
    await sql.query(`update public.profiles set full_name = $2 where id = $1::uuid`, [p.id, p.name]);
    if (!p.learner) await sql.query(`update public.role_memberships set status = 'revoked' where user_id = $1::uuid and role = 'learner'`, [p.id]);
    if (p.mentor) await sql.query(`insert into public.role_memberships (user_id, role, status) values ($1::uuid, 'mentor', 'active') on conflict (user_id, role) do update set status = 'active'`, [p.id]);
  }
  for (const f of FOCUS) {
    await sql.query(`update public.learner_profiles set primary_vertical_key = $2, area_of_study = $3, current_level = $4 where user_id = $1::uuid`,
      [f.user_id, f.primary_vertical_key, f.area_of_study ?? null, f.current_level]);
  }
  for (const m of MENTORS) {
    await sql.query(`insert into public.mentor_profiles (user_id, verified_title, domain, bio, rating_avg, rating_count, sessions_completed) values ($1::uuid, $2, $3, $4, $5, $6, $7)`,
      [m.user_id, m.verified_title, m.domain, m.bio, m.rating_avg, m.rating_count, m.sessions_completed]);
    await sql.query(`insert into public.mentor_credentials (user_id, domain, verified_title, evidence_class) values ($1::uuid, $2, $3, 'document')`,
      [m.user_id, m.domain, m.verified_title]);
  }
  await sql.query(`insert into public.topics (slug, label, status) values ('sql', 'SQL', 'active') on conflict (slug) do nothing`);
  await sql.query(`insert into public.mentor_topics (user_id, topic_slug) values ($1::uuid, 'sql')`, [U.B]);
  for (const s of SESSIONS) {
    await sql.query(
      `insert into public.sessions (id, mentor_id, title, vertical_key, price_paise, mode, language, scheduled_at, duration_minutes, timezone, floor_learners, capacity, status, visibility)
       values ($1::uuid, $2::uuid, $3, $4, 0, 'video', 'en', $5::timestamptz, 60, 'Asia/Kolkata', 1, $6, $7, 'public')`,
      [s.id, s.mentor_id, s.title, s.vertical_key ?? "tech", s.scheduled_at, s.capacity ?? 20, s.status ?? "scheduled"]);
  }
  await sql.query(`insert into public.session_participants (session_id, user_id, seat_status, response) values ($1::uuid, $2::uuid, 'confirmed', 'accepted'), ($3::uuid, $4::uuid, 'confirmed', 'accepted')`,
    [S.full, U.F, S.joined, U.L]);
  for (const c of CAMPAIGNS) {
    await sql.query(
      `insert into public.campaigns (id, originator_id, title, vertical_key, per_learner_paise, viability_paise, floor_learners, status, expires_at, visibility, origin)
       values ($1::uuid, $2::uuid, $3, $4, 10000, 30000, 3, $5, $6::timestamptz, 'public', 'learner')`,
      [c.id, U.F, c.title, c.vertical_key, c.status, c.expires_at]);
  }
  await sql.query(`insert into public.recommendation_preferences (user_id, explore_outside_focus) values ($1::uuid, false)`, [U.OPT]);
  await sql.exec(`alter table public.sessions enable trigger trg_commitment_limits`);
  await sql.exec(`alter table public.session_participants enable trigger trg_attendance_rollup`);
}

async function setHyperPg(sql: Q, on: boolean): Promise<void> {
  await sql.query(
    `update public.feature_flags set rollout = $1, learner_enabled = $2, mentor_enabled = $2 where key = 'enableHyperPersonalRecommendations'`,
    [on ? "all" : "none", on]);
}

async function callPg(sql: Q, name: string, params: Record<string, unknown>, uid: string): Promise<Row[]> {
  const entries = Object.entries(params);
  const args = entries.map(([k], i) => `${k} => $${i + 1}`).join(", ");
  await sql.query(`select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true)`,
    [uid, JSON.stringify({ sub: uid, role: "authenticated" })]);
  await sql.exec(`set local role authenticated`);
  try {
    const r = await sql.query<Row>(`select * from public.${name}(${args})`, entries.map(([, v]) => v));
    return r.rows;
  } finally {
    await sql.exec(`reset role`);
  }
}

// ── Mock side, the same fixture ───────────────────────────────────────────
function buildMock(pgTerms: Row[]): MockStore {
  const store = new MockStore();
  const push = (t: string, rows: Row[]) => store.rows(t).push(...rows);
  push("profiles", PEOPLE.map((p) => ({ id: p.id, full_name: p.name })));
  push("role_memberships", PEOPLE.flatMap((p) => [
    ...(p.learner ? [{ user_id: p.id, role: "learner", status: "active" }] : []),
    ...(p.mentor ? [{ user_id: p.id, role: "mentor", status: "active" }] : []),
  ]));
  push("verticals", [
    { key: "tech", label: "Technology", category: "tech", enabled: true },
    { key: "bpsc", label: "BPSC", category: "exam", enabled: true },
    { key: "gym", label: "Fitness", category: "wellness", enabled: false },
  ]);
  const flag = (key: string, extra: Row = {}) => ({ key, enabled: true, rollout: "all", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, ...extra });
  push("feature_flags", [
    flag("enableSmartRecommendations", { anonymous_enabled: true }), flag("enableStrictDomainRecommendations", { learner_enabled: true }),
    flag("enableTrustWeightedPartnerRanking"), flag("enablePersonalizedPartnerHome"),
    flag("enableHyperPersonalRecommendations", { learner_enabled: true, mentor_enabled: true }),
  ]);
  push("learning_domain_terms", pgTerms);
  push("learner_profiles", FOCUS);
  push("mentor_profiles", MENTORS);
  push("mentor_credentials", MENTORS.map((m) => ({ user_id: m.user_id, domain: m.domain, verified_title: m.verified_title })));
  push("mentor_topics", [{ user_id: U.B, topic_slug: "sql" }]);
  push("sessions", SESSIONS.map((s) => ({ vertical_key: "tech", language: "en", floor_learners: 1, capacity: 20, status: "scheduled", visibility: "public", ...s })));
  push("session_participants", [{ session_id: S.full, user_id: U.F, seat_status: "confirmed" }, { session_id: S.joined, user_id: U.L, seat_status: "confirmed" }]);
  push("campaigns", CAMPAIGNS.map((c) => ({ floor_learners: 3, visibility: "public", originator_id: U.F, ...c })));
  push("recommendation_preferences", [{ user_id: U.OPT, explore_outside_focus: false }]);
  return store;
}

// ── The rules, as predicates both drivers must satisfy ────────────────────
type Call = { name: string; params: Record<string, unknown>; uid: string };
const hyper = (q: string, uid: string, tone = false): Call => ({ name: "recommend_learning_feed_hyper",
  params: { p_query: q, p_vertical: null, p_language: null, p_limit: 50, p_offset: 0, p_use_tone: tone, p_use_behavior: false }, uid });
const ids = (rows: Row[]) => rows.map((r) => String(r.entity_id ?? r.mentor_id));
const reasons = (rows: Row[], key: string) => ((rows.find((r) => String(r.entity_id ?? r.mentor_id) === key)?.rank_reasons ?? []) as string[]);
const READINESS = ["already has enough learners to run", "has reached its learner floor"];

const RULES: { name: string; call: Call; holds: (rows: Row[]) => boolean }[] = [
  { name: "P0-1 no finished class", call: hyper("python", U.L), holds: (r) => !ids(r).includes(S.done) },
  { name: "P0-1 no expired pool", call: hyper("python", U.L), holds: (r) => !ids(r).includes(C.old) },
  { name: "P0-1 sold-out keeps no readiness reason", call: hyper("python", U.L),
    holds: (r) => ids(r).includes(S.full) && !reasons(r, S.full).some((x) => READINESS.includes(x))
      && (r.find((x) => x.entity_id === S.full)?.metadata as Row).soldOut === true },
  { name: "P0-1 automatic shelf drops sold-out and joined", call: { name: "recommend_learning_feed_strict",
    params: { p_query: null, p_vertical: null, p_language: null, p_limit: 30, p_offset: 0, p_use_tone: false, p_use_behavior: false }, uid: U.L },
    holds: (r) => r.length > 0 && !ids(r).includes(S.full) && !ids(r).includes(S.joined) },
  { name: "P0-1 own class and card never shown", call: hyper("bpsc", U.G), holds: (r) => !ids(r).includes(S.bpscGood) && !ids(r).includes(U.G) },
  { name: "P0-2 verified claim kept for a live credential", call: hyper("python", U.D),
    holds: (r) => reasons(r, U.P).includes("their verified profile matches your words") },
  { name: "P0-2 verified claim removed for a bio-only match", call: hyper("data analyst", U.L),
    holds: (r) => ids(r).includes(U.B) && !reasons(r, U.B).includes("their verified profile matches your words") },
  { name: "P0-2 timing words only within 14 days", call: hyper("python interview", U.L, true),
    holds: (r) => reasons(r, S.soon).includes("Matches your explicit timing words") && !reasons(r, S.far).includes("Matches your explicit timing words") },
  { name: "P0-3 opted out → in-field only", call: { name: "recommend_learning_feed_explore",
    params: { p_query: "interview", p_vertical: null, p_language: null, p_limit: 30, p_offset: 0, p_use_tone: false, p_use_behavior: false }, uid: U.OPT },
    holds: (r) => r.length > 0 && r.every((x) => (x.metadata as Row).learningDomain === "python_programming") },
  { name: "P1-5 partner strip ignores the bio", call: { name: "recommended_mentors_for_learner", params: { p_limit: 6 }, uid: U.D },
    holds: (r) => !ids(r).includes(U.B) },
  { name: "P1-4 python partner reaches the python learner", call: { name: "recommended_mentors_for_learner", params: { p_limit: 6 }, uid: U.L },
    holds: (r) => ids(r).includes(U.P) },
  { name: "P1-5 partner feed: verified field only", call: { name: "mentor_opportunity_feed", params: { p_limit: 20, p_offset: 0 }, uid: U.B },
    holds: (r) => !ids(r).includes(C.sql) },
  { name: "P1-4 partner feed: python partner sees the python pool", call: { name: "mentor_opportunity_feed", params: { p_limit: 20, p_offset: 0 }, uid: U.P },
    holds: (r) => ids(r).includes(C.py) },
  { name: "P1-5 low-rated partner listed after the good one", call: hyper("bpsc polity", U.D),
    holds: (r) => ids(r).includes(S.bpscLow) && ids(r).indexOf(S.bpscLow) > ids(r).indexOf(S.bpscGood) },
  { name: "P2 identical runs collapse", call: hyper("python interview bootcamp", U.L),
    holds: (r) => { const runs = ids(r).filter((k) => k === S.open || k === S.run2); return runs.length === 1 && reasons(r, runs[0]!).includes("1 more upcoming date of this class"); } },
  { name: "dormant-track partner not recommended", call: hyper("python", U.D), holds: (r) => !ids(r).includes(U.GYM) },
];

let pgTerms: Row[] = [];

describe("230 — hyper recommendations on real Postgres, and the mock agreeing", () => {
  beforeAll(async () => {
    pgTerms = await withSession(service, async (sql) => {
      await seedPg(sql);
      const t = await sql.query<Row>(`select term, domain_key, level, active from public.learning_domain_terms`);
      return t.rows;
    });
  }, BOOT_MS);

  it("the hyper vocabulary is the same list in SQL and in the mock", async () => {
    const rows = await withSession(service, (sql) => sql.query<{ term: string; domain_key: string; level: number }>(
      `select term, domain_key, level from public.hyper_learning_domain_terms() order by term`));
    const sqlList = rows.rows.map((r) => `${r.term}|${r.domain_key}|${r.level}`);
    const tsList = [...HYPER_DOMAIN_TERMS].sort((a, b) => (a.term < b.term ? -1 : a.term > b.term ? 1 : 0)).map((t) => `${t.term}|${t.domain_key}|${t.level}`);
    expect(sqlList).toEqual(tsList);
  }, BOOT_MS);

  it("classifier and level markers agree across drivers", async () => {
    const texts = ["Python Django developer", "tech Pandas aur Data Analysis — Python (Hindi)", "GATE CSE Data Structures Revision",
      "Software Engineer (Python), Zoho", "Product Analyst, Swiggy", "AWS and Docker for DevOps", "BPSC Prelims Polity", "Core Java Interview Questions",
      "Exploring Java Island", "Machine Learning Foundations for Data Science", "kotlin android", "node.js and react", "c++ for beginners"];
    const titles = ["Advanced SQL Case Interviews", "Intermediate SQL", "SQL Basics for Beginners", "Python from Zero", "SQL for analysts", "BPSC Mains Advanced: Ethics"];
    const store = buildMock(pgTerms);
    const pg = await withSession(service, async (sql) => {
      const d: (string | null)[] = [];
      for (const t of texts) d.push((await sql.query<{ domain_key: string }>(`select domain_key from public.learning_domain_from_text_hyper($1)`, [t])).rows[0]?.domain_key ?? null);
      const l: (number | null)[] = [];
      for (const t of titles) l.push((await sql.query<{ l: number | null }>(`select public.hyper_content_level($1) l`, [t])).rows[0]?.l ?? null);
      return { d, l };
    });
    expect(texts.map((t) => hyperDomainForText(store, t)?.domain ?? null)).toEqual(pg.d);
    expect(titles.map((t) => hyperContentLevel(t))).toEqual(pg.l);
  }, BOOT_MS);

  it("flag OFF: each dispatcher returns exactly its *_pre230 clone, for a signed-in learner on the mix branch", async () => {
    const diff = await withSession(service, async (sql) => {
      await setHyperPg(sql, false);
      const out: string[] = [];
      for (const [uid, q] of [[U.G, ""], [U.G, "polity"], [U.L, "python"], [U.D, "sql"], [U.OPT, "interview"]] as const) {
        const a = await callPg(sql, "recommend_learning_feed_explore", { p_query: q, p_limit: 10, p_offset: 0 }, uid);
        const b = await callPg(sql, "recommend_learning_feed_explore_pre230", { p_query: q, p_limit: 10, p_offset: 0 }, uid);
        if (JSON.stringify(a) !== JSON.stringify(b)) out.push(`explore ${uid.slice(-2)} "${q}"`);
      }
      for (const uid of [U.D, U.L, U.G]) {
        const a = await callPg(sql, "recommended_mentors_for_learner", { p_limit: 6 }, uid);
        const b = await callPg(sql, "recommended_mentors_for_learner_pre230", { p_limit: 6 }, uid);
        if (JSON.stringify(a) !== JSON.stringify(b)) out.push(`partners ${uid.slice(-2)}`);
      }
      for (const uid of [U.B, U.P]) {
        const a = await callPg(sql, "mentor_opportunity_feed", { p_limit: 20, p_offset: 0 }, uid);
        const b = await callPg(sql, "mentor_opportunity_feed_pre230", { p_limit: 20, p_offset: 0 }, uid);
        if (JSON.stringify(a) !== JSON.stringify(b)) out.push(`partner feed ${uid.slice(-2)}`);
      }
      // A G (BPSC focus) query exercises the 117 mix branch, which the
      // migration's own signed-out check cannot reach.
      const focus = await sql.query<{ d: string | null }>(`select domain_key d from public.strict_learning_context_for_user($1::uuid)`, [U.G]);
      if (focus.rows[0]?.d !== "competitive_civil_service") out.push("fixture: G has no classic focus, the mix branch was not exercised");
      return out;
    });
    expect(diff).toEqual([]);
  }, BOOT_MS);

  it("flag ON: every owner rule holds in Postgres AND in the mock", async () => {
    const store = buildMock(pgTerms);
    const results = await withSession(service, async (sql) => {
      await setHyperPg(sql, true);
      const out: { rule: string; pg: boolean; mock: boolean; detail: string }[] = [];
      for (const rule of RULES) {
        const pgRows = await callPg(sql, rule.call.name, rule.call.params, rule.call.uid);
        const mockRes = await callRpc(store, rule.call.name, rule.call.params, rule.call.uid);
        const mockRows = Array.isArray(mockRes.data) ? (mockRes.data as Row[]) : [];
        const name = (k: string) => Object.entries({ ...U, ...S, ...C }).find(([, v]) => v === k)?.[0] ?? k.slice(-4);
        out.push({
          rule: rule.name, pg: rule.holds(pgRows), mock: mockRes.error === null && rule.holds(mockRows),
          detail: `pg=[${ids(pgRows).map(name).join(",")}] mock=${mockRes.error ? `ERROR ${mockRes.error.message}` : `[${ids(mockRows).map(name).join(",")}]`}`,
        });
      }
      await setHyperPg(sql, false);
      return out;
    });
    const failing = results.filter((r) => !r.pg || !r.mock).map((r) => `${r.rule} — pg ${r.pg} mock ${r.mock} — ${r.detail}`);
    expect(failing).toEqual([]);
  }, BOOT_MS);
});
