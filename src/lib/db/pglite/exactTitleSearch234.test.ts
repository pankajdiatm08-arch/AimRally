import { beforeAll, describe, expect, it } from "vitest";
import { callRpc } from "../mock/rpc";
import { MockStore, type Row } from "../mock/store";
import { withSession, type SessionContext } from "./instance";

/**
 * Migration 234 on real Postgres — and the same rule through the mock.
 *
 * D18 (owner's Search suites S7 A3, S8 D14): searching a class by its exact
 * title — "BPSC Mains answer structure — free walkthrough" — returned nothing.
 * The base feed normalises the QUERY (the em dash becomes a space) but
 * compared it with the RAW title, which still has the dash. 234 compares the
 * query's words with the title's words, punctuation and spacing aside.
 *
 * What this pins:
 *   1. the exact title (and the same words typed with a hyphen, or with no
 *      punctuation at all) finds the class, first, saying why;
 *   2. a pool's exact title likewise;
 *   3. NOTHING ELSE MOVES: for single-word and empty queries the new base
 *      equals the pre-234 reference row for row — same ids, order, scores
 *      and reasons — which is the owner's "no collateral change" rule;
 *   4. what 234 deliberately does NOT change: a class whose time has passed
 *      without it running is still not offered (QA's stale seed), and a
 *      Devanagari-only title is still not searchable (S6 #72, not built);
 *   5. the mock driver agrees on the rule.
 */
const service: SessionContext = { role: "service_role", userId: null };
const BOOT_MS = 300_000;
type Q = { query: <T = Record<string, unknown>>(q: string, p?: unknown[]) => Promise<{ rows: T[] }>; exec: (q: string) => Promise<unknown> };

const id = (n: number) => `74000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const U = { MENTOR: id(1), LEARNER: id(2), ORG: id(3) };
const S = { dash: id(101), colon: id(102), apos: id(103), past: id(104), plain: id(105), hindi: id(106) };
const C = { dash: id(201) };
const day = 86_400_000;
const at = (d: number) => new Date(Date.now() + d * day).toISOString();

const DASH_TITLE = "BPSC Mains answer structure — free walkthrough";
const SESSIONS: Row[] = [
  { id: S.dash, title: DASH_TITLE, description: "How to structure a 15-marker under time pressure.", vertical_key: "bpsc", status: "confirmed", scheduled_at: at(3) },
  { id: S.colon, title: "SQL: window functions, explained", description: "Ranking, running totals and gaps.", vertical_key: "tech", status: "scheduled", scheduled_at: at(4) },
  { id: S.apos, title: "Beginner's Python (Hindi)", description: "First programs, slowly.", vertical_key: "tech", status: "scheduled", scheduled_at: at(5) },
  // The QA case: a class whose time passed without it running. Unchanged by 234.
  { id: S.past, title: "BPSC Prelims recap — last week", description: "Already past.", vertical_key: "bpsc", status: "confirmed", scheduled_at: at(-5) },
  { id: S.plain, title: "BPSC answer writing drill", description: "Daily mains answers, marked.", vertical_key: "bpsc", status: "scheduled", scheduled_at: at(6) },
  { id: S.hindi, title: "राजनीति विज्ञान", description: "हिंदी माध्यम", vertical_key: "bpsc", status: "scheduled", scheduled_at: at(7) },
];
const POOL_TITLE = "UPSC CSAT — maths from zero";

async function seedPg(sql: Q): Promise<void> {
  await sql.exec(`reset role`);
  await sql.exec(`update public.verticals set enabled = true where key in ('tech', 'bpsc', 'upsc')`);
  await sql.exec(`alter table public.sessions disable trigger trg_commitment_limits`);
  for (const [uid, name] of [[U.MENTOR, "Kavya Rao"], [U.LEARNER, "Dev Patel"], [U.ORG, "Pooja Sen"]] as const) {
    await sql.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1::uuid, $2, jsonb_build_object('full_name', $3::text))`,
      [uid, `${uid.slice(-4)}@t234.test`, name]);
    await sql.query(`update public.profiles set full_name = $2 where id = $1::uuid`, [uid, name]);
  }
  await sql.query(`insert into public.role_memberships (user_id, role, status) values ($1::uuid, 'mentor', 'active') on conflict (user_id, role) do update set status = 'active'`, [U.MENTOR]);
  await sql.query(`insert into public.mentor_profiles (user_id, verified_title, domain, bio, rating_avg, rating_count, sessions_completed) values ($1::uuid, 'BPSC 67th Mains Qualified', 'bpsc', 'Answer writing.', 4.5, 6, 3)`, [U.MENTOR]);
  await sql.query(`insert into public.mentor_credentials (user_id, domain, verified_title, evidence_class) values ($1::uuid, 'bpsc', 'BPSC 67th Mains Qualified', 'document')`, [U.MENTOR]);
  for (const s of SESSIONS) {
    await sql.query(
      `insert into public.sessions (id, mentor_id, title, description, vertical_key, price_paise, mode, language, scheduled_at, duration_minutes, timezone, floor_learners, capacity, status, visibility)
       values ($1::uuid, $2::uuid, $3, $4, $5, 0, 'video', 'en', $6::timestamptz, 60, 'Asia/Kolkata', 2, 10, $7, 'public')`,
      [s.id, U.MENTOR, s.title, s.description, s.vertical_key, s.scheduled_at, s.status]);
  }
  await sql.query(
    `insert into public.campaigns (id, originator_id, title, vertical_key, description, per_learner_paise, viability_paise, floor_learners, status, expires_at, visibility, origin)
     values ($1::uuid, $2::uuid, $3, 'bpsc', 'Numbers and reasoning, from the start.', 10000, 30000, 3, 'gathering_learners', now() + interval '12 days', 'public', 'learner')`,
    [C.dash, U.ORG, POOL_TITLE]);
  await sql.exec(`alter table public.sessions enable trigger trg_commitment_limits`);
}

type Feed = { kind: string; entity_id: string; score: string; rank_reasons: string[]; total_count: string }[];
async function feedPg(sql: Q, fn: "recommend_learning_feed" | "recommend_learning_feed_pre234", q: string, uid: string | null = null,
  vertical: string | null = null, language: string | null = null): Promise<Feed> {
  await sql.query(`select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true)`,
    [uid ?? "", JSON.stringify({ sub: uid, role: uid ? "authenticated" : "anon" })]);
  const r = await sql.query<Feed[number]>(
    `select x.kind, x.entity_id, x.score::text score, x.rank_reasons, x.total_count::text total_count
       from public.${fn}($1, $2, $3, 30, 0)
            with ordinality as x(kind, entity_id, title, subtitle, href, score, rank_reasons, metadata, total_count, n)
      order by x.n`, [q, vertical, language]);
  return r.rows;
}

function buildMock(): MockStore {
  const store = new MockStore();
  const push = (t: string, rows: Row[]) => store.rows(t as never).push(...rows);
  push("profiles", [{ id: U.MENTOR, full_name: "Kavya Rao" }, { id: U.LEARNER, full_name: "Dev Patel" }, { id: U.ORG, full_name: "Pooja Sen" }]);
  push("role_memberships", [
    { user_id: U.MENTOR, role: "mentor", status: "active" },
    { user_id: U.LEARNER, role: "learner", status: "active" },
    { user_id: U.ORG, role: "learner", status: "active" },
  ]);
  push("verticals", [
    { key: "bpsc", label: "BPSC", category: "exam", enabled: true },
    { key: "tech", label: "Technology", category: "tech", enabled: true },
  ]);
  push("feature_flags", [{ key: "enableSmartRecommendations", enabled: true, rollout: "all", learner_enabled: null, mentor_enabled: null, anonymous_enabled: true }]);
  push("mentor_profiles", [{ user_id: U.MENTOR, verified_title: "BPSC 67th Mains Qualified", domain: "bpsc", bio: "Answer writing.", rating_avg: 4.5, rating_count: 6, sessions_completed: 3 }]);
  push("mentor_credentials", [{ user_id: U.MENTOR, domain: "bpsc", verified_title: "BPSC 67th Mains Qualified" }]);
  push("sessions", SESSIONS.map((s) => ({ ...s, mentor_id: U.MENTOR, language: "en", floor_learners: 2, capacity: 10, visibility: "public", price_paise: 0 })));
  push("campaigns", [{ id: C.dash, originator_id: U.ORG, title: POOL_TITLE, vertical_key: "bpsc", description: "Numbers and reasoning, from the start.",
    per_learner_paise: 10000, floor_learners: 3, status: "gathering_learners", expires_at: at(12), visibility: "public" }]);
  return store;
}
async function feedMock(store: MockStore, q: string, uid: string | null = null): Promise<Feed> {
  const r = await callRpc(store, "recommend_learning_feed", { p_query: q, p_vertical: null, p_language: null, p_limit: 30, p_offset: 0 }, uid);
  if (r.error) throw new Error(`mock: ${r.error.message}`);
  return (r.data as Row[]).map((x) => ({ kind: String(x.kind), entity_id: String(x.entity_id), score: String(x.score), rank_reasons: (x.rank_reasons ?? []) as string[], total_count: String(x.total_count) }));
}

const ids = (rows: Feed) => rows.map((r) => r.entity_id);
const first = (rows: Feed, kind: string) => rows.find((r) => r.kind === kind)?.entity_id;
const reasonsOf = (rows: Feed, entity: string) => rows.find((r) => r.entity_id === entity)?.rank_reasons ?? [];

describe("234 — an exact title is found, whatever its punctuation (D18)", () => {
  beforeAll(async () => {
    await withSession(service, async (sql) => seedPg(sql as unknown as Q));
  }, BOOT_MS);

  it("the exact class title — copied, typed with a hyphen, or typed with no punctuation — finds it first, with its reason", async () => {
    const out = await withSession(service, async (sql) => {
      const q = sql as unknown as Q;
      await q.exec("reset role");
      const res: Record<string, Feed> = {};
      for (const [label, text, uid] of [
        ["exact, signed out", DASH_TITLE, null],
        ["exact, as a learner", DASH_TITLE, U.LEARNER],
        ["hyphen", "BPSC Mains answer structure - free walkthrough", null],
        ["no punctuation", "bpsc mains answer structure free walkthrough", null],
        ["double spaces", "BPSC  Mains   answer structure", null],
        ["colon title", "SQL: window functions, explained", null],
        ["apostrophe title", "Beginner's Python (Hindi)", null],
      ] as const) {
        res[label] = await feedPg(q, "recommend_learning_feed", text, uid);
      }
      return res;
    });
    expect(first(out["exact, signed out"]!, "session"), "exact title, signed out").toBe(S.dash);
    expect(first(out["exact, as a learner"]!, "session"), "exact title, signed in").toBe(S.dash);
    expect(reasonsOf(out["exact, signed out"]!, S.dash)).toContain("matches your words in the title");
    expect(first(out["hyphen"]!, "session"), "typed with a hyphen").toBe(S.dash);
    expect(first(out["no punctuation"]!, "session"), "typed with no punctuation").toBe(S.dash);
    expect(first(out["double spaces"]!, "session"), "typed with extra spaces").toBe(S.dash);
    expect(first(out["colon title"]!, "session"), "a title with a colon and a comma").toBe(S.colon);
    expect(first(out["apostrophe title"]!, "session"), "a title with an apostrophe and brackets").toBe(S.apos);
  }, BOOT_MS);

  it("a pool's exact title finds the pool, with its reason", async () => {
    const rows = await withSession(service, async (sql) => {
      const q = sql as unknown as Q;
      await q.exec("reset role");
      return feedPg(q, "recommend_learning_feed", POOL_TITLE, null);
    });
    expect(first(rows, "campaign")).toBe(C.dash);
    expect(reasonsOf(rows, C.dash)).toContain("matches your search words");
  }, BOOT_MS);

  it("NOTHING ELSE MOVES: single-word and empty queries equal the pre-234 reference, row for row", async () => {
    const problems = await withSession(service, async (sql) => {
      const q = sql as unknown as Q;
      await q.exec("reset role");
      const out: string[] = [];
      const cases: [string, string | null, string | null, string | null][] = [];
      for (const word of ["", "bpsc", "mains", "walkthrough", "sql", "python", "csat", "kavya", "answer", "zzzxxqqq123", "-", "—", "c++", "..."]) {
        for (const uid of [null, U.LEARNER]) cases.push([word, uid, null, null]);
      }
      cases.push(["bpsc", null, "bpsc", null], ["answer", null, null, "en"], ["", null, "bpsc", "en"]);
      /*
       * ⚠️  ONE DELIBERATE CHANGE SINCE 234, AND ONLY ONE IS FORGIVEN.
       *
       *     250 stopped every gathering pool saying "other learners are
       *     already gathering": it is now said only when someone OTHER than
       *     the viewer is in the pool (eval #39, bug ledger row 75). The
       *     pre-234 reference still says it unconditionally, so a strict
       *     comparison reported 7 cases as moved — with identical rows,
       *     order and scores. So that phrase is stripped from both sides
       *     before comparing, and the newer function may only DROP it, never
       *     add it. Anything else that moves still fails here.
       */
      const GATHERING = "other learners are already gathering";
      const strip = (f: Feed) => f.map((r) => ({ ...r, rank_reasons: r.rank_reasons.filter((x) => x !== GATHERING) }));
      for (const [word, uid, vertical, language] of cases) {
        const a = await feedPg(q, "recommend_learning_feed_pre234", word, uid, vertical, language);
        const b = await feedPg(q, "recommend_learning_feed", word, uid, vertical, language);
        const where = `"${word}" uid=${uid ?? "-"} v=${vertical ?? "-"} l=${language ?? "-"}`;
        if (JSON.stringify(strip(a)) !== JSON.stringify(strip(b))) out.push(`${where}: ${ids(a).length} → ${ids(b).length} rows`);
        b.forEach((row, i) => {
          if (row.rank_reasons.includes(GATHERING) && !a[i]?.rank_reasons.includes(GATHERING)) out.push(`${where}: "${GATHERING}" ADDED on ${row.entity_id}`);
        });
      }
      return out;
    });
    expect(problems).toEqual([]);
  }, BOOT_MS);

  it("what 234 does NOT change: a class whose time passed is still not offered; a Devanagari-only title is still not searchable", async () => {
    const out = await withSession(service, async (sql) => {
      const q = sql as unknown as Q;
      await q.exec("reset role");
      return {
        past: await feedPg(q, "recommend_learning_feed", "BPSC Prelims recap — last week", null),
        hindi: await feedPg(q, "recommend_learning_feed", "राजनीति विज्ञान", null),
        empty: await feedPg(q, "recommend_learning_feed", "", null),
      };
    });
    expect(ids(out.past)).not.toContain(S.past);
    // A Devanagari query normalises to nothing, i.e. the empty query: the
    // whole catalogue, not a match. S6 #72 — Hindi query understanding is not built.
    expect(ids(out.hindi)).toEqual(ids(out.empty));
  }, BOOT_MS);

  it("a query of punctuation alone matches nothing it did not match before", async () => {
    const out = await withSession(service, async (sql) => {
      const q = sql as unknown as Q;
      await q.exec("reset role");
      return { dash: await feedPg(q, "recommend_learning_feed", " - ", null), old: await feedPg(q, "recommend_learning_feed_pre234", " - ", null) };
    });
    expect(ids(out.dash)).toEqual(ids(out.old));
  }, BOOT_MS);

  it("the mock driver agrees: the exact, hyphenated and unpunctuated titles find the class first; the pool by its title", async () => {
    const store = buildMock();
    for (const text of [DASH_TITLE, "BPSC Mains answer structure - free walkthrough", "bpsc mains answer structure free walkthrough"]) {
      const rows = await feedMock(store, text, null);
      expect(first(rows, "session"), `mock: ${text}`).toBe(S.dash);
      expect(reasonsOf(rows, S.dash), `mock reason: ${text}`).toContain("matches your words in the title");
    }
    const pool = await feedMock(store, POOL_TITLE, null);
    expect(first(pool, "campaign")).toBe(C.dash);
    expect(ids(await feedMock(store, "BPSC Prelims recap — last week", null))).not.toContain(S.past);
  }, BOOT_MS);
});
