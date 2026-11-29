/**
 * ═══════════════════════════════════════════════════════════════════════
 *  281 ON REAL POSTGRES — a block answers as nobody, and a partner never
 *  reads the learner's id
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  1  find_profile_by_username (/api/people/lookup and four invite routes):
 *     a person blocked either way resolves as nobody; everyone else, and the
 *     platform with no session, resolve exactly as before.
 *  2  partner_learning_invites: the learner still reads their row; the
 *     partner reads their sent invites through my_sent_partner_learning_invites,
 *     which has no learner_id; the raw table no longer answers the partner.
 *  3  express_learning_circle_interest, accept_offline_consulting_request,
 *     invite_offline_consulting_learner, send_partner_learning_invite answer
 *     a blocked pair exactly as they answer nobody; an unblocked caller gets
 *     the same answer as before 281.
 *
 *  BEFORE/AFTER: "pre-281" cases undo 281's own anchored edits (read from the
 *  migration file) or put 103's policy back, on the same database, and show
 *  the leak; then restore 281.
 */
import { createHash, randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";
import { createPgliteClientFor } from "./client";
import type { Client } from "../repositories/support";
import { cohortsRepo } from "../repositories/cohorts";
import { v16Repo } from "../repositories/v16";

const service: SessionContext = { role: "service_role", userId: null };
const as = (userId: string): SessionContext => ({ role: "authenticated", userId });
const BOOT_MS = 300_000;
const FLAGS = ["enableLearningCircles", "enableOfflineConsulting", "enablePartnerSessionInvites"];

type Raw = Record<string, unknown>;

async function owner(text: string, params: unknown[] = []): Promise<Raw[]> {
  const { rows } = await withSession(service, async (sql) => {
    await sql.exec("reset role");
    return sql.query<Raw>(text, params);
  });
  return rows;
}

async function callRows(uid: string, stmt: string, params: unknown[] = []): Promise<Raw[]> {
  const { rows } = await withSession(as(uid), (sql) => sql.query<Raw>(stmt, params));
  return rows;
}

/** A raw raise's leading code, or SUCCEEDED. */
async function call(uid: string, stmt: string, params: unknown[] = []): Promise<string> {
  try { await callRows(uid, stmt, params); return "SUCCEEDED"; } catch (e) {
    const msg = String((e as { message?: string }).message ?? e);
    return /^([A-Z][A-Z0-9_]{2,})/.exec(msg.trim())?.[1] ?? msg;
  }
}

const repoAs = (uid: string) => {
  const c = createPgliteClientFor(as(uid));
  return async () => c as unknown as Client;
};

/* ── Undo 281's own edits ─────────────────────────────────────────────── */

const MIGRATION = (() => {
  const dir = join(process.cwd(), "supabase", "migrations");
  return readFileSync(join(dir, readdirSync(dir).find((f) => f.startsWith("281_"))!), "utf8");
})();
const EDITS = [...MIGRATION.matchAll(/anchored_edit\(\s*'([a-z_0-9]+)'\s*,\s*\$a\$([\s\S]*?)\$a\$\s*,\s*\$a\$([\s\S]*?)\$a\$\s*\)/g)]
  .map((m) => ({ fn: m[1]!, oldText: m[2]!, newText: m[3]! }));

async function currentDef(fn: string): Promise<string> {
  const [row] = await owner(
    `select pg_get_functiondef(p.oid) as d from pg_proc p where p.proname = $1 and p.pronamespace = 'public'::regnamespace`, [fn]);
  return String(row!.d);
}

async function withPre281<T>(fn: string, run: () => Promise<T>): Promise<T> {
  const edits = EDITS.filter((e) => e.fn === fn);
  expect(edits.length, `281 edits ${fn}`).toBeGreaterThan(0);
  const current = await currentDef(fn);
  let def = current;
  for (const e of [...edits].reverse()) {
    expect(def.split(e.newText).length - 1, `${fn} carries 281's edit exactly once`).toBe(1);
    def = def.replace(e.newText, e.oldText);
  }
  await owner(def);
  try { return await run(); } finally { await owner(current); }
}

/* ── People and fixtures ─────────────────────────────────────────────── */

const tag = randomUUID().replace(/-/g, "").slice(0, 10);
const handle = (who: string) => `p281${who}${tag}`;

async function person(who: string, opts: { partner?: boolean } = {}): Promise<string> {
  const uid = randomUUID();
  await owner(`insert into auth.users (id) values ($1::uuid) on conflict (id) do nothing`, [uid]);
  await owner(`insert into public.profiles (id, full_name, username) values ($1::uuid, $2, $3)
               on conflict (id) do update set full_name = excluded.full_name, username = excluded.username`,
    [uid, `281 ${who}`, handle(who)]);
  await owner(`insert into public.role_memberships (user_id, role, status) values ($1::uuid, 'learner', 'active')
               on conflict (user_id, role) do nothing`, [uid]);
  if (opts.partner) {
    await owner(`insert into public.role_memberships (user_id, role, status) values ($1::uuid, 'mentor', 'active')
                 on conflict (user_id, role) do update set status = 'active'`, [uid]);
    await owner(`insert into public.mentor_profiles (user_id, verified_title) values ($1::uuid, '281 qualifier')
                 on conflict (user_id) do nothing`, [uid]);
  }
  return uid;
}

const block = (blocker: string, blocked: string) =>
  owner(`insert into public.user_blocks (blocker_id, blocked_id, reason) values ($1::uuid, $2::uuid, '281')`, [blocker, blocked]);

let TRACK = "";
let flagSnapshot: Raw[] = [];

async function session(mentor: string, title = "281 class"): Promise<string> {
  const id = randomUUID();
  await owner(
    `insert into public.sessions (id, mentor_id, title, vertical_key, price_paise, mode, language,
                                  scheduled_at, duration_minutes, timezone, floor_learners, capacity, status, experience_type)
     values ($1, $2::uuid, $3, $4, 10000, 'video', 'en', now() + interval '10 days', 60, 'Asia/Kolkata', 1, 10, 'scheduled', 'class')`,
    [id, mentor, title, TRACK]);
  return id;
}

beforeAll(async () => {
  const [t] = await owner(`select key from public.verticals where enabled and key <> 'general' order by key limit 1`);
  TRACK = String(t!.key);
  const chain = await owner(
    `with recursive up as (
       select key, parent_key, 0 as depth from public.feature_flags where key = any($1::text[])
       union all
       select f.key, f.parent_key, up.depth + 1 from public.feature_flags f join up on f.key = up.parent_key where up.depth < 10)
     select distinct key from up`, [FLAGS]);
  const keys = chain.map((r) => String(r.key));
  flagSnapshot = await owner(
    `select key, rollout, learner_enabled, mentor_enabled, anonymous_enabled from public.feature_flags where key = any($1::text[])`, [keys]);
  await owner(
    `update public.feature_flags set rollout = 'all', learner_enabled = null, mentor_enabled = null, anonymous_enabled = null
      where key = any($1::text[])`, [keys]);
}, BOOT_MS);

afterAll(async () => {
  for (const f of flagSnapshot) {
    await owner(
      `update public.feature_flags set rollout = $2, learner_enabled = $3, mentor_enabled = $4, anonymous_enabled = $5 where key = $1`,
      [f.key, f.rollout, f.learner_enabled, f.mentor_enabled, f.anonymous_enabled]);
  }
}, BOOT_MS);

/* ═══════════════════════════════════════════════════════════════════════
 *  1 · a username names nobody across a block
 * ═══════════════════════════════════════════════════════════════════════ */

describe("281 · 1 find_profile_by_username (people lookup) resolves nobody across a block", () => {
  let A = "", B = "", C = "";
  beforeAll(async () => {
    A = await person("lka"); B = await person("lkb"); C = await person("lkc");
    await block(A, B);
  }, BOOT_MS);

  it("an unblocked person resolves exactly as before: id and name only", async () => {
    await expect(cohortsRepo(repoAs(A)).findByUsername(handle("lkc").toUpperCase()))
      .resolves.toEqual({ userId: C, fullName: "281 lkc" });
  }, BOOT_MS);

  it("blocked either way: the same null as a username naming nobody", async () => {
    await expect(cohortsRepo(repoAs(A)).findByUsername(`nobody281${tag}`)).resolves.toBeNull();
    await expect(cohortsRepo(repoAs(A)).findByUsername(handle("lkb"))).resolves.toBeNull();
    await expect(cohortsRepo(repoAs(B)).findByUsername(handle("lka"))).resolves.toBeNull();
  }, BOOT_MS);

  it("with no session (service role) nothing changes", async () => {
    const rows = await withSession(service, (sql) => sql.query<Raw>(`select * from public.find_profile_by_username($1)`, [handle("lkb")]));
    expect(rows.rows).toEqual([{ user_id: B, full_name: "281 lkb" }]);
  }, BOOT_MS);

  it("pre-281 (037's body): the blocked person resolved — the leak", async () => {
    const got = await withPre281("find_profile_by_username", () => cohortsRepo(repoAs(A)).findByUsername(handle("lkb")));
    expect(got).toEqual({ userId: B, fullName: "281 lkb" });
    await expect(cohortsRepo(repoAs(A)).findByUsername(handle("lkb"))).resolves.toBeNull();
  }, BOOT_MS);
});

/* ═══════════════════════════════════════════════════════════════════════
 *  2 · the partner never reads learner_id
 * ═══════════════════════════════════════════════════════════════════════ */

describe("281 · 2 partner_learning_invites: the learner reads their row, the partner a projection", () => {
  let M = "", L = "", INVITE = "";
  beforeAll(async () => {
    M = await person("plm", { partner: true }); L = await person("pll");
    const cls = await session(M, "281 invite class");
    const [row] = await owner(
      `insert into public.partner_learning_invites (mentor_id, learner_id, session_id, message, match_score)
       values ($1::uuid, $2::uuid, $3, '281 come along', 85) returning id`, [M, L, cls]);
    INVITE = String(row!.id);
  }, BOOT_MS);

  it("the learner still reads their own row, and their invites list is unchanged", async () => {
    expect(await callRows(L, `select id, learner_id from public.partner_learning_invites`)).toEqual([{ id: INVITE, learner_id: L }]);
    const mine = await v16Repo(repoAs(L)).myPartnerInvites();
    expect(mine.map((i) => [i.id, i.mentorId, i.sessionTitle, i.status])).toEqual([[INVITE, M, "281 invite class", "pending"]]);
  }, BOOT_MS);

  it("the partner's raw read is empty; the projection gives the invite by its id, with no learner_id", async () => {
    expect(await callRows(M, `select * from public.partner_learning_invites`)).toEqual([]);
    const sent = await callRows(M, `select * from public.my_sent_partner_learning_invites()`);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ id: INVITE, session_title: "281 invite class", status: "pending", match_score: 85, message: "281 come along" });
    expect(Object.keys(sent[0]!)).not.toContain("learner_id");
    expect(await callRows(L, `select * from public.my_sent_partner_learning_invites()`)).toEqual([]);
  }, BOOT_MS);

  it("pre-281 (103's policy): the partner read the learner's permanent id — the leak", async () => {
    await owner(`create policy partner_learning_invites_party_read on public.partner_learning_invites
                 for select using (mentor_id = auth.uid() or learner_id = auth.uid())`);
    try {
      expect(await callRows(M, `select learner_id from public.partner_learning_invites`)).toEqual([{ learner_id: L }]);
    } finally {
      await owner(`drop policy partner_learning_invites_party_read on public.partner_learning_invites`);
    }
    expect(await callRows(M, `select * from public.partner_learning_invites`)).toEqual([]);
  }, BOOT_MS);
});

/* ═══════════════════════════════════════════════════════════════════════
 *  3 · four doors answer a block as they answer nobody
 * ═══════════════════════════════════════════════════════════════════════ */

describe("281 · 3 four doors stop saying BLOCKED", () => {
  async function circleProfile(uid: string) {
    await owner(
      `insert into public.learning_circle_profiles (user_id, display_alias, city_code, city_label, languages, topic_slugs,
                                                    availability_summary, adult_confirmed_at)
       values ($1::uuid, '281 alias', 'patna', 'Patna', array['en'], array['polity'], 'weekday evenings', now())`, [uid]);
  }
  async function offlineRequest(requester: string): Promise<string> {
    const [r] = await owner(
      `insert into public.offline_consulting_requests (requester_id, title, outcome, city_code, city_label, venue_type,
                                                       starts_at, timezone, duration_minutes, visibility, safety_acknowledged_at)
       values ($1::uuid, '281 offline consult', 'A plan for the next exam cycle.', 'patna', 'Patna', 'campus',
               now() + interval '10 days', 'Asia/Kolkata', 60, 'verified_partners', now()) returning id`, [requester]);
    return String(r!.id);
  }
  async function openSignal(learner: string): Promise<string> {
    const q = `${TRACK} preparation ${learner.slice(0, 6)}`;
    await owner(
      `insert into public.learner_partner_discovery_preferences (user_id, discoverable_to_partners, allow_session_invites)
       values ($1::uuid, true, true) on conflict (user_id) do update set discoverable_to_partners = true, allow_session_invites = true`, [learner]);
    const [s] = await owner(
      `insert into public.learner_search_signals (user_id, query_text, query_normalized, query_fingerprint, vertical_key)
       values ($1::uuid, $2, $2, $3, $4) returning id`, [learner, q, createHash("sha256").update(q).digest("hex"), TRACK]);
    return String(s!.id);
  }

  type Door = { fn: string; blocked: () => Promise<string>; blocker: () => Promise<string>; nobody: () => Promise<string>; fine: () => Promise<string> };
  const doors: Door[] = [];

  beforeAll(async () => {
    // circles: A blocked B, C blocked A, D no block
    const [cA, cB, cC, cD] = [await person("ca"), await person("cb"), await person("cc"), await person("cd")];
    for (const u of [cA, cB, cC, cD]) await circleProfile(u!);
    await block(cA!, cB!); await block(cC!, cA!);
    const interest = (to: string) => call(cA!, `select public.express_learning_circle_interest($1::uuid)`, [to]);
    doors.push({ fn: "express_learning_circle_interest", blocked: () => interest(cB!), blocker: () => interest(cC!),
      nobody: () => interest(randomUUID()), fine: () => interest(cD!) });

    // accept: the partner blocked R1, R2 blocked the partner, R3 no block
    const P = await person("op", { partner: true });
    const [r1, r2, r3] = [await person("or1"), await person("or2"), await person("or3")];
    await block(P, r1!); await block(r2!, P);
    const [q1, q2] = [await offlineRequest(r1!), await offlineRequest(r2!)];
    const accept = (id: string) => call(P, `select public.accept_offline_consulting_request($1::uuid)`, [id]);
    // a fresh open request each time: an accepted one is CONFLICT on a second accept, before and after 281
    doors.push({ fn: "accept_offline_consulting_request", blocked: () => accept(q1), blocker: () => accept(q2),
      nobody: () => accept(randomUUID()), fine: async () => accept(await offlineRequest(r3!)) });

    // invite a learner to a request: the requester blocked I1, I2 blocked them, I3 no block
    const RQ = await person("oq");
    const [i1, i2] = [await person("oi1"), await person("oi2")];
    await person("oi3");
    await block(RQ, i1!); await block(i2!, RQ);
    const req = await offlineRequest(RQ);
    const invite = (u: string) => call(RQ, `select public.invite_offline_consulting_learner($1::uuid, $2)`, [req, u]);
    doors.push({ fn: "invite_offline_consulting_learner", blocked: () => invite(handle("oi1")), blocker: () => invite(handle("oi2")),
      nobody: () => invite(`nobody281${tag}`), fine: () => invite(handle("oi3")) });

    // partner → learner invite through a search signal
    const SP = await person("sp", { partner: true });
    await owner(`insert into public.mentor_credentials (user_id, domain, verified_title, evidence_class) values ($1::uuid, $2, '281 qualifier', 'document')`, [SP, TRACK]);
    const cls = await session(SP, `281 ${TRACK} class`);
    const [s1, s2, s3] = [await person("sl1"), await person("sl2"), await person("sl3")];
    await block(SP, s1!); await block(s2!, SP);
    const [g1, g2, g3] = [await openSignal(s1!), await openSignal(s2!), await openSignal(s3!)];
    const send = (sig: string) => call(SP, `select public.send_partner_learning_invite($1::uuid, $2::uuid, null)`, [sig, cls]);
    doors.push({ fn: "send_partner_learning_invite", blocked: () => send(g1), blocker: () => send(g2),
      nobody: () => send(randomUUID()), fine: () => send(g3) });
  }, BOOT_MS);

  for (const fn of ["express_learning_circle_interest", "accept_offline_consulting_request",
                    "invite_offline_consulting_learner", "send_partner_learning_invite"]) {
    describe(fn, () => {
      const door = () => doors.find((d) => d.fn === fn)!;

      it("no block: the same answer as before 281", async () => {
        const before = await withPre281(fn, () => door().fine());
        const after = await door().fine();
        expect(after).toBe(before);
        expect(after).not.toMatch(/BLOCKED/);
      }, BOOT_MS);

      it("blocked either way: exactly the answer for nobody", async () => {
        const nobody = await door().nobody();
        expect(nobody).not.toBe("SUCCEEDED");
        expect(nobody).not.toMatch(/block/i);
        expect(await door().blocked()).toBe(nobody);
        expect(await door().blocker()).toBe(nobody);
      }, BOOT_MS);

      it("pre-281 body: the caller was told BLOCKED — the leak", async () => {
        expect(await withPre281(fn, () => door().blocked())).toBe("BLOCKED");
        expect(await withPre281(fn, () => door().blocker())).toBe("BLOCKED");
      }, BOOT_MS);
    });
  }
});
