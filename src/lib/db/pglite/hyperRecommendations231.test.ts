import { beforeAll, describe, expect, it } from "vitest";
import { callRpc } from "../mock/rpc";
import { MockStore, type Row } from "../mock/store";
import {
  HYPER_AMBIGUOUS_CUES, HYPER_FILLERS, hyperConceptHits, hyperDemandCanonical, hyperDomainForText, hyperOsaDistance, hyperQueryPlan,
  hyperSpellingWords,
} from "../mock/hyperRecommendations";
import { withSession, type SessionContext } from "./instance";

/**
 * Migration 231 on real Postgres — and the same rules through the mock.
 *
 *  1. the new hyper vocabularies (homonym cues, filler words, spelling
 *     dictionary) and helpers (edit distance, query plan, demand buckets,
 *     concept matching) give the same answers in SQL and in the mock;
 *  2. the two owner-approved CLASSIC fixes do exactly what they say and no
 *     more: the edited base equals the pre-231 reference body (kept as
 *     `recommend_learning_feed_pre231`) minus dormant-only partners — same
 *     rows, same order, same scores — and only the partner-match reason
 *     text changes;
 *  3. with the hyper flag on, each round-2 rule holds on both drivers.
 */
const service: SessionContext = { role: "service_role", userId: null };
const BOOT_MS = 300_000;
type Q = { query: <T = Record<string, unknown>>(q: string, p?: unknown[]) => Promise<{ rows: T[] }>; exec: (q: string) => Promise<unknown> };

const id = (n: number) => `73000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const U = {
  J: id(1), H: id(2), D: id(3), BL: id(4), RJ: id(5), GD: id(6), GOOD: id(7), MID: id(8), PY: id(9), GYM: id(10),
  F1: id(11), F2: id(12), F3: id(13),
};
const S = { java: id(101), full: id(102), island: id(103), polGood: id(104), polMid: id(105), pyHi: id(106), pyEn: id(107), selfPy: id(108) };
const day = 86_400_000;
const at = (d: number) => new Date(Date.now() + d * day).toISOString();

const PEOPLE: { id: string; name: string; learner?: boolean; mentor?: boolean; lang?: string }[] = [
  { id: U.J, name: "Imran Ali", learner: true }, { id: U.H, name: "Sita Kumari", learner: true, lang: "hi" },
  { id: U.D, name: "Aditya Rao", learner: true }, { id: U.BL, name: "Sunita Devi", learner: true },
  { id: U.RJ, name: "Rohit Verma", mentor: true }, { id: U.GD, name: "Lina Dsouza", mentor: true },
  { id: U.GOOD, name: "Anita Sinha", mentor: true }, { id: U.MID, name: "Vikram Sharma", mentor: true },
  { id: U.PY, name: "Ishaan Bose", mentor: true }, { id: U.GYM, name: "Ravi Coach", mentor: true },
  { id: U.F1, name: "Filler One", learner: true }, { id: U.F2, name: "Filler Two", learner: true }, { id: U.F3, name: "Filler Three", learner: true },
];
const FOCUS: Row[] = [
  { user_id: U.J, primary_vertical_key: "tech", area_of_study: "Java developer", current_level: 2 },
  { user_id: U.H, primary_vertical_key: "tech", area_of_study: "Python programming", current_level: 1 },
  { user_id: U.D, primary_vertical_key: "tech", area_of_study: "Data analyst", current_level: 2 },
  { user_id: U.BL, primary_vertical_key: "bpsc", current_level: 1 },
];
const MENTORS: (Row & { cred?: string })[] = [
  { user_id: U.RJ, verified_title: "Java Developer, TCS Digital", domain: "tech", bio: "Core Java.", rating_avg: 4.4, rating_count: 12, sessions_completed: 15, cred: "tech" },
  { user_id: U.GD, verified_title: "Licensed tour guide", domain: "general", bio: "Budget travel.", rating_avg: 4.2, rating_count: 5, sessions_completed: 6 },
  { user_id: U.GOOD, verified_title: "BPSC 68th Revenue Officer", domain: "bpsc", bio: "Polity.", rating_avg: 4.6, rating_count: 40, sessions_completed: 60, cred: "bpsc" },
  { user_id: U.MID, verified_title: "BPSC 66th Mains Qualified", domain: "bpsc", bio: "Python and data science expert.", rating_avg: 4.0, rating_count: 8, sessions_completed: 10, cred: "bpsc" },
  { user_id: U.PY, verified_title: "Software Engineer (Python), Zoho", domain: "tech", bio: "Patient with beginners.", rating_avg: 4.6, rating_count: 10, sessions_completed: 4, cred: "tech" },
  { user_id: U.GYM, verified_title: "Certified strength coach", domain: "gym", bio: "Stamina for BPSC aspirants and Python coders.", rating_avg: 4.0, rating_count: 3, sessions_completed: 3, cred: "gym" },
];
const SESSIONS: Row[] = [
  { id: S.java, title: "Core Java Interview Questions", mentor_id: U.RJ, scheduled_at: at(10) },
  { id: S.full, title: "Full Stack Web Development with React", mentor_id: U.RJ, scheduled_at: at(11) },
  { id: S.island, title: "Exploring Java Island: Indonesia Travel Planning", mentor_id: U.GD, scheduled_at: at(10), vertical_key: "general" },
  { id: S.polGood, title: "BPSC Polity Revision with Anita", mentor_id: U.GOOD, scheduled_at: at(12), vertical_key: "bpsc" },
  { id: S.polMid, title: "BPSC Polity Revision with Vikram", mentor_id: U.MID, scheduled_at: at(12), vertical_key: "bpsc" },
  { id: S.pyHi, title: "Python Interview Drill (Hindi)", mentor_id: U.PY, scheduled_at: at(9), language: "hi" },
  { id: S.pyEn, title: "Python Interview Drill", mentor_id: U.PY, scheduled_at: at(9) },
  { id: S.selfPy, title: "Python Data Analyst Interview Mastery", mentor_id: U.MID, scheduled_at: at(9), vertical_key: "general" },
];
const SIGNALS: Row[] = [
  { user_id: U.F1, query_text: "Python interview prep" }, { user_id: U.F2, query_text: "python interviews" },
  { user_id: U.F3, query_text: "PYTHON INTERVIEW" }, { user_id: U.J, query_text: "python flask for acme traders" },
];

// ── Postgres side ─────────────────────────────────────────────────────────
async function seedPg(sql: Q): Promise<void> {
  await sql.exec(`reset role`);
  await sql.exec(`update public.verticals set enabled = true where key in ('tech', 'general')`);
  await sql.exec(`alter table public.sessions disable trigger trg_commitment_limits`);
  for (const p of PEOPLE) {
    await sql.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1::uuid, $2, jsonb_build_object('full_name', $3::text))`,
      [p.id, `${p.id.slice(-4)}@t231.test`, p.name]);
    await sql.query(`update public.profiles set full_name = $2, preferred_language = $3 where id = $1::uuid`, [p.id, p.name, p.lang ?? "en"]);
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
    if (m.cred) {
      await sql.query(`insert into public.mentor_credentials (user_id, domain, verified_title, evidence_class) values ($1::uuid, $2, $3, 'document')`,
        [m.user_id, m.cred, m.verified_title]);
    }
  }
  for (const s of SESSIONS) {
    await sql.query(
      `insert into public.sessions (id, mentor_id, title, vertical_key, price_paise, mode, language, scheduled_at, duration_minutes, timezone, floor_learners, capacity, status, visibility)
       values ($1::uuid, $2::uuid, $3, $4, 0, 'video', $5, $6::timestamptz, 60, 'Asia/Kolkata', 1, 20, 'scheduled', 'public')`,
      [s.id, s.mentor_id, s.title, s.vertical_key ?? "tech", s.language ?? "en", s.scheduled_at]);
  }
  for (const g of SIGNALS) {
    await sql.query(
      `insert into public.learner_search_signals (user_id, query_text, query_normalized, query_fingerprint, vertical_key, topic_tokens, visibility, last_searched_at, expires_at)
       select $1::uuid, $2::text, n, encode(digest(n, 'sha256'), 'hex'), 'tech', public.learning_text_tokens($2::text), 'private', now() - interval '1 day', now() + interval '20 days'
         from (select public.learning_text_normalized($2::text) n) x`, [g.user_id, g.query_text]);
  }
  await sql.exec(`alter table public.sessions enable trigger trg_commitment_limits`);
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
function buildMock(pgTerms: Row[], pgTopics: Row[]): MockStore {
  const store = new MockStore();
  const push = (t: string, rows: Row[]) => store.rows(t).push(...rows);
  push("profiles", PEOPLE.map((p) => ({ id: p.id, full_name: p.name, preferred_language: p.lang ?? "en" })));
  push("role_memberships", PEOPLE.flatMap((p) => [
    ...(p.learner ? [{ user_id: p.id, role: "learner", status: "active" }] : []),
    ...(p.mentor ? [{ user_id: p.id, role: "mentor", status: "active" }] : []),
  ]));
  push("verticals", [
    { key: "tech", label: "Technology", category: "tech", enabled: true },
    { key: "bpsc", label: "BPSC", category: "exam", enabled: true },
    { key: "general", label: "Anything else", category: "research", enabled: true },
    { key: "gym", label: "Fitness", category: "wellness", enabled: false },
  ]);
  const flag = (key: string, extra: Row = {}) => ({ key, enabled: true, rollout: "all", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, ...extra });
  push("feature_flags", [
    flag("enableSmartRecommendations", { anonymous_enabled: true }), flag("enableStrictDomainRecommendations", { learner_enabled: true }),
    flag("enableTrustWeightedPartnerRanking"), flag("enablePersonalizedPartnerHome"),
    flag("enableHyperPersonalRecommendations", { learner_enabled: true, mentor_enabled: true }),
  ]);
  push("learning_domain_terms", pgTerms);
  push("topics", pgTopics);
  push("learner_profiles", FOCUS);
  push("mentor_profiles", MENTORS.map(({ cred: _cred, ...m }) => m));
  push("mentor_credentials", MENTORS.filter((m) => m.cred).map((m) => ({ user_id: m.user_id, domain: m.cred, verified_title: m.verified_title })));
  push("sessions", SESSIONS.map((s) => ({ vertical_key: "tech", language: "en", floor_learners: 1, capacity: 20, status: "scheduled", visibility: "public", ...s })));
  push("learner_search_signals", SIGNALS.map((g, i) => ({
    id: `sig-${i}`, ...g, vertical_key: "tech", last_searched_at: at(-1), expires_at: at(20), visibility: "private",
  })));
  return store;
}
function setHyperMock(store: MockStore, on: boolean): void {
  const f = store.rows("feature_flags").find((r) => r.key === "enableHyperPersonalRecommendations") as Row;
  Object.assign(f, { enabled: on, rollout: on ? "all" : "none", learner_enabled: on, mentor_enabled: on });
}

// ── Rules both drivers must satisfy (hyper on) ─────────────────────────────
type Call = { name: string; params: Record<string, unknown>; uid: string };
const search = (q: string, uid: string, extra: Record<string, unknown> = {}): Call => ({ name: "recommend_learning_feed_explore",
  params: { p_query: q, p_vertical: null, p_language: null, p_limit: 30, p_offset: 0, p_use_tone: false, p_use_behavior: false, ...extra }, uid });
const hyper = (q: string, uid: string): Call => ({ name: "recommend_learning_feed_hyper",
  params: { p_query: q, p_vertical: null, p_language: null, p_limit: 50, p_offset: 0, p_use_tone: false, p_use_behavior: false }, uid });
const ids = (rows: Row[]) => rows.map((r) => String(r.entity_id ?? r.mentor_id ?? r.query_term));
const reasons = (rows: Row[], key: string) => ((rows.find((r) => String(r.entity_id ?? r.mentor_id) === key)?.rank_reasons ?? []) as string[]);
const before = (rows: Row[], a: string, b: string) => ids(rows).includes(a) && ids(rows).includes(b) && ids(rows).indexOf(a) < ids(rows).indexOf(b);

const RULES: { name: string; call: Call; holds: (rows: Row[]) => boolean }[] = [
  { name: "#28 'java' never returns Java Island", call: search("java", U.J), holds: (r) => ids(r).includes(S.java) && !ids(r).includes(S.island) },
  // (Both bases retrieve on the literal phrase; the mock base also on any single word, Postgres only on topic slugs.)
  { name: "#28 a query in the other sense still can", call: hyper("java island", U.J), holds: (r) => ids(r).includes(S.island) },
  { name: "#59 a misspelled query finds the corrected words, and says which", call: hyper("pyhton intervw", U.D),
    holds: (r) => reasons(r, S.pyEn).includes("matches your search words: python, interview") },
  { name: "#54 the better-rated partner's class leads", call: hyper("bpsc polity revision", U.D), holds: (r) => before(r, S.polGood, S.polMid) },
  { name: "#10 the profile language is named, with no filter chosen", call: hyper("python interview", U.H),
    holds: (r) => reasons(r, S.pyHi).includes("runs in your preferred language") && !reasons(r, S.pyEn).includes("runs in your preferred language") },
  { name: "trust: an open-track class off its partner's credential ranks below the verified one", call: hyper("interview", U.D),
    holds: (r) => before(r, S.pyEn, S.selfPy) },
  { name: "#5 'Same learning field' for the subject, 'Related' for the broad field", call: { name: "recommend_learning_feed_strict",
    params: { p_query: null, p_vertical: null, p_language: null, p_limit: 30, p_offset: 0, p_use_tone: false, p_use_behavior: false }, uid: U.J },
    holds: (r) => reasons(r, S.java).includes("Same learning field") && reasons(r, S.full).includes("Related to your learning field") && !ids(r).includes(S.island) },
  { name: "#58 an explicit query that names a field leads the search", call: search("python interview", U.BL),
    holds: (r) => r.length > 0 && (r[0]?.metadata as Row).learningDomain === "python_programming" },
  { name: "#51 one need typed three ways is one bucket; one learner stays hidden", call: { name: "partner_demand_summary",
    params: { p_days: 30, p_min_learners: 3 }, uid: U.PY },
    holds: (r) => r.length === 1 && r[0]?.query_term === "python interview" && Number(r[0]?.learner_count) === 3 },
];

let pgTerms: Row[] = [];
let pgTopics: Row[] = [];

describe("231 — round 2 on real Postgres, and the mock agreeing", () => {
  beforeAll(async () => {
    const got = await withSession(service, async (sql) => {
      await seedPg(sql);
      const t = await sql.query<Row>(`select term, domain_key, level, active from public.learning_domain_terms`);
      const tp = await sql.query<Row>(`select slug, label, status from public.topics`);
      return { t: t.rows, tp: tp.rows };
    });
    pgTerms = got.t;
    pgTopics = got.tp;
  }, BOOT_MS);

  it("the homonym cues, filler words and spelling dictionary are the same in SQL and in the mock", async () => {
    const pg = await withSession(service, async (sql) => {
      const cues = await sql.query<{ term: string; cue: string }>(`select term, cue from public.hyper_ambiguous_term_cues() order by term, cue`);
      const words = await sql.query<{ word: string }>(`select word from public.hyper_spelling_words() order by word`);
      const fillers: boolean[] = [];
      for (const w of [...HYPER_FILLERS]) fillers.push((await sql.query<{ f: boolean }>(`select public.hyper_is_filler($1) f`, [w])).rows[0]?.f === true);
      const notFillers: boolean[] = [];
      for (const w of ["python", "interview", "learning", "sql", "case", "hindi"]) notFillers.push((await sql.query<{ f: boolean }>(`select public.hyper_is_filler($1) f`, [w])).rows[0]?.f === true);
      return { cues: cues.rows.map((r) => `${r.term}|${r.cue}`), words: words.rows.map((r) => r.word), fillers, notFillers };
    });
    const ts = [...HYPER_AMBIGUOUS_CUES].map((c) => `${c.term}|${c.cue}`).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    expect(pg.cues).toEqual(ts);
    expect(pg.fillers.every(Boolean)).toBe(true);
    expect(pg.notFillers.some(Boolean)).toBe(false);
    const store = buildMock(pgTerms, pgTopics);
    expect(pg.words).toEqual([...hyperSpellingWords(store)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
  }, BOOT_MS);

  it("edit distance, query plans, demand buckets, concept hits and the classifier agree across drivers", async () => {
    const pairs: [string, string][] = [["pyhton", "python"], ["intervw", "interview"], ["analitics", "analytics"], ["", "sql"], ["kotlin", "kotlin"], ["abc", "cab"]];
    const queries = ["pyhton data analitics intervw", "Python interviews on weekends", "java island trip", "vikram polity", "kotlin",
      "I need advanced python interview practice in hindi on weekends under 500 rupees", "sql case interviews", "dta analist"];
    const demand = ["SQL case interviews", "sql case interview prep", "SQL Case Interview practice help", "Help with Python interviews", "basics of economics"];
    const texts = ["Exploring Java Island: Indonesia Travel Planning", "Core Java Interview Questions", "Python snake handling at the zoo", "Python Data Analyst"];
    const store = buildMock(pgTerms, pgTopics);
    const pg = await withSession(service, async (sql) => {
      const d: number[] = [];
      for (const [a, b] of pairs) d.push(Number((await sql.query<{ n: number }>(`select public.hyper_osa_distance($1, $2) n`, [a, b])).rows[0]?.n));
      const plans: unknown[] = [];
      for (const q of queries) {
        const r = (await sql.query<{ cq: string; corrected: boolean; concepts: string[] }>(`select cq, corrected, concepts from public.hyper_query_plan($1)`, [q])).rows[0];
        plans.push({ cq: r?.cq, corrected: r?.corrected, concepts: r?.concepts });
      }
      const canon: string[] = [];
      for (const t of demand) canon.push(String((await sql.query<{ c: string }>(`select public.hyper_demand_canonical($1) c`, [t])).rows[0]?.c));
      const hits = (await sql.query<{ h: string[] }>(`select public.hyper_concept_hits(' advanced python interview drill hindi weekend batch ', $1::text[]) h`,
        [["python", "interviews", "weekends", "sql", "ml"]])).rows[0]?.h;
      const domains: (string | null)[] = [];
      for (const t of texts) domains.push((await sql.query<{ d: string }>(`select domain_key d from public.learning_domain_from_text_hyper($1)`, [t])).rows[0]?.d ?? null);
      return { d, plans, canon, hits, domains };
    });
    expect(pairs.map(([a, b]) => hyperOsaDistance(a, b))).toEqual(pg.d);
    expect(queries.map((q) => { const p = hyperQueryPlan(store, q); return { cq: p.cq, corrected: p.corrected, concepts: p.concepts }; })).toEqual(pg.plans);
    expect(demand.map(hyperDemandCanonical)).toEqual(pg.canon);
    expect(hyperConceptHits(" advanced python interview drill hindi weekend batch ", ["python", "interviews", "weekends", "sql", "ml"])).toEqual(pg.hits);
    expect(texts.map((t) => hyperDomainForText(store, t)?.domain ?? null)).toEqual(pg.domains);
  }, BOOT_MS);

  it("CLASSIC (7): the edited base is the pre-231 base minus dormant-only partners — same rows, same order, same scores", async () => {
    const out = await withSession(service, async (sql) => {
      await setHyperPg(sql, false);
      const problems: string[] = [];
      let removedSeen = 0;
      for (const [uid, q] of [[U.D, "python"], [U.BL, "bpsc"], [U.J, "java"], [U.H, ""], [U.D, "coach"]] as const) {
        await sql.query(`select set_config('request.jwt.claim.sub', $1, true)`, [uid]);
        const old = await sql.query<Row>(
          `select o.kind, o.entity_id, o.score, o.rank_reasons, (o.kind = 'mentor' and public.partner_verified_only_in_dormant_tracks(o.entity_id::uuid)) dormant
             from public.recommend_learning_feed_pre231($1, null, null, 30, 0)
                  with ordinality as o(kind, entity_id, title, subtitle, href, score, rank_reasons, metadata, total_count, n) order by o.n`, [q]);
        const now = await sql.query<Row>(
          `select x.kind, x.entity_id, x.score, x.rank_reasons, x.total_count
             from public.recommend_learning_feed($1, null, null, 30, 0)
                  with ordinality as x(kind, entity_id, title, subtitle, href, score, rank_reasons, metadata, total_count, n) order by x.n`, [q]);
        const kept = old.rows.filter((r) => r.dormant !== true);
        removedSeen += old.rows.length - kept.length;
        kept.forEach((a, i) => {
          const b = now.rows[i];
          if (!b || a.entity_id !== b.entity_id || String(a.score) !== String(b.score)) problems.push(`"${q}" rank ${i + 1}: ${String(a.entity_id).slice(-3)} vs ${String(b?.entity_id ?? "-").slice(-3)}`);
          const ra = (a.rank_reasons ?? []) as string[];
          const rb = (b?.rank_reasons ?? []) as string[];
          ra.forEach((t, k) => {
            if (t !== rb[k] && !(t === "their verified profile matches your words"
              && ["matches the Learning Partner's name", "matches the Learning Partner's description", "matches the Learning Partner's profile"].includes(String(rb[k])))) {
              problems.push(`"${q}" ${String(a.entity_id).slice(-3)}: reason "${t}" → "${String(rb[k])}"`);
            }
          });
        });
        if (now.rows.some((r) => r.entity_id === U.GYM)) problems.push(`"${q}": the dormant-only partner is still listed`);
      }
      return { problems, removedSeen };
    });
    expect(out.problems).toEqual([]);
    expect(out.removedSeen).toBeGreaterThan(0); // the fixture really exercised a removal
  }, BOOT_MS);

  it("CLASSIC (7)(8) through the entry points, on both drivers", async () => {
    const store = buildMock(pgTerms, pgTopics);
    setHyperMock(store, false);
    const pg = await withSession(service, async (sql) => {
      await setHyperPg(sql, false);
      const python = await callPg(sql, "recommend_learning_feed_explore", { p_query: "python", p_limit: 30, p_offset: 0 }, U.D);
      const strip = await callPg(sql, "recommended_mentors_for_learner", { p_limit: 12 }, U.BL);
      const stripRef = await sql.query<Row>(`select mentor_id from public.recommended_mentors_for_learner_pre230(12)`);
      return { python, strip, stripRefCount: stripRef.rows.length };
    });
    const mock = {
      python: (await callRpc(store, "recommend_learning_feed_explore", { p_query: "python", p_limit: 30, p_offset: 0 }, U.D)).data as Row[],
      strip: (await callRpc(store, "recommended_mentors_for_learner", { p_limit: 12 }, U.BL)).data as Row[],
    };
    for (const [driver, r] of [["pg", pg], ["mock", mock]] as const) {
      expect(ids(r.python), `${driver}: dormant partner absent from classic search`).not.toContain(U.GYM);
      expect(reasons(r.python, U.MID), `${driver}: bio-only match says so`).toContain("matches the Learning Partner's description");
      expect(reasons(r.python, U.PY), `${driver}: credential match stays verified`).toContain("their verified profile matches your words");
      expect(ids(r.strip), `${driver}: dormant partner absent from the classic strip`).not.toContain(U.GYM);
      expect(ids(r.strip), `${driver}: the strip still lists verified BPSC partners`).toContain(U.GOOD);
    }
    expect(pg.stripRefCount).toBeGreaterThanOrEqual(0);
  }, BOOT_MS);

  it("flag ON: every round-2 rule holds in Postgres AND in the mock", async () => {
    const store = buildMock(pgTerms, pgTopics);
    const results = await withSession(service, async (sql) => {
      await setHyperPg(sql, true);
      const out: { rule: string; pg: boolean; mock: boolean; detail: string }[] = [];
      for (const rule of RULES) {
        const pgRows = await callPg(sql, rule.call.name, rule.call.params, rule.call.uid);
        const mockRes = await callRpc(store, rule.call.name, rule.call.params, rule.call.uid);
        const mockRows = Array.isArray(mockRes.data) ? (mockRes.data as Row[]) : [];
        const name = (k: string) => Object.entries({ ...U, ...S }).find(([, v]) => v === k)?.[0] ?? k.slice(-6);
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
