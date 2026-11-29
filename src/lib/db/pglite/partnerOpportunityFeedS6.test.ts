import { beforeAll, describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";

/**
 * The owner's S6 #23–#26 and #28 — the PARTNER OPPORTUNITY FEED
 * (`mentor_opportunity_feed`, the dispatcher of 230) on real Postgres, with
 * the hyper flag OFF (the 151 clone, as shipped) and ON (230 + 245).
 *
 *   #23  language: a partner who teaches in the pool's own language gets
 *        +10 and says so; one who does not, gets neither (245, hyper only).
 *   #24  recency: a learner need searched this week outranks the same need
 *        searched three weeks ago, with "recent learning intent" on the fresh
 *        one only; an expired pool or need is never offered. POOLS HAVE NO
 *        RECENCY INPUT — pinned below as "not built", so building it fails
 *        this file and the case is revisited.
 *  #25  readiness: a pool open to partners outranks an otherwise identical
 *        pool still gathering, and only it says "ready".
 *  #26  (updated to the designed behaviour) a pool still gathering may be
 *        LISTED, marked as gathering and never "ready", but it cannot be taken
 *        — accepting it and offering on it are refused CAMPAIGN_CLOSED; a pool
 *        that is not public, and a learner who did not opt in, never appear.
 *  #28  every reason on every row is true of the stored facts, and no reason
 *        outside the feed's own vocabulary appears.
 *
 * Test names carry "hyper OFF" / "hyper ON", which is how the owner-suite
 * runner (scripts/probe-owner-search-suites.mjs) files statusOff / statusOn.
 */
const service: SessionContext = { role: "service_role", userId: null };
const BOOT_MS = 300_000;
type Row = Record<string, unknown>;
type Q = { query: <T = Row>(q: string, p?: unknown[]) => Promise<{ rows: T[] }>; exec: (q: string) => Promise<unknown> };

const id = (n: number) => `73000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const U = {
  P: id(1), E: id(2), O: id(3), M1: id(4), M2: id(5),
  L_FRESH: id(6), L_STALE: id(7), L_INVITE: id(8), L_HIDDEN: id(9), L_OLD: id(10),
};
const C = {
  READY: id(101), GATHER: id(102), HINDI: id(103), UNLISTED: id(104), ROSTER: id(105),
  EXPIRED: id(106), OUT: id(107), FRESH: id(108), STALE: id(109),
};
const SIG = { FRESH: id(201), STALE: id(202), INVITE: id(203), HIDDEN: id(204), OLD: id(205) };
const day = 86_400_000;
const at = (d: number) => new Date(Date.now() + d * day).toISOString();

const PEOPLE = [
  { id: U.P, name: "Kavya Rao", mentor: true }, { id: U.E, name: "Ishaan Bose", mentor: true },
  { id: U.O, name: "Pool Starter" }, { id: U.M1, name: "Member One" }, { id: U.M2, name: "Member Two" },
  { id: U.L_FRESH, name: "Fresh Seeker" }, { id: U.L_STALE, name: "Stale Seeker" }, { id: U.L_INVITE, name: "Invite Seeker" },
  { id: U.L_HIDDEN, name: "Hidden Seeker" }, { id: U.L_OLD, name: "Expired Seeker" },
];
/**
 * status, visibility, created/expiry, members — everything a reason can be about.
 * ⚠️  BPSC, NOT A SOFTWARE TRACK: the classic path (hyper OFF) classifies with
 *     `learning_domain_terms`, which carries no software terms, so a Python
 *     partner and a Python pool both classify as nothing there and the
 *     classic feed is empty for them. The BPSC fixture classifies on both
 *     paths; the out-of-field pool is the Python one.
 */
const POOLS = [
  { id: C.READY, title: "BPSC mains answer writing group", vertical: "bpsc", status: "open_to_mentors", visibility: "public", created: -3, expires: 20, members: 2 },
  { id: C.GATHER, title: "BPSC prelims polity drills group", vertical: "bpsc", status: "gathering_learners", visibility: "public", created: -3, expires: 20, members: 2 },
  { id: C.HINDI, title: "BPSC mains answer writing practice in Hindi — weekend group", vertical: "bpsc", status: "open_to_mentors", visibility: "public", created: -3, expires: 20, members: 2 },
  { id: C.UNLISTED, title: "BPSC unlisted interview practice group", vertical: "bpsc", status: "open_to_mentors", visibility: "unlisted", created: -3, expires: 20, members: 2 },
  { id: C.ROSTER, title: "BPSC roster-only interview practice group", vertical: "bpsc", status: "open_to_mentors", visibility: "roster", created: -3, expires: 20, members: 2 },
  { id: C.EXPIRED, title: "BPSC weekend pool from last month", vertical: "bpsc", status: "gathering_learners", visibility: "public", created: -40, expires: -2, members: 2 },
  { id: C.OUT, title: "Python interview practice group", vertical: "tech", status: "open_to_mentors", visibility: "public", created: -3, expires: 20, members: 2 },
  { id: C.FRESH, title: "BPSC ethics case studies group", vertical: "bpsc", status: "gathering_learners", visibility: "public", created: -1, expires: 20, members: 1 },
  { id: C.STALE, title: "BPSC ethics case studies circle", vertical: "bpsc", status: "gathering_learners", visibility: "public", created: -50, expires: 20, members: 1 },
];
/** The partners' verified field, and the one pool that is outside it. */
const FIELD = "bpsc";
const SIGNALS = [
  { id: SIG.FRESH, user: U.L_FRESH, text: "bpsc mains answer writing", searched: -1, expires: 25, discoverable: true, invites: false },
  { id: SIG.STALE, user: U.L_STALE, text: "bpsc mains answer writing", searched: -20, expires: 25, discoverable: true, invites: false },
  { id: SIG.INVITE, user: U.L_INVITE, text: "bpsc interview preparation", searched: -2, expires: 25, discoverable: true, invites: true },
  { id: SIG.HIDDEN, user: U.L_HIDDEN, text: "bpsc mains answer writing", searched: -1, expires: 25, discoverable: false, invites: false },
  { id: SIG.OLD, user: U.L_OLD, text: "bpsc mains answer writing", searched: -40, expires: -5, discoverable: true, invites: false },
];
const READY = "the group is ready for a Learning Partner";
const LANG = /^you teach in .+, the language this group asked for$/;
const CAMPAIGN_REASONS = ["matches your verified field", READY];
const LEARNER_REASONS = ["their current need matches your verified field", "recent learning intent", "open to relevant class invitations"];

async function seed(sql: Q): Promise<void> {
  await sql.exec(`reset role`);
  await sql.exec(`update public.verticals set enabled = true where key in ('tech', 'bpsc')`);
  await sql.exec(`alter table public.sessions disable trigger trg_commitment_limits`);
  for (const p of PEOPLE) {
    await sql.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1::uuid, $2, jsonb_build_object('full_name', $3::text))`,
      [p.id, `${p.id.slice(-4)}@s6feed.test`, p.name]);
    await sql.query(`update public.profiles set full_name = $2 where id = $1::uuid`, [p.id, p.name]);
    if (p.mentor) {
      await sql.query(`insert into public.role_memberships (user_id, role, status) values ($1::uuid, 'mentor', 'active') on conflict (user_id, role) do update set status = 'active'`, [p.id]);
      await sql.query(`insert into public.mentor_profiles (user_id, verified_title, domain, bio, rating_avg, rating_count, sessions_completed) values ($1::uuid, 'BPSC 66th Mains Qualified', 'bpsc', 'Answer writing for mains.', 4.5, 6, 4)`, [p.id]);
      await sql.query(`insert into public.mentor_credentials (user_id, domain, verified_title, evidence_class) values ($1::uuid, 'bpsc', 'BPSC 66th Mains Qualified', 'document')`, [p.id]);
    }
  }
  // The partners' teaching languages are the languages of their own classes (245):
  // Kavya teaches in Hindi and English, Ishaan only in English.
  const classes: [string, string, string][] = [[U.P, "BPSC mains answer writing in Hindi", "hi"], [U.P, "BPSC mains answer writing", "en"], [U.E, "BPSC mains mock tests", "en"]];
  for (const [mentor, title, lang] of classes) {
    await sql.query(
      `insert into public.sessions (mentor_id, title, vertical_key, price_paise, mode, language, scheduled_at, duration_minutes, timezone, floor_learners, capacity, status, visibility)
       values ($1::uuid, $2, 'bpsc', 0, 'video', $3, $4::timestamptz, 60, 'Asia/Kolkata', 1, 20, 'scheduled', 'public')`,
      [mentor, title, lang, at(12)]);
  }
  for (const c of POOLS) {
    await sql.query(
      `insert into public.campaigns (id, originator_id, title, vertical_key, per_learner_paise, viability_paise, floor_learners, status, expires_at, visibility, origin, created_at)
       values ($1::uuid, $2::uuid, $3, $4, 9900, 990000, 50, $5, $6::timestamptz, $7, 'learner', $8::timestamptz)`,
      [c.id, U.O, c.title, c.vertical, c.status, at(c.expires), c.visibility, at(c.created)]);
    for (const m of [U.M1, U.M2].slice(0, c.members)) {
      await sql.query(`insert into public.campaign_members (campaign_id, user_id) values ($1::uuid, $2::uuid)`, [c.id, m]);
    }
  }
  for (const s of SIGNALS) {
    await sql.query(
      `insert into public.learner_search_signals (id, user_id, query_text, query_normalized, query_fingerprint, vertical_key, last_searched_at, expires_at)
       values ($1::uuid, $2::uuid, $3, lower($3), encode(sha256(convert_to($3 || $2::text, 'UTF8')), 'hex'), 'bpsc', $4::timestamptz, $5::timestamptz)`,
      [s.id, s.user, s.text, at(s.searched), at(s.expires)]);
    await sql.query(
      `insert into public.learner_partner_discovery_preferences (user_id, discoverable_to_partners, allow_session_invites) values ($1::uuid, $2, $3)
       on conflict (user_id) do update set discoverable_to_partners = excluded.discoverable_to_partners, allow_session_invites = excluded.allow_session_invites`,
      [s.user, s.discoverable, s.invites]);
  }
  await sql.exec(`alter table public.sessions enable trigger trg_commitment_limits`);
}

/** A flag, and every ancestor of it, on for partners (rollout 'all', mentor audience on) — or the kill switch. */
async function setFlags(sql: Q, keys: string[], on: boolean): Promise<void> {
  await sql.exec(`reset role`);
  if (on) {
    await sql.query(
      `with recursive anc as (
         select key, parent_key from public.feature_flags where key = any($1::text[])
         union select f.key, f.parent_key from public.feature_flags f join anc a on f.key = a.parent_key)
       update public.feature_flags set rollout = 'all', mentor_enabled = true, learner_enabled = true where key in (select key from anc)`, [keys]);
  } else {
    await sql.query(`update public.feature_flags set rollout = 'none' where key = any($1::text[])`, [keys]);
  }
}

const FEED_FLAGS = ["enablePersonalizedPartnerHome", "enablePartnerLearnerDiscovery"];
const HYPER = "enableHyperPersonalRecommendations";

async function feedAs(uid: string): Promise<{ rows: Row[]; flags: Record<string, boolean> }> {
  return withSession({ role: "authenticated", userId: uid }, async (sql) => {
    const f = await (sql as unknown as Q).query<{ key: string; enabled: boolean }>(
      `select key, enabled from public.feature_flags_for_current_user('mentor') where key = any($1::text[])`, [[...FEED_FLAGS, HYPER]]);
    const r = await (sql as unknown as Q).query<Row>(`select * from public.mentor_opportunity_feed(50, 0)`);
    return { rows: r.rows, flags: Object.fromEntries(f.rows.map((x) => [x.key, x.enabled])) };
  });
}
/** The error a call raises as this user, or "OK" (the call is rolled back either way). */
async function refusalAs(uid: string, sqlText: string, params: unknown[]): Promise<string> {
  const ROLLBACK = "__rolled_back__";
  try {
    await withSession({ role: "authenticated", userId: uid }, async (sql) => {
      await (sql as unknown as Q).query(sqlText, params);
      throw new Error(ROLLBACK);
    });
    return "OK";
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    return m === ROLLBACK ? "OK" : m;
  }
}

const reasons = (r: Row | undefined) => ((r?.rank_reasons ?? []) as string[]);
const find = (rows: Row[], key: string) => rows.find((r) => String(r.entity_id) === key);
const pos = (rows: Row[], key: string) => rows.findIndex((r) => String(r.entity_id) === key);

const feeds: Record<"off" | "on", { P: Row[]; E: Row[] }> = { off: { P: [], E: [] }, on: { P: [], E: [] } };

describe("S6 #23–#26, #28 — the partner opportunity feed on real Postgres", () => {
  beforeAll(async () => {
    await withSession(service, async (sql) => {
      await seed(sql as unknown as Q);
      await setFlags(sql as unknown as Q, FEED_FLAGS, true);
    });
    for (const pass of ["off", "on"] as const) {
      await withSession(service, (sql) => setFlags(sql as unknown as Q, [HYPER], pass === "on"));
      const p = await feedAs(U.P), e = await feedAs(U.E);
      // The fixture is only meaningful if the feed is really switched on for partners.
      for (const k of FEED_FLAGS) if (p.flags[k] !== true) throw new Error(`fixture: ${k} does not resolve ON for a partner (${JSON.stringify(p.flags)})`);
      if (p.flags[HYPER] !== (pass === "on")) throw new Error(`fixture: ${HYPER} resolves ${p.flags[HYPER]} for a partner in the ${pass} pass`);
      feeds[pass] = { P: p.rows, E: e.rows };
    }
    await withSession(service, (sql) => setFlags(sql as unknown as Q, [HYPER], false));
  }, BOOT_MS);

  for (const pass of ["off", "on"] as const) {
    const tag = `hyper ${pass.toUpperCase()}`;

    it(`#25 ${tag}: a pool open to partners outranks an otherwise identical pool still gathering, and only it says ready`, () => {
      const rows = feeds[pass].P;
      const ready = find(rows, C.READY), gather = find(rows, C.GATHER);
      expect(ready, "the open pool is offered").toBeTruthy();
      expect(gather, "the gathering pool is listed").toBeTruthy();
      expect(pos(rows, C.READY)).toBeLessThan(pos(rows, C.GATHER));
      expect(Number(ready!.match_score)).toBeGreaterThan(Number(gather!.match_score));
      expect(reasons(ready)).toContain(READY);
      expect(reasons(gather)).not.toContain(READY);
    });

    it(`#24 ${tag}: a learner need searched this week outranks the same need searched three weeks ago; expired needs and pools are never offered`, () => {
      const rows = feeds[pass].P;
      const fresh = find(rows, SIG.FRESH), stale = find(rows, SIG.STALE);
      expect(fresh, "the fresh need is offered").toBeTruthy();
      expect(stale, "the stale need is still offered, lower").toBeTruthy();
      expect(pos(rows, SIG.FRESH)).toBeLessThan(pos(rows, SIG.STALE));
      expect(Number(fresh!.match_score)).toBeGreaterThan(Number(stale!.match_score));
      expect(reasons(fresh)).toContain("recent learning intent");
      expect(reasons(stale)).not.toContain("recent learning intent");
      expect(find(rows, SIG.OLD), "an expired need").toBeUndefined();
      expect(find(rows, C.EXPIRED), "an expired pool").toBeUndefined();
      expect(find(rows, C.OUT), "a pool outside the partner's verified field").toBeUndefined();
    });

    it(`#24 ${tag}: NOT BUILT — a pool's age is not a ranking input (two pools differing only in age score the same)`, () => {
      const rows = feeds[pass].P;
      const fresh = find(rows, C.FRESH), stale = find(rows, C.STALE);
      expect(fresh && stale, "both pools listed").toBeTruthy();
      // If this starts failing, pool recency has been built: move S6 #24's
      // pool half from "not built" to asserted, and assert the order here.
      expect(Number(fresh!.match_score)).toBe(Number(stale!.match_score));
      expect(reasons(fresh)).toEqual(reasons(stale));
    });

    it(`#26 ${tag}: a pool still gathering is listed but marked gathering and never ready; non-public pools and learners who did not opt in never appear`, () => {
      for (const rows of [feeds[pass].P, feeds[pass].E]) {
        const gather = find(rows, C.GATHER);
        expect(gather).toBeTruthy();
        expect((gather!.metadata as Row).status).toBe("gathering_learners");
        expect(String(gather!.subtitle)).toMatch(/learners gathering$/);
        expect(reasons(gather)).not.toContain(READY);
        expect(find(rows, C.UNLISTED), "an unlisted pool").toBeUndefined();
        expect(find(rows, C.ROSTER), "a roster-only pool").toBeUndefined();
        expect(find(rows, SIG.HIDDEN), "a learner who did not opt in").toBeUndefined();
      }
    });

    it(`#28 ${tag}: every reason on every row is true of the stored facts, and none is outside the feed's vocabulary`, () => {
      const wrong: string[] = [];
      for (const [who, rows] of [["P", feeds[pass].P], ["E", feeds[pass].E]] as const) {
        expect(rows.length).toBeGreaterThan(0);
        for (const r of rows) {
          const k = String(r.entity_id), rs = reasons(r);
          if (r.kind === "campaign") {
            const pool = POOLS.find((c) => c.id === k);
            if (!pool) { wrong.push(`${who}: a pool not in the fixture (${k})`); continue; }
            if (pool.vertical !== FIELD) wrong.push(`${who}: ${pool.title} is outside the partner's verified field yet offered`);
            if (!rs.includes("matches your verified field")) wrong.push(`${who}: ${pool.title} lacks its field reason`);
            if (rs.includes(READY) !== (pool.status === "open_to_mentors")) wrong.push(`${who}: "${READY}" on ${pool.title} (${pool.status})`);
            const lang = rs.some((x) => LANG.test(x));
            if (lang !== (pass === "on" && who === "P" && pool.id === C.HINDI)) wrong.push(`${who}: language reason ${lang} on ${pool.title}`);
            if (String(r.subtitle) !== `${pool.members} learners gathering`) wrong.push(`${who}: subtitle "${r.subtitle}" for ${pool.members} member(s)`);
            for (const x of rs) if (!CAMPAIGN_REASONS.includes(x) && !LANG.test(x)) wrong.push(`${who}: unknown reason "${x}"`);
          } else if (r.kind === "learner") {
            const sig = SIGNALS.find((s) => s.id === k);
            if (!sig) { wrong.push(`${who}: a learner row not in the fixture (${k})`); continue; }
            if (!sig.discoverable) wrong.push(`${who}: a learner who did not opt in is offered`);
            if (rs.includes("recent learning intent") !== (sig.searched > -7)) wrong.push(`${who}: recency reason on a need searched ${-sig.searched} day(s) ago`);
            if (rs.includes("open to relevant class invitations") !== sig.invites) wrong.push(`${who}: invitation reason vs allow_session_invites=${sig.invites}`);
            if (!rs.includes("their current need matches your verified field")) wrong.push(`${who}: a learner row lacks its field reason`);
            for (const x of rs) if (!LEARNER_REASONS.includes(x)) wrong.push(`${who}: unknown reason "${x}"`);
          } else {
            wrong.push(`${who}: unknown row kind ${String(r.kind)}`);
          }
        }
      }
      expect(wrong).toEqual([]);
    });
  }

  it("#23 hyper ON: the partner who teaches in the pool's language gets +10 and the reason; one who does not gets neither", () => {
    const p = find(feeds.on.P, C.HINDI), e = find(feeds.on.E, C.HINDI);
    expect(p && e, "both partners are offered the Hindi pool").toBeTruthy();
    expect(reasons(p).some((x) => LANG.test(x))).toBe(true);
    expect(reasons(e).some((x) => LANG.test(x))).toBe(false);
    expect(Number(p!.match_score) - Number(e!.match_score)).toBe(10);
    // The same pool without a language ask scores the same for both.
    expect(Number(find(feeds.on.P, C.READY)!.match_score)).toBe(Number(find(feeds.on.E, C.READY)!.match_score));
  });

  it("#23 hyper OFF: NOT BUILT on the classic path — no language reason and no language points for anybody", () => {
    const p = find(feeds.off.P, C.HINDI), e = find(feeds.off.E, C.HINDI);
    expect(p && e).toBeTruthy();
    expect(reasons(p).some((x) => LANG.test(x))).toBe(false);
    expect(Number(p!.match_score)).toBe(Number(e!.match_score));
  });

  it("#26: a pool still gathering cannot be taken — accepting it and offering on it are refused CAMPAIGN_CLOSED; an open pool can be (control)", async () => {
    const accept = `select public.mentor_accept_campaign($1::uuid, $2)`;
    const outline = "1. Diagnostic 2. Drills 3. Mock interview and review";
    expect(await refusalAs(U.P, accept, [C.GATHER, outline])).toMatch(/CAMPAIGN_CLOSED/);
    // The control: the same partner CAN accept an open pool, so the refusal is the status, not the partner.
    expect(await refusalAs(U.P, accept, [C.READY, outline])).toBe("OK");
    // 265's offer door (creator chooses): switched on in THIS database only.
    await withSession(service, async (sql) => {
      await (sql as unknown as Q).exec(`reset role`);
      await (sql as unknown as Q).query(`update public.feature_flags set rollout = 'all' where key = 'enablePoolPartnerChoice'`);
    });
    try {
      const offer = `select public.offer_to_teach_pool($1::uuid, $2)`;
      expect(await refusalAs(U.P, offer, [C.GATHER, outline])).toMatch(/CAMPAIGN_CLOSED/);
      expect(await refusalAs(U.P, offer, [C.READY, outline])).toBe("OK");
    } finally {
      await withSession(service, async (sql) => {
        await (sql as unknown as Q).exec(`reset role`);
        await (sql as unknown as Q).query(`update public.feature_flags set rollout = 'none' where key = 'enablePoolPartnerChoice'`);
      });
    }
  }, BOOT_MS);
});
