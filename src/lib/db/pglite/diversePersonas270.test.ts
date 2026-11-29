import { beforeAll, describe, expect, it } from "vitest";
import {
  ADMIN_ID, AMAN_ID, C_CAREER_POOL, DEVIKA_ID, FARHAN_ID, IMRAN_ID, KAVYA_ID, KIRAN_ID, LEARNER_ID,
  NISHA_ID, POOJA_ID, RAHUL_ID, ROHAN_ID, S_CAREER_COACHING, S_FITNESS_TRAINING, S_PERSONALITY_DEV,
  SNEHA_ID, VIKAS_ID,
} from "../mock/ids";
import { campaignsRepo } from "../repositories/campaigns";
import { configRepo } from "../repositories/config";
import { sessionsRepo } from "../repositories/sessions";
import type { Client } from "../repositories/support";
import { createPgliteClientFor } from "./client";
import { withSession, type SessionContext } from "./instance";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE DIVERSE PERSONAS, ON REAL POSTGRES AND THE SHIPPED DATASET (270)
 * ═══════════════════════════════════════════════════════════════════════
 *  The owner, 11 Oct 2026: career coach, personality developer and gym
 *  trainer, the students seeking each, and five core-studies learners.
 *  The three partners teach in tracks that SHIP DORMANT, so the claims are:
 *
 *    (a) DORMANT — career_coaching, personality_development and gym are
 *        absent from the verticals payload; a crafted search or listing
 *        filtered by them returns nothing; and the partners' classes, the
 *        partners themselves and Rohan's pool appear for NOBODY — the three
 *        seekers and the staff admin included — in Search (both engines,
 *        hyper flag off and on), Discover (the real repositories), the
 *        strict feed or Partner Home.
 *    (b) ENABLED through `admin_set_flag('vertical', …)`, the admin's own
 *        audited toggle: each seeker finds their partner's class by the
 *        words they would type, Discover lists it, and the career coach is
 *        offered Rohan's pool. Kavya, Nisha, Imran, Devika and Farhan get
 *        results in their own fields either way.
 *    (c) DISABLED again, everything in (a) holds once more.
 *    (d) NOT VACUOUS: with the tracks on, the very check (a) asserts empty
 *        reports every class — so (a) would fail if a track had been
 *        seeded enabled. And 270's words move no existing content's field.
 *
 *  Through the same RPCs and repositories the pages use; only HTTP is
 *  missing. Mutation of the migration itself (seed a track enabled) is
 *  refused in-chain by 270's PROOF 2.
 */
const service: SessionContext = { role: "service_role", userId: null };
// Serial PGlite, ~1,500 search calls across the file, on a machine that may be
// running a dev server: generous on purpose, so a timeout never stands in for a result.
const BOOT_MS = 900_000;
type Q = { query: <T = Record<string, unknown>>(q: string, p?: unknown[]) => Promise<{ rows: T[] }>; exec: (q: string) => Promise<unknown> };
type Raw = Record<string, unknown>;

const DORMANT_TRACKS = ["career_coaching", "personality_development", "gym"] as const;
const DORMANT_CLASSES = [S_CAREER_COACHING, S_PERSONALITY_DEV, S_FITNESS_TRAINING];
const DORMANT_PARTNERS = [KIRAN_ID, SNEHA_ID, VIKAS_ID];
const DORMANT_ENTITIES = new Set<string>([...DORMANT_CLASSES, C_CAREER_POOL, ...DORMANT_PARTNERS]);

/** Who asks: the seekers, the partners, the core learners, older personas, staff and a stranger. */
const EVERYONE: [string, string | null][] = [
  ["anonymous", null], ["rohan", ROHAN_ID], ["pooja", POOJA_ID], ["aman", AMAN_ID],
  ["kiran", KIRAN_ID], ["sneha", SNEHA_ID], ["vikas", VIKAS_ID],
  ["kavya", KAVYA_ID], ["nisha", NISHA_ID], ["imran", IMRAN_ID], ["devika", DEVIKA_ID], ["farhan", FARHAN_ID],
  ["ravi", LEARNER_ID], ["rahul", RAHUL_ID], ["admin", ADMIN_ID],
];
/** The words a seeker would type, the partners' names, and an empty browse. */
const QUERIES = ["", "career coaching", "interview confidence", "fitness trainer", "personality development",
  "gym", "Kiran Mehta", "Sneha", "Vikas Yadav", "placement"];

async function as(sql: Q, uid: string | null): Promise<void> {
  await sql.exec("reset role");
  await sql.query(`select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true)`,
    [uid ?? "", JSON.stringify({ sub: uid, role: uid ? "authenticated" : "anon" })]);
  await sql.exec(uid ? "set local role authenticated" : "set local role anon");
}

/** A function call as `uid`, through RLS — exactly how the bridge calls it for a page. */
function call(fn: string, uid: string | null, args: unknown[]): Promise<Raw[]> {
  return withSession(service, async (sql) => {
    const q = sql as unknown as Q;
    await as(q, uid);
    const r = await q.query<Raw>(`select * from public.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")})`, args);
    await q.exec("reset role");
    return r.rows;
  });
}

async function owner<T = Raw>(text: string, params: unknown[] = []): Promise<T[]> {
  return withSession(service, async (sql) => {
    const q = sql as unknown as Q;
    await q.exec("reset role");
    return (await q.query<T>(text, params)).rows;
  });
}

/** The real repositories, as `uid`, through the same bridge translation the app uses. */
function reposFor(uid: string | null) {
  const client = createPgliteClientFor(uid ? { role: "authenticated", userId: uid } : { role: "anon", userId: null });
  const get = async () => client as unknown as Client;
  return { config: configRepo(get), sessions: sessionsRepo(get), campaigns: campaignsRepo(get) };
}

const explore = (uid: string | null, q: string, vertical: string | null = null) =>
  call("recommend_learning_feed_explore", uid, [q, vertical, null, 30, 0, false, false]);
const searchSessions = (uid: string | null, q: string | null, vertical: string | null = null, freeOnly = false) =>
  call("search_sessions", uid, [q, vertical, null, null, freeOnly, 40, null]);

async function setHyper(on: boolean): Promise<void> {
  // rollout decides `enabled` (125/178); the audiences are set too, as an admin's switch would.
  await owner(on
    ? `update public.feature_flags set rollout = 'all', learner_enabled = true, mentor_enabled = true, anonymous_enabled = true where key = 'enableHyperPersonalRecommendations'`
    : `update public.feature_flags set rollout = 'none' where key = 'enableHyperPersonalRecommendations'`);
}

/** The admin's own runtime toggle: `admin_set_flag('vertical', …)`, audited. */
async function toggleTracks(enabled: boolean): Promise<void> {
  for (const key of DORMANT_TRACKS) {
    const rows = await call("admin_set_flag", ADMIN_ID, ["vertical", key, enabled, `270 test: ${enabled ? "switch on" : "switch off"} ${key}`]);
    expect(rows.length, `admin_set_flag answered for ${key}`).toBe(1);
  }
}

/**
 * Every place a dormant class, partner or pool could surface, as every
 * persona. Returns a line per leak; empty means absent everywhere.
 */
async function dormantLeaks(people: [string, string | null][] = EVERYONE): Promise<string[]> {
  const leaks: string[] = [];
  for (const [name, uid] of people) {
    // The payload `getConfig()` is built from.
    const verticals = await reposFor(uid).config.listVerticals();
    for (const v of verticals) if ((DORMANT_TRACKS as readonly string[]).includes(v.key)) leaks.push(`${name}: payload carries ${v.key}`);

    // Search, both engines, by natural words and names.
    for (const text of QUERIES) {
      for (const r of await explore(uid, text)) {
        if (DORMANT_ENTITIES.has(String(r.entity_id))) leaks.push(`${name}: explore "${text}" -> ${String(r.kind)} ${String(r.title)}`);
      }
      if (text) {
        for (const r of await searchSessions(uid, text)) {
          if (DORMANT_ENTITIES.has(String(r.session_id))) leaks.push(`${name}: search_sessions "${text}" -> ${String(r.title)}`);
        }
      }
    }
    // A crafted request filtered by the track itself.
    for (const track of DORMANT_TRACKS) {
      for (const r of await explore(uid, "", track)) {
        if (r.kind === "session" || r.kind === "campaign" || r.kind === "note") leaks.push(`${name}: explore filtered by ${track} -> ${String(r.title)}`);
      }
      for (const r of await searchSessions(uid, null, track)) leaks.push(`${name}: search_sessions filtered by ${track} -> ${String(r.title)}`);
    }

    // Discover, landing, /api/sessions, /api/campaigns, sitemap, demand board.
    const repos = reposFor(uid);
    for (const s of await repos.sessions.listUpcoming()) if (DORMANT_ENTITIES.has(s.id)) leaks.push(`${name}: listUpcoming -> ${s.title}`);
    for (const status of ["gathering_learners", "open_to_mentors"] as const) {
      for (const c of await repos.campaigns.listByStatus(status)) if (DORMANT_ENTITIES.has(c.id)) leaks.push(`${name}: listByStatus(${status}) -> ${c.title}`);
    }

    if (uid) {
      // The automatic feed a signed-in learner sees.
      for (const r of await call("recommend_learning_feed_strict", uid, [null, null, null, 30, 0, false, false])) {
        if (DORMANT_ENTITIES.has(String(r.entity_id))) leaks.push(`${name}: strict feed -> ${String(r.title)}`);
      }
    }
  }
  // Partner Home, for the three partners whose field it is.
  for (const [name, uid] of [["kiran", KIRAN_ID], ["sneha", SNEHA_ID], ["vikas", VIKAS_ID]] as const) {
    for (const r of await call("mentor_opportunity_feed", uid, [20, 0])) {
      if (DORMANT_ENTITIES.has(String(r.entity_id))) leaks.push(`${name}: Partner Home -> ${String(r.kind)} ${String(r.title)}`);
    }
  }
  return leaks;
}

/** What a query returns in each engine: classes in order, and the track of the first class or pool. */
async function firstClassTracks(uid: string, text: string): Promise<{
  explore: string | null; search: string | null; exploreIds: string[]; searchIds: string[];
}> {
  const main = (await explore(uid, text)).filter((r) => !(r.metadata as Raw | null)?.section);
  const firstOffer = main.find((r) => r.kind === "session" || r.kind === "campaign");
  const ss = await searchSessions(uid, text);
  return {
    explore: firstOffer ? String((firstOffer.metadata as Raw).verticalKey) : null,
    search: ss[0] ? String(ss[0].vertical_key) : null,
    exploreIds: main.filter((r) => r.kind === "session").map((r) => String(r.entity_id)),
    searchIds: ss.map((r) => String(r.session_id)),
  };
}

const CORE: [string, string, string, string][] = [
  // name, uid, the words they would type, the track their results belong to
  ["kavya", KAVYA_ID, "bpsc", "bpsc"],
  ["nisha", NISHA_ID, "cuet", "cuet"],
  ["imran", IMRAN_ID, "ssc", "ssc"],
  ["devika", DEVIKA_ID, "bank po", "bank_po"],
  ["farhan", FARHAN_ID, "sdet", "sdet"],
];

async function coreLearnersInTheirFields(): Promise<string[]> {
  const wrong: string[] = [];
  for (const [name, uid, text, track] of CORE) {
    const r = await firstClassTracks(uid, text);
    // The /search engine: the first class or pool is in their own field.
    if (r.explore !== track) wrong.push(`${name} "${text}": explore's first class or pool is in ${r.explore ?? "nothing"}`);
    // The upcoming-classes engine lists only what has not started, so a field
    // with nothing upcoming (CUET in this dataset) must come back EMPTY —
    // never filled from another field.
    const n = (await owner<{ n: number }>(
      `select count(*)::int n from public.sessions
        where vertical_key = $1 and visibility = 'public' and status in ('scheduled','confirmed') and scheduled_at > now()`, [track]))[0]?.n ?? 0;
    if (n > 0 && r.search !== track) wrong.push(`${name} "${text}": search_sessions' first class is in ${r.search ?? "nothing"}`);
    if (n === 0 && r.search !== null) wrong.push(`${name} "${text}": nothing upcoming in ${track}, yet search_sessions offered ${r.search}`);
  }
  // Imran's budget: free-only returns free classes and nothing else.
  const free = await searchSessions(IMRAN_ID, null, null, true);
  if (free.length === 0) wrong.push("imran: no free class at all");
  for (const s of free) if (Number(s.price_paise) !== 0) wrong.push(`imran: free-only returned ${String(s.title)} at ${String(s.price_paise)} paise`);
  return wrong;
}

describe("270: diverse personas — dormant tracks absent, then found, then absent again", () => {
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
  }, BOOT_MS);

  it("the eleven people, three classes and one pool loaded into real Postgres, constraints and all", async () => {
    const people = await owner<{ id: string; username: string | null; phone: string | null; phone_verified: boolean; preferred_language: string; timezone: string }>(
      `select id, username, phone, phone_verified, preferred_language, timezone from public.profiles
        where id = any($1::uuid[]) order by id`,
      [[KIRAN_ID, SNEHA_ID, VIKAS_ID, ROHAN_ID, POOJA_ID, AMAN_ID, KAVYA_ID, NISHA_ID, IMRAN_ID, DEVIKA_ID, FARHAN_ID]]);
    expect(people.map((p) => p.username)).toEqual(
      ["kiran", "sneha", "vikas", "rohan", "pooja", "aman", "kavya", "nisha", "imran", "devika", "farhan"]);
    expect(people.every((p) => p.phone_verified && /^\+919000000\d{3}$/.test(p.phone ?? ""))).toBe(true);
    expect(people.find((p) => p.id === KAVYA_ID)?.preferred_language).toBe("hi");
    expect(people.find((p) => p.id === DEVIKA_ID)?.timezone).toBe("Asia/Dubai");

    // Each partner holds the mentor role, granted by staff, and a live credential in their own track.
    const partners = await owner<{ user_id: string; domain: string; granted_by: string }>(
      `select mc.user_id, mc.domain, rm.granted_by from public.mentor_credentials mc
         join public.role_memberships rm on rm.user_id = mc.user_id and rm.role = 'mentor' and rm.status = 'active'
        where mc.user_id = any($1::uuid[]) and mc.revoked_at is null order by mc.user_id`, [DORMANT_PARTNERS]);
    expect(partners.map((p) => [p.domain, p.granted_by])).toEqual(
      [["career_coaching", ADMIN_ID], ["personality_development", ADMIN_ID], ["gym", ADMIN_ID]]);

    const classes = await owner<{ id: string; vertical_key: string; mentor_id: string; price_paise: number; visibility: string; status: string; upcoming: boolean }>(
      `select id, vertical_key, mentor_id, price_paise, visibility, status, scheduled_at > now() as upcoming
         from public.sessions where id = any($1::uuid[]) order by id`, [DORMANT_CLASSES]);
    expect(classes.map((c) => [c.vertical_key, c.mentor_id])).toEqual(
      [["career_coaching", KIRAN_ID], ["personality_development", SNEHA_ID], ["gym", VIKAS_ID]]);
    for (const c of classes) {
      expect(Number.isInteger(c.price_paise) && c.price_paise > 0, "priced in whole paise").toBe(true);
      expect([c.visibility, c.status, c.upcoming]).toEqual(["public", "scheduled", true]);
    }

    const [pool] = await owner<{ originator_id: string; vertical_key: string; status: string; members: number }>(
      `select originator_id, vertical_key, status,
              (select count(*)::int from public.campaign_members m where m.campaign_id = c.id) members
         from public.campaigns c where c.id = $1`, [C_CAREER_POOL]);
    expect(pool).toEqual({ originator_id: ROHAN_ID, vertical_key: "career_coaching", status: "gathering_learners", members: 2 });

    // The three tracks exist and are dormant: the absence below is not an absence of data.
    const tracks = await owner<{ key: string; category: string; enabled: boolean }>(
      `select key, category, enabled from public.verticals where key = any($1::text[]) order by key`, [[...DORMANT_TRACKS]]);
    expect(tracks).toEqual([
      { key: "career_coaching", category: "career", enabled: false },
      { key: "gym", category: "wellness", enabled: false },
      { key: "personality_development", category: "career", enabled: false },
    ]);
  }, BOOT_MS);

  it("(a) dormant: absent from the payload, from crafted filters, from Search, Discover and Partner Home — for everyone", async () => {
    expect(await dormantLeaks()).toEqual([]);
    // The same with the hyper engine on (the owner's "every new flag ON"
    // runs): it is built on the same base, and must stay so. The seekers,
    // the partners, a stranger and staff — the people it could leak to.
    await setHyper(true);
    try {
      expect(await dormantLeaks(EVERYONE.filter(([n]) => ["anonymous", "rohan", "pooja", "aman", "kiran", "sneha", "vikas", "admin"].includes(n))))
        .toEqual([]);
    } finally {
      await setHyper(false);
    }
  }, BOOT_MS);

  it("(a) a learner's search history cannot be filed under a dormant track either", async () => {
    for (const track of DORMANT_TRACKS) {
      await expect(call("record_learning_search_signal", ROHAN_ID, ["career coaching", track, null, false]))
        .rejects.toThrow(/VERTICAL_DISABLED/);
    }
  }, BOOT_MS);

  it("Kavya, Nisha, Imran, Devika and Farhan get results in their own fields while the new tracks are dormant", async () => {
    expect(await coreLearnersInTheirFields()).toEqual([]);
  }, BOOT_MS);

  it("(d) 270's words move no existing class, pool, partner or learner into another field", async () => {
    const NEW_TERMS = ["career coaching", "career coach", "career counselling", "career guidance", "resume writing",
      "personality development", "soft skills", "communication skills", "interview confidence",
      "gym", "fitness trainer", "fitness training", "personal trainer", "strength training"];
    const OURS = [...DORMANT_CLASSES, C_CAREER_POOL, KIRAN_ID, SNEHA_ID, VIKAS_ID, ROHAN_ID, POOJA_ID, AMAN_ID,
      KAVYA_ID, NISHA_ID, IMRAN_ID, DEVIKA_ID, FARHAN_ID];
    const fields = () => owner<{ item: string; domain_key: string | null }>(`
      select 'session:' || s.id item, (select d.domain_key from public.learning_domain_from_text(
               coalesce(s.vertical_key, '') || ' ' || s.title || ' ' || coalesce(s.description, '')) d) domain_key
        from public.sessions s where not (s.id = any($1::uuid[]))
      union all
      select 'campaign:' || c.id, (select d.domain_key from public.learning_domain_from_text(
               coalesce(c.vertical_key, '') || ' ' || c.title || ' ' || coalesce(c.description, '')) d)
        from public.campaigns c where not (c.id = any($1::uuid[]))
      union all
      select 'partner:' || m.user_id, (select d.domain_key from public.learning_domain_from_text(
               coalesce(m.domain, '') || ' ' || coalesce(m.verified_title, '') || ' ' || coalesce(m.bio, '')) d)
        from public.mentor_profiles m where not (m.user_id = any($1::uuid[]))
      union all
      select 'learner:' || lp.user_id, (select d.domain_key from public.learning_domain_from_text(
               coalesce(lp.background, '') || ' ' || coalesce(lp.goal, '')) d)
        from public.learner_profiles lp where not (lp.user_id = any($1::uuid[]))
      order by 1`, [OURS]);

    const withTerms = await fields();
    await owner(`update public.learning_domain_terms set active = false where term = any($1::text[])`, [NEW_TERMS]);
    try {
      const without = await fields();
      expect(withTerms.length).toBeGreaterThan(20); // really read the dataset
      expect(withTerms).toEqual(without);
    } finally {
      await owner(`update public.learning_domain_terms set active = true where term = any($1::text[])`, [NEW_TERMS]);
    }
    // And the words do place the new tracks.
    const placed = await owner<{ k: string; d: string | null }>(
      `select v.k, (select d.domain_key from public.learning_domain_from_vertical(v.k) d) d
         from unnest($1::text[]) as v(k) order by 1`, [[...DORMANT_TRACKS]]);
    expect(placed).toEqual([
      { k: "career_coaching", d: "career_coaching" }, { k: "gym", d: "wellness" },
      { k: "personality_development", d: "personality_development" },
    ]);
  }, BOOT_MS);

  it("(b) switched on through the admin's toggle: each seeker finds their partner's class by the words they would type, (d) and (a)'s check reports every one", async () => {
    const auditBefore = (await owner<{ n: number }>(
      `select count(*)::int n from public.flag_audit where scope = 'vertical' and target_key = any($1::text[])`, [[...DORMANT_TRACKS]]))[0]!.n;
    await toggleTracks(true);
    try {
      // Rule 6: every toggle is audited, in both trails.
      const audited = await owner<{ flag: number; log: number }>(
        `select (select count(*)::int from public.flag_audit where scope = 'vertical' and target_key = any($1::text[])) flag,
                (select count(*)::int from public.audit_log where action = 'vertical.toggled' and entity_id = any($1::text[])) log`,
        [[...DORMANT_TRACKS]]);
      expect(audited[0]!.flag).toBe(auditBefore + DORMANT_TRACKS.length);
      expect(audited[0]!.log).toBeGreaterThanOrEqual(DORMANT_TRACKS.length);

      // The payload now carries them, for a stranger as for a learner.
      for (const uid of [null, ROHAN_ID]) {
        const keys = (await reposFor(uid).config.listVerticals()).map((v) => v.key);
        expect(keys).toEqual(expect.arrayContaining([...DORMANT_TRACKS]));
      }

      const SEEKERS: [string, string, string, string][] = [
        ["rohan", ROHAN_ID, "career coaching", S_CAREER_COACHING],
        ["pooja", POOJA_ID, "interview confidence", S_PERSONALITY_DEV],
        ["aman", AMAN_ID, "fitness trainer", S_FITNESS_TRAINING],
      ];
      for (const [name, uid, text, classId] of SEEKERS) {
        const r = await firstClassTracks(uid, text);
        expect(r.exploreIds, `${name} "${text}" (explore)`).toContain(classId);
        expect(r.searchIds, `${name} "${text}" (search_sessions)`).toContain(classId);
        // Their own partner's class is the first class they are shown.
        expect(r.exploreIds[0], `${name} "${text}": first class`).toBe(classId);
      }
      // Rohan's own pool is findable too, and the coach is found by name.
      expect((await explore(ROHAN_ID, "career coaching")).map((r) => String(r.entity_id))).toContain(C_CAREER_POOL);
      expect((await explore(null, "Kiran Mehta")).some((r) => r.kind === "mentor" && r.entity_id === KIRAN_ID)).toBe(true);

      // Discover lists the classes and the pool.
      const repos = reposFor(ROHAN_ID);
      expect((await repos.sessions.listUpcoming()).map((s) => s.id)).toEqual(expect.arrayContaining(DORMANT_CLASSES));
      expect((await repos.campaigns.listByStatus("gathering_learners")).map((c) => c.id)).toContain(C_CAREER_POOL);
      // Partner Home offers the career coach the pool that is now in a live track.
      expect((await call("mentor_opportunity_feed", KIRAN_ID, [20, 0])).map((r) => String(r.entity_id))).toContain(C_CAREER_POOL);

      // (d) The check (a) asserts empty is not vacuous: it now reports every class.
      const leaks = await dormantLeaks();
      for (const title of ["Career coaching for campus placements", "Interview confidence and self-presentation", "Strength and stamina basics"]) {
        expect(leaks.some((l) => l.includes(title)), `(a)'s check would catch "${title}"`).toBe(true);
      }
      expect(leaks.some((l) => l.includes("payload carries career_coaching"))).toBe(true);
      expect(leaks.some((l) => l.includes("Partner Home"))).toBe(true);
      expect(leaks.some((l) => l.includes("listUpcoming"))).toBe(true);

      // Switching other tracks on moves nothing for the core learners.
      expect(await coreLearnersInTheirFields()).toEqual([]);
    } finally {
      await toggleTracks(false);
    }
  }, BOOT_MS);

  it("(c) switched off again: absent everywhere, for everyone, as before", async () => {
    const tracks = await owner<{ n: number }>(
      `select count(*)::int n from public.verticals where key = any($1::text[]) and enabled`, [[...DORMANT_TRACKS]]);
    expect(tracks[0]!.n).toBe(0);
    expect(await dormantLeaks()).toEqual([]);
  }, BOOT_MS);
});
