/**
 * ═══════════════════════════════════════════════════════════════════════
 *  276 ON REAL POSTGRES, THROUGH THE REAL REPOSITORIES WHERE THEY EXIST
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  A  admin_grant_role, admin_revoke_role, admin_set_flag ('flag' and
 *     'vertical') need the platform scope. A verification-only admin is
 *     refused SCOPE_REQUIRED; a platform admin gets exactly what they got
 *     before; a learner and the platform with no session are FORBIDDEN, as
 *     they always were; every admin this database was seeded with holds
 *     platform, so the console keeps working.
 *  B  invite_partner_to_pool, invite_to_cohort, invite_institution_mentor,
 *     add_co_mentor, invite_webinar_presenter refuse a blocked pair, either
 *     way, with the answer each gives for a person who does not exist —
 *     and write nothing. With no block, the same invite lands, with the
 *     same shape and the same audit row.
 *
 *  BEFORE/AFTER. "pre-276" cases undo 276's own anchored edits (read from
 *  the migration file, so they always undo exactly what shipped) on the
 *  same database, and show the defect: the unscoped admin passing, the
 *  blocked invite landing.
 */
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";
import { createPgliteClientFor } from "./client";
import type { Client } from "../repositories/support";
import { DataError } from "../types";
import { identityRepo } from "../repositories/identity";
import { configRepo } from "../repositories/config";
import { campaignsRepo } from "../repositories/campaigns";
import { cohortsRepo } from "../repositories/cohorts";
import { communityRepo } from "../repositories/community";

const service: SessionContext = { role: "service_role", userId: null };
const as = (userId: string): SessionContext => ({ role: "authenticated", userId });
const BOOT_MS = 300_000;
const DOMAIN = "scopes276-test.invalid";
const SCOPE_REQUIRED = "SCOPE_REQUIRED: this action needs the platform scope";

type Raw = Record<string, unknown>;

async function owner(text: string, params: unknown[] = []): Promise<Raw[]> {
  const { rows } = await withSession(service, async (sql) => {
    await sql.exec("reset role");
    return sql.query<Raw>(text, params);
  });
  return rows;
}

/** A repository's DataError code, a raw raise's message, or SUCCEEDED. */
async function codeOf(p: Promise<unknown>): Promise<string> {
  try { await p; return "SUCCEEDED"; } catch (e) {
    if (e instanceof DataError) return e.code;
    return String((e as { message?: string }).message ?? e);
  }
}

/** One request, as `uid` (or as the platform with no session), through RLS. */
const call = (uid: string | null, stmt: string, params: readonly unknown[] = []) =>
  codeOf(withSession(uid ? as(uid) : service, (sql) => sql.query(stmt, [...params])));

async function callRows(uid: string, stmt: string, params: unknown[] = []): Promise<Raw[]> {
  const { rows } = await withSession(as(uid), (sql) => sql.query<Raw>(stmt, params));
  return rows;
}

const repoAs = (uid: string) => {
  const c = createPgliteClientFor(as(uid));
  return async () => c as unknown as Client;
};

/* ── Undo 276's own edits, to run the pre-276 bodies on purpose ─────────── */

const EDITS: { fn: string; oldText: string; newText: string }[] = (() => {
  const dir = join(process.cwd(), "supabase", "migrations");
  const file = readdirSync(dir).find((f) => f.startsWith("276_"))!;
  const sql = readFileSync(join(dir, file), "utf8");
  return [...sql.matchAll(/anchored_edit\(\s*'([a-z_0-9]+)'\s*,\s*\$a\$([\s\S]*?)\$a\$\s*,\s*\$a\$([\s\S]*?)\$a\$\s*\)/g)]
    .map((m) => ({ fn: m[1]!, oldText: m[2]!, newText: m[3]! }));
})();

async function currentDef(fn: string): Promise<string> {
  const [row] = await owner(
    `select pg_get_functiondef(p.oid) as d from pg_proc p where p.proname = $1 and p.pronamespace = 'public'::regnamespace`, [fn]);
  return String(row!.d);
}

async function withPre276<T>(fns: string[], run: () => Promise<T>): Promise<T> {
  const current = new Map<string, string>();
  for (const fn of fns) {
    const edit = EDITS.find((e) => e.fn === fn);
    if (!edit) throw new Error(`276 has no anchored edit for ${fn}`);
    const def = await currentDef(fn);
    expect(def.split(edit.newText).length - 1, `${fn} carries 276's edit exactly once`).toBe(1);
    current.set(fn, def);
    await owner(def.replace(edit.newText, edit.oldText));
  }
  try { return await run(); } finally {
    for (const def of current.values()) await owner(def);
  }
}

/* ── People ─────────────────────────────────────────────────────────────── */

async function person(name: string, opts: { username?: string; partnerIn?: string } = {}): Promise<string> {
  const uid = randomUUID();
  await owner(`insert into auth.users (id) values ($1::uuid) on conflict (id) do nothing`, [uid]);
  await owner(`insert into public.profiles (id, full_name, username) values ($1::uuid, $2, $3)
               on conflict (id) do update set full_name = excluded.full_name, username = excluded.username`,
    [uid, `276 ${name}`, opts.username ?? null]);
  await owner(`insert into public.role_memberships (user_id, role, status) values ($1::uuid, 'learner', 'active')
               on conflict (user_id, role) do nothing`, [uid]);
  if (opts.partnerIn) {
    await owner(`insert into public.role_memberships (user_id, role, status) values ($1::uuid, 'mentor', 'active')
                 on conflict (user_id, role) do update set status = 'active'`, [uid]);
    await owner(`insert into public.mentor_profiles (user_id, verified_title) values ($1::uuid, '276 qualifier')
                 on conflict (user_id) do nothing`, [uid]);
    await owner(`insert into public.mentor_credentials (user_id, domain, verified_title, evidence_class)
                 values ($1::uuid, $2, '276 qualifier', 'document')`, [uid, opts.partnerIn]);
  }
  return uid;
}

let SEEDED_ADMINS: string[] = [];

beforeAll(async () => {
  // Snapshot BEFORE this file makes any admin of its own: these are the
  // admins the seed (bootstrap / CSV) gave this database.
  SEEDED_ADMINS = (await owner(`select user_id from public.role_memberships where role = 'admin' and status = 'active'`))
    .map((r) => String(r.user_id));
}, BOOT_MS);

/* ═══════════════════════════════════════════════════════════════════════
 *  A · the platform scope
 * ═══════════════════════════════════════════════════════════════════════ */

describe("276 · A role grants, revokes and flag toggles need the platform scope", () => {
  let PLAT = "", VERIF = "", LEARNER = "";
  let FLAG = "", FLAG_ON = false, TRACK = "", TRACK_ON = false;

  const grant = (target: string) => [`select public.admin_grant_role($1::uuid, 'mentor', '276 test grant')`, [target]] as const;
  const revoke = (target: string, role = "mentor") => [`select public.admin_revoke_role($1::uuid, $2, '276 test revoke')`, [target, role]] as const;
  const flag = () => [`select public.admin_set_flag('flag', $1, $2, '276 test flag')`, [FLAG, FLAG_ON]] as const;
  const track = () => [`select public.admin_set_flag('vertical', $1, $2, '276 test track')`, [TRACK, TRACK_ON]] as const;

  beforeAll(async () => {
    const granter = await person("granter");
    PLAT = await person("platform admin");
    VERIF = await person("verification admin");
    LEARNER = await person("learner");
    await owner(`insert into public.admin_email_domains (domain, note) values ($1, '276 pglite test') on conflict (domain) do nothing`, [DOMAIN]);
    for (const uid of [granter, PLAT, VERIF]) {
      await owner(`update public.profiles set email = $2, is_internal = true where id = $1::uuid`, [uid, `${uid.slice(-8)}@${DOMAIN}`]);
    }
    for (const [uid, scope] of [[PLAT, "platform"], [VERIF, "verification"]] as const) {
      await owner(`insert into public.role_memberships (user_id, role, status, granted_by) values ($1::uuid, 'admin', 'active', $2::uuid)
                   on conflict (user_id, role) do update set status = 'active', granted_by = excluded.granted_by`, [uid, granter]);
      await owner(`insert into public.admin_profiles (user_id, granted_by, scopes) values ($1::uuid, $2::uuid, array[$3]::text[])
                   on conflict (user_id) do update set scopes = excluded.scopes, granted_by = excluded.granted_by`, [uid, granter, scope]);
    }
    const [f] = await owner(`select key, enabled from public.feature_flags where rollout = 'none' order by key limit 1`);
    const [v] = await owner(`select key, enabled from public.verticals order by key limit 1`);
    FLAG = String(f!.key); FLAG_ON = Boolean(f!.enabled);
    TRACK = String(v!.key); TRACK_ON = Boolean(v!.enabled);
  }, BOOT_MS);

  it("a platform admin grants, revokes and toggles exactly as before: same answers, same audit rows", async () => {
    const target = await person("grant target");
    await expect(identityRepo(repoAs(PLAT)).grantRole(target, "mentor", "276 test grant"))
      .resolves.toEqual({ userId: target, role: "mentor" });
    const [revoked] = await callRows(PLAT, `select public.admin_revoke_role($1::uuid, 'mentor', '276 test revoke') as r`, [target]);
    expect(revoked!.r).toEqual({ user_id: target, role: "mentor", status: "revoked" });
    await expect(configRepo(repoAs(PLAT)).setFlag("flag", FLAG, FLAG_ON, "276 test flag"))
      .resolves.toEqual({ scope: "flag", key: FLAG, enabled: FLAG_ON });
    await expect(configRepo(repoAs(PLAT)).setFlag("vertical", TRACK, TRACK_ON, "276 test track"))
      .resolves.toEqual({ scope: "vertical", key: TRACK, enabled: TRACK_ON });

    const audit = await owner(`select action, entity_id from public.audit_log where actor_id = $1::uuid order by created_at, action`, [PLAT]);
    expect(audit.map((a) => a.action).sort()).toEqual(["flag.toggled", "role.granted", "role.revoked", "vertical.toggled"]);
    expect(audit.find((a) => a.action === "role.granted")!.entity_id).toBe(`${target}:mentor`);
  }, BOOT_MS);

  it("a verification-only admin is refused SCOPE_REQUIRED at all four, and nothing is written", async () => {
    const target = await person("refused target");
    expect(await codeOf(identityRepo(repoAs(VERIF)).grantRole(target, "mentor", "276 test grant"))).toBe("SCOPE_REQUIRED");
    expect(await codeOf(configRepo(repoAs(VERIF)).setFlag("flag", FLAG, !FLAG_ON, "276 test flag"))).toBe("SCOPE_REQUIRED");
    expect(await codeOf(configRepo(repoAs(VERIF)).setFlag("vertical", TRACK, !TRACK_ON, "276 test track"))).toBe("SCOPE_REQUIRED");
    expect(await call(VERIF, ...revoke(target, "learner"))).toBe(SCOPE_REQUIRED);

    expect(await owner(`select 1 from public.audit_log where actor_id = $1::uuid`, [VERIF])).toHaveLength(0);
    const roles = await owner(`select role, status from public.role_memberships where user_id = $1::uuid order by role`, [target]);
    expect(roles).toEqual([{ role: "learner", status: "active" }]);
    const [f] = await owner(`select enabled from public.feature_flags where key = $1`, [FLAG]);
    expect(Boolean(f!.enabled)).toBe(FLAG_ON);
    const [v] = await owner(`select enabled from public.verticals where key = $1`, [TRACK]);
    expect(Boolean(v!.enabled)).toBe(TRACK_ON);
  }, BOOT_MS);

  it("a learner, and the platform with no session, are still told FORBIDDEN word for word", async () => {
    const target = await person("forbidden target");
    for (const who of [LEARNER, null]) {
      expect(await call(who, ...grant(target))).toBe("FORBIDDEN");
      expect(await call(who, ...revoke(target, "learner"))).toBe("FORBIDDEN");
      expect(await call(who, ...flag())).toBe("FORBIDDEN");
      expect(await call(who, ...track())).toBe("FORBIDDEN");
    }
  }, BOOT_MS);

  it("pre-276 (007's bodies): the verification-only admin passed all four doors — the defect", async () => {
    const target = await person("pre-276 target");
    const out = await withPre276(["admin_grant_role", "admin_revoke_role", "admin_set_flag"], async () => [
      await call(VERIF, ...grant(target)),
      await call(VERIF, ...revoke(target)),
      await call(VERIF, ...flag()),
      await call(VERIF, ...track()),
    ]);
    expect(out).toEqual(["SUCCEEDED", "SUCCEEDED", "SUCCEEDED", "SUCCEEDED"]);
    // and restored: the same admin is refused again
    expect(await call(VERIF, ...grant(target))).toBe(SCOPE_REQUIRED);
  }, BOOT_MS);

  it("every admin this database was seeded with holds platform, so the console keeps working", async () => {
    expect(SEEDED_ADMINS.length, "the seed bootstraps at least one admin").toBeGreaterThan(0);
    for (const uid of SEEDED_ADMINS) {
      const [row] = await owner(`select public.has_scope($1::uuid, 'platform') as ok`, [uid]);
      expect(row!.ok, `seeded admin ${uid} lacks the platform scope`).toBe(true);
    }
  }, BOOT_MS);
});

/* ═══════════════════════════════════════════════════════════════════════
 *  B · a block stops five named invites, as "no such person"
 * ═══════════════════════════════════════════════════════════════════════ */

describe("276 · B a block, either way, stops five named invites — as the answer for nobody", () => {
  const tag = randomUUID().replace(/-/g, "").slice(0, 10);
  let TRACK = "";
  let OWNER = "", T1 = "", T2 = "", OK = "";
  let POOL = "", INST = "", COHORT = "", CLASS = "", WEBINAR = "";
  const handle = (who: "t1" | "t2" | "ok") => `p276${who}${tag}`;

  beforeAll(async () => {
    const [t] = await owner(`select key from public.verticals where enabled and key <> 'general' order by key limit 1`);
    TRACK = String(t!.key);
    OWNER = await person("inviter", { username: `p276own${tag}`, partnerIn: TRACK });
    T1 = await person("blocked by the inviter", { username: handle("t1"), partnerIn: TRACK });
    T2 = await person("has blocked the inviter", { username: handle("t2"), partnerIn: TRACK });
    OK = await person("no block", { username: handle("ok"), partnerIn: TRACK });
    await owner(`insert into public.user_blocks (blocker_id, blocked_id, reason) values ($1::uuid, $2::uuid, '276'), ($3::uuid, $1::uuid, '276')`,
      [OWNER, T1, T2]);

    // 265's creator-chooses rule on, platform-wide, for this file's database only.
    await owner(`update public.feature_flags set rollout = 'all' where key = 'enablePoolPartnerChoice'`);
    const [pool] = await owner(
      `insert into public.campaigns (originator_id, title, vertical_key, per_learner_paise, viability_paise, floor_learners, status, expires_at)
       values ($1::uuid, '276 pool', $2, 10000, 10000, 1, 'open_to_mentors', now() + interval '30 days') returning id`, [OWNER, TRACK]);
    POOL = String(pool!.id);
    await owner(`insert into public.campaign_members (campaign_id, user_id, invite_depth) values ($1, $2, 0)`, [POOL, OWNER]);

    const [inst] = await owner(`insert into public.institutions (name, created_by) values ('276 centre', $1::uuid) returning id`, [OWNER]);
    INST = String(inst!.id);
    await owner(`insert into public.institution_admins (institution_id, user_id, admin_role, granted_by) values ($1, $2, 'owner', $2)`, [INST, OWNER]);
    const [cohort] = await owner(
      `insert into public.cohorts (institution_id, name, vertical_key, created_by) values ($1, '276 batch', $2, $3::uuid) returning id`,
      [INST, TRACK, OWNER]);
    COHORT = String(cohort!.id);

    CLASS = randomUUID(); WEBINAR = randomUUID();
    await owner(
      `insert into public.sessions (id, mentor_id, title, vertical_key, price_paise, mode, language,
                                    scheduled_at, duration_minutes, timezone, floor_learners, capacity, status, experience_type)
       values ($1, $3::uuid, '276 class', $4, 10000, 'video', 'en', now() + interval '10 days', 60, 'Asia/Kolkata', 1, 10, 'scheduled', 'class'),
              ($2, $3::uuid, '276 webinar', $4, 0, 'video', 'en', now() + interval '11 days', 60, 'Asia/Kolkata', 1, 50, 'scheduled', 'webinar')`,
      [CLASS, WEBINAR, OWNER, TRACK]);
  }, BOOT_MS);

  /**
   * Each door: how to invite `target` (an id, or a username for the pool),
   * what an invite of NOBODY answers (computed, except the webinar door —
   * see 276's header), and where an invite would leave its row.
   */
  const DOORS: {
    fn: string;
    invite: (target: string) => Promise<string>;
    nobody: () => Promise<string>;
    rowFor: (target: string) => Promise<Raw[]>;
  }[] = [
    {
      fn: "invite_partner_to_pool",
      invite: (t) => codeOf(withSession(as(OWNER), (sql) => sql.query(
        `select public.invite_partner_to_pool($1, $2)`, [POOL, t === T1 ? handle("t1") : t === T2 ? handle("t2") : t === OK ? handle("ok") : t]))),
      nobody: () => call(OWNER, `select public.invite_partner_to_pool($1, $2)`, [POOL, `nobody276${tag}`]),
      rowFor: (t) => owner(`select 1 from public.campaign_partner_invites where campaign_id = $1 and partner_id = $2::uuid`, [POOL, t]),
    },
    {
      fn: "invite_to_cohort",
      invite: (t) => call(OWNER, `select public.invite_to_cohort($1, $2::uuid)`, [COHORT, t]),
      nobody: () => call(OWNER, `select public.invite_to_cohort($1, $2::uuid)`, [COHORT, randomUUID()]),
      rowFor: (t) => owner(`select 1 from public.cohort_members where cohort_id = $1 and user_id = $2::uuid`, [COHORT, t]),
    },
    {
      fn: "invite_institution_mentor",
      invite: (t) => call(OWNER, `select public.invite_institution_mentor($1, $2::uuid)`, [INST, t]),
      nobody: () => call(OWNER, `select public.invite_institution_mentor($1, $2::uuid)`, [INST, randomUUID()]),
      rowFor: (t) => owner(`select 1 from public.institution_mentors where institution_id = $1 and user_id = $2::uuid`, [INST, t]),
    },
    {
      fn: "add_co_mentor",
      invite: (t) => call(OWNER, `select public.add_co_mentor($1, $2::uuid, 2000)`, [CLASS, t]),
      nobody: () => call(OWNER, `select public.add_co_mentor($1, $2::uuid, 2000)`, [CLASS, randomUUID()]),
      rowFor: (t) => owner(`select 1 from public.session_co_mentors where session_id = $1 and mentor_id = $2::uuid`, [CLASS, t]),
    },
    {
      fn: "invite_webinar_presenter",
      invite: (t) => call(OWNER, `select public.invite_webinar_presenter($1, $2::uuid)`, [WEBINAR, t]),
      nobody: async () => "NOT_FOUND: no such person",
      rowFor: (t) => owner(`select 1 from public.webinar_presenters where session_id = $1 and user_id = $2::uuid`, [WEBINAR, t]),
    },
  ];

  for (const door of DOORS) {
    describe(door.fn, () => {
      it("blocked either way: exactly the answer for nobody, and nothing written", async () => {
        const nobody = await door.nobody();
        expect(nobody).not.toBe("SUCCEEDED");
        expect(nobody).not.toMatch(/block/i);
        expect(await door.invite(T1)).toBe(nobody);
        expect(await door.invite(T2)).toBe(nobody);
        expect(await door.rowFor(T1)).toHaveLength(0);
        expect(await door.rowFor(T2)).toHaveLength(0);
      }, BOOT_MS);

      it("no block: invited, unchanged", async () => {
        expect(await door.invite(OK)).toBe("SUCCEEDED");
        expect(await door.rowFor(OK)).toHaveLength(1);
      }, BOOT_MS);

      it("pre-276 body: the invite across the block landed — the defect", async () => {
        const got = await withPre276([door.fn], () => door.invite(T1));
        expect(got).toBe("SUCCEEDED");
        expect(await door.rowFor(T1)).toHaveLength(1);
      }, BOOT_MS);
    });
  }

  it("the webinar door had no 'no such person' of its own: an id naming nobody fails on the foreign key", async () => {
    const got = await call(OWNER, `select public.invite_webinar_presenter($1, $2::uuid)`, [WEBINAR, randomUUID()]);
    expect(got).toMatch(/foreign key/i);
  }, BOOT_MS);

  it("through the real repositories, a blocked pair gets the app's ordinary refusal codes", async () => {
    const T3 = await person("blocked, for the repositories", { username: `p276t3${tag}`, partnerIn: TRACK });
    await owner(`insert into public.user_blocks (blocker_id, blocked_id, reason) values ($1::uuid, $2::uuid, '276')`, [T3, OWNER]);
    expect(await codeOf(campaignsRepo(repoAs(OWNER)).invitePartner(POOL, `p276t3${tag}`))).toBe("NOT_FOUND");
    expect(await codeOf(cohortsRepo(repoAs(OWNER)).inviteToCohort(COHORT, T3))).toBe("NOT_FOUND");
    expect(await codeOf(cohortsRepo(repoAs(OWNER)).inviteMentor(INST, T3))).toBe("VERIFICATION_PENDING");
    expect(await codeOf(communityRepo(repoAs(OWNER)).addCoMentor(CLASS, T3, 1000))).toBe("NOT_VERIFIED_IN_DOMAIN");
  }, BOOT_MS);

  it("the success shapes are the ones the app reads", async () => {
    const T4 = await person("unblocked, for the repositories", { username: `p276t4${tag}`, partnerIn: TRACK });
    await expect(campaignsRepo(repoAs(OWNER)).invitePartner(POOL, `p276t4${tag}`))
      .resolves.toEqual({ partnerId: T4, partnerName: "276 unblocked, for the repositories", invited: true, campaignTitle: "276 pool" });
    await expect(cohortsRepo(repoAs(OWNER)).inviteToCohort(COHORT, T4)).resolves.toEqual({ status: "invited", changed: true });
    await expect(cohortsRepo(repoAs(OWNER)).inviteMentor(INST, T4)).resolves.toBeUndefined();
    await expect(communityRepo(repoAs(OWNER)).addCoMentor(CLASS, T4, 1000)).resolves.toBeUndefined();
    const audit = await owner(
      `select action from public.audit_log where actor_id = $1::uuid and action in
         ('campaign.partner_invited', 'cohort.member_invited', 'institution.mentor_invited') and metadata::text like '%' || $2 || '%'`,
      [OWNER, T4]);
    expect(audit.map((a) => a.action).sort()).toEqual(["campaign.partner_invited", "cohort.member_invited", "institution.mentor_invited"]);
  }, BOOT_MS);
});
