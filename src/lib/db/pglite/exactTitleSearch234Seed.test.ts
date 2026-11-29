import { beforeAll, describe, expect, it } from "vitest";
import { DUAL_ROLE_ID, GITA_ID, LEARNER_ID, RAHUL_ID, RAJ_ID } from "../mock/store";
import { withSession, type SessionContext } from "./instance";

/**
 * Migration 234 against THE DEMO DATASET — the same CSV seed `npm run
 * dev:pglite` loads, with the same calendar slide.
 *
 * The golden (`probe:search-discover-golden`) freezes what six personas see
 * for ten queries under five filters. When it reports a difference, the
 * question is whether 234 caused it or something else did (the clock, a
 * changed seed). This answers it at the source: for every one of those
 * queries, filters and personas, the live base returns EXACTLY what the
 * pre-234 reference returns — every column, two pages deep. Anything the
 * golden then reports cannot be 234's.
 *
 * And the rule itself on real data: every class and pool the demo lists is
 * found by its own exact title, D18's class first for every persona.
 */
const service: SessionContext = { role: "service_role", userId: null };
const BOOT_MS = 600_000;
type Q = { query: <T = Record<string, unknown>>(q: string, p?: unknown[]) => Promise<{ rows: T[] }>; exec: (q: string) => Promise<unknown> };

const PERSONAS: [string, string | null][] = [
  ["anonymous", null], ["learner", LEARNER_ID], ["dual", DUAL_ROLE_ID], ["rahul", RAHUL_ID], ["raj", RAJ_ID], ["gita", GITA_ID],
];
// The golden's own list (scripts/probe-search-discover-golden.mjs).
const QUERIES = ["", "bpsc", "polity", "history", "ssc", "interview", "sql", "anita", "geography", "zzzxxqqq123"];
const FILTERS: [string | null, string | null][] = [[null, null], ["bpsc", null], [null, "hi"], ["bpsc", "en"]];
const D18 = { id: "11111111-1111-4111-8111-000000000001", title: "BPSC Mains answer structure — free walkthrough" };

async function as(sql: Q, uid: string | null): Promise<void> {
  await sql.exec("reset role");
  await sql.query(`select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true)`,
    [uid ?? "", JSON.stringify({ sub: uid, role: uid ? "authenticated" : "anon" })]);
  await sql.exec(uid ? "set local role authenticated" : "set local role anon");
}

describe("234 on the demo dataset", () => {
  beforeAll(async () => {
    // The pattern functions.test.ts established: point the loader at the
    // shipped fixtures READ-ONLY, only for the boot, and put everything back
    // whether the boot succeeds or not. vitest.config.ts otherwise points it
    // at `.vitest-mock-data`, a scratch copy unit tests write to.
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
  }, BOOT_MS);

  it("every golden query, filter and persona: the live base equals the pre-234 reference, every column, two pages deep", async () => {
    const out = await withSession(service, async (sql) => {
      const q = sql as unknown as Q;
      const problems: string[] = [];
      let compared = 0;
      for (const [name, uid] of PERSONAS) {
        for (const text of QUERIES) {
          for (const [vertical, language] of FILTERS) {
            for (const offset of [0, 30]) {
              await q.exec("reset role");
              await as(q, uid);
              const call = (fn: string) => q.query<{ row: string }>(
                `select to_jsonb(x)::text as row from public.${fn}($1, $2, $3, 30, $4) with ordinality as x order by x.ordinality`,
                [text, vertical, language, offset]);
              // pre-234 is internal (service_role only on a real project);
              // read it as the superuser in the same claims context.
              await q.exec("reset role");
              const ref = await call("recommend_learning_feed_pre234");
              await as(q, uid);
              const live = await call("recommend_learning_feed");
              compared++;
              if (JSON.stringify(ref.rows) !== JSON.stringify(live.rows)) {
                problems.push(`${name} "${text}" v=${vertical ?? "-"} l=${language ?? "-"} off=${offset}: ${ref.rows.length} vs ${live.rows.length} rows`);
              }
            }
          }
        }
      }
      await q.exec("reset role");
      return { problems, compared };
    });
    expect(out.compared).toBe(PERSONAS.length * QUERIES.length * FILTERS.length * 2);
    expect(out.problems).toEqual([]);
  }, BOOT_MS);

  it("every class and pool the demo lists is found by its own exact title; D18's class leads its own title for every persona", async () => {
    const out = await withSession(service, async (sql) => {
      const q = sql as unknown as Q;
      await q.exec("reset role");
      const listed = await q.query<{ kind: string; eid: string; title: string }>(
        `select 'session' kind, s.id::text eid, s.title from public.sessions s
           join public.verticals v on v.key = s.vertical_key and v.enabled
           join public.profiles p on p.id = s.mentor_id
          where ((s.status in ('scheduled','confirmed') and s.scheduled_at > now()) or s.status in ('live','completed')) and s.visibility = 'public'
         union all
         select 'campaign', cg.id::text, cg.title from public.campaigns cg
           join public.verticals v on v.key = cg.vertical_key and v.enabled
          where ((cg.status in ('gathering_learners','open_to_mentors','mentor_accepted') and cg.expires_at > now()) or cg.status = 'expired')
            and cg.visibility = 'public'`);
      const missing: string[] = [];
      for (const item of listed.rows) {
        let found = false;
        for (let off = 0; !found && off < 600; off += 30) {
          const page = await q.query<{ kind: string; entity_id: string }>(
            `select kind, entity_id from public.recommend_learning_feed($1, null, null, 30, $2)`, [item.title, off]);
          if (page.rows.length === 0) break;
          found = page.rows.some((r) => r.kind === item.kind && r.entity_id === item.eid);
        }
        if (!found) missing.push(`${item.kind} "${item.title}"`);
      }
      const leads: string[] = [];
      for (const [name, uid] of PERSONAS) {
        await as(q, uid);
        const top = await q.query<{ kind: string; entity_id: string }>(
          `select kind, entity_id from public.recommend_learning_feed_explore($1, null, null, 10, 0, false, false)`, [D18.title]);
        const first = top.rows.find((r) => r.kind === "session");
        if (first?.entity_id !== D18.id) leads.push(`${name}: first class is ${first?.entity_id ?? "none"}`);
        await q.exec("reset role");
      }
      return { listed: listed.rows.length, missing, leads, d18Listed: listed.rows.some((r) => r.eid === D18.id) };
    });
    expect(out.listed).toBeGreaterThan(5);
    expect(out.d18Listed).toBe(true);
    expect(out.missing).toEqual([]);
    expect(out.leads).toEqual([]);
  }, BOOT_MS);
});
