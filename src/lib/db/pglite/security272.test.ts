/**
 * ═══════════════════════════════════════════════════════════════════════
 *  272 ON REAL POSTGRES, ONE TRANSACTION PER REQUEST, THROUGH THE REAL
 *  REPOSITORIES
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  WHY EACH CALL IS ITS OWN `withSession`. The defect only exists across
 *      requests: `update … attempts + 1` followed by `raise` is rolled back
 *      with the request. Run the six guesses inside ONE transaction with no
 *      savepoints and a test would see a raise abort everything after it —
 *      so every call here goes through the bridge the app uses, which is one
 *      transaction per `.rpc()`.
 *
 *  Proved before/after by reverting 272's bodies to 013/041/025's (the
 *  "pre-272" cases below run the OLD bodies on the same database and show
 *  the sixth wrong code answering OTP_INCORRECT).
 *
 *    1  verify_phone_otp       — the sixth wrong code is OTP_TOO_MANY_ATTEMPTS
 *    2  complete_phone_signin  — same, and the correct code is then refused
 *    3  complete_phone_recovery — same, and the request is expired, durably
 *    4  a pool invite across a block, either way, is refused as NOT_FOUND
 *    5  each review door refuses an admin without its scope
 */
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";
import { createPgliteAdminClient, createPgliteClientFor } from "./client";
import type { Client } from "../repositories/support";
import { DataError } from "../types";
import { otpRepo } from "../repositories/otp";
import { identityRepo } from "../repositories/identity";
import { learnersRepo } from "../repositories/learners";

const service: SessionContext = { role: "service_role", userId: null };
const as = (userId: string): SessionContext => ({ role: "authenticated", userId });
const BOOT_MS = 300_000;
const DOMAIN = "security272-test.invalid";
const GOOD = "a".repeat(64);
const BAD = "b".repeat(64);

async function owner(text: string, params: unknown[] = []): Promise<Record<string, unknown>[]> {
  const { rows } = await withSession(service, async (sql) => {
    await sql.exec("reset role");
    return sql.query<Record<string, unknown>>(text, params);
  });
  return rows;
}

/** The refusal a call ends in — a repository's DataError code, or a raw raise's message — or SUCCEEDED. */
async function codeOf(p: Promise<unknown>): Promise<string> {
  try { await p; return "SUCCEEDED"; } catch (e) {
    if (e instanceof DataError) return e.code;
    return String((e as { message?: string }).message ?? e);
  }
}

const asUser = (uid: string) => {
  const c = createPgliteClientFor(as(uid));
  return async () => c as unknown as Client;
};
const asPlatform = () => {
  const c = createPgliteAdminClient();
  return async () => c as unknown as Client;
};

function freshPhone(): string {
  return `+9198${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
}

async function person(name: string): Promise<string> {
  const uid = randomUUID();
  await owner(`insert into auth.users (id) values ($1::uuid) on conflict (id) do nothing`, [uid]);
  await owner(`insert into public.profiles (id, full_name) values ($1::uuid, $2)
               on conflict (id) do update set full_name = excluded.full_name`, [uid, `272 ${name}`]);
  await owner(`insert into public.role_memberships (user_id, role, status) values ($1::uuid, 'learner', 'active')
               on conflict (user_id, role) do nothing`, [uid]);
  return uid;
}

/** The body a function had in `file` — to run the pre-272 defect on purpose. */
function oldBody(file: string, fn: string): string {
  const dir = join(process.cwd(), "supabase", "migrations");
  const name = readdirSync(dir).find((f) => f.startsWith(file))!;
  const sql = readFileSync(join(dir, name), "utf8");
  const m = new RegExp(`create or replace function public\\.${fn}\\s*\\([\\s\\S]*?\\n\\$\\$\\s*;`, "i").exec(sql);
  if (!m) throw new Error(`no ${fn} in ${name}`);
  return m[0];
}

async function withOldBody<T>(file: string, fn: string, current: string, run: () => Promise<T>): Promise<T> {
  await owner(oldBody(file, fn));
  try { return await run(); } finally { await owner(current); }
}

async function currentDef(fn: string): Promise<string> {
  const [row] = await owner(
    `select pg_get_functiondef(p.oid) as d from pg_proc p where p.proname = $1 and p.pronamespace = 'public'::regnamespace`, [fn]);
  return String(row!.d);
}

beforeAll(async () => {
  await owner(`select 1`);
}, BOOT_MS);

describe("272 · 1 verify_phone_otp — the five-guess cap trips", () => {
  async function arrange(): Promise<{ uid: string; phone: string }> {
    const uid = await person("verifier");
    const phone = freshPhone();
    await owner(`insert into public.phone_verifications (user_id, phone, code_hash, expires_at)
                 values ($1::uuid, $2, $3, now() + interval '10 minutes')`, [uid, phone, GOOD]);
    return { uid, phone };
  }

  it("answers OTP_INCORRECT five times, then OTP_TOO_MANY_ATTEMPTS, and the right code is refused", async () => {
    const { uid, phone } = await arrange();
    const otp = otpRepo(asUser(uid));
    const codes: string[] = [];
    for (let i = 0; i < 6; i++) codes.push(await codeOf(otp.verify(phone, BAD)));
    expect(codes).toEqual([...Array(5).fill("OTP_INCORRECT"), "OTP_TOO_MANY_ATTEMPTS"]);
    expect(await codeOf(otp.verify(phone, GOOD))).toBe("OTP_TOO_MANY_ATTEMPTS");
    const [row] = await owner(`select attempts from public.phone_verifications where user_id = $1::uuid`, [uid]);
    expect(Number(row!.attempts)).toBe(5);
    const [p] = await owner(`select phone_verified from public.profiles where id = $1::uuid`, [uid]);
    expect(p!.phone_verified).toBe(false);
  }, BOOT_MS);

  it("still verifies on the right code, and answers exactly as before", async () => {
    const { uid, phone } = await arrange();
    const otp = otpRepo(asUser(uid));
    expect(await codeOf(otp.verify(phone, BAD))).toBe("OTP_INCORRECT");
    expect(await codeOf(otp.verify(phone, GOOD))).toBe("SUCCEEDED");
    const [p] = await owner(`select phone, phone_verified from public.profiles where id = $1::uuid`, [uid]);
    expect(p).toMatchObject({ phone, phone_verified: true });
  }, BOOT_MS);

  it("pre-272 (013's body): the sixth wrong code was still OTP_INCORRECT — the defect", async () => {
    const current = await currentDef("verify_phone_otp");
    const codes = await withOldBody("013", "verify_phone_otp", current, async () => {
      const { uid, phone } = await arrange();
      const otp = otpRepo(asUser(uid));
      const out: string[] = [];
      for (let i = 0; i < 6; i++) out.push(await codeOf(otp.verify(phone, BAD)));
      return out;
    });
    expect(codes).toEqual(Array(6).fill("OTP_INCORRECT"));
  }, BOOT_MS);
});

describe("272 · 2 complete_phone_signin — the cap trips (no scenario covers this one)", () => {
  async function arrange(): Promise<string> {
    const phone = freshPhone();
    await owner(`insert into public.phone_signin_challenges (phone, code_hash, expires_at)
                 values ($1, $2, now() + interval '10 minutes')`, [phone, GOOD]);
    return phone;
  }

  it("five OTP_INCORRECT, then OTP_TOO_MANY_ATTEMPTS, and the right code is refused", async () => {
    const phone = await arrange();
    const identity = identityRepo(asPlatform());
    const codes: string[] = [];
    for (let i = 0; i < 6; i++) codes.push(await codeOf(identity.completePhoneSignin(phone, BAD)));
    expect(codes).toEqual([...Array(5).fill("OTP_INCORRECT"), "OTP_TOO_MANY_ATTEMPTS"]);
    expect(await codeOf(identity.completePhoneSignin(phone, GOOD))).toBe("OTP_TOO_MANY_ATTEMPTS");
  }, BOOT_MS);

  it("the right code still returns the verdict, unchanged", async () => {
    const phone = await arrange();
    const identity = identityRepo(asPlatform());
    await expect(identity.completePhoneSignin(phone, GOOD)).resolves.toEqual({ matched: false, existingUserId: null });
  }, BOOT_MS);

  it("pre-272 (041's body): the sixth wrong code was still OTP_INCORRECT — the defect", async () => {
    const current = await currentDef("complete_phone_signin");
    const codes = await withOldBody("041", "complete_phone_signin", current, async () => {
      const phone = await arrange();
      const identity = identityRepo(asPlatform());
      const out: string[] = [];
      for (let i = 0; i < 6; i++) out.push(await codeOf(identity.completePhoneSignin(phone, BAD)));
      return out;
    });
    expect(codes).toEqual(Array(6).fill("OTP_INCORRECT"));
  }, BOOT_MS);
});

describe("272 · 3 complete_phone_recovery — the cap trips and the request expires", () => {
  async function arrange(): Promise<{ uid: string; phone: string }> {
    const uid = await person("recoverer");
    const phone = freshPhone();
    await owner(`update public.profiles set phone = $2, phone_verified = true where id = $1::uuid`, [uid, phone]);
    await owner(`insert into public.account_recovery_requests (user_id, channel, code_hash, expires_at)
                 values ($1::uuid, 'phone', $2, now() + interval '30 minutes')`, [uid, GOOD]);
    return { uid, phone };
  }

  it("five OTP_INCORRECT, then OTP_TOO_MANY_ATTEMPTS, then the request is expired", async () => {
    const { uid, phone } = await arrange();
    const learners = learnersRepo(asPlatform());
    const codes: string[] = [];
    for (let i = 0; i < 6; i++) codes.push(await codeOf(learners.completePhoneRecovery(phone, BAD)));
    expect(codes).toEqual([...Array(5).fill("OTP_INCORRECT"), "OTP_TOO_MANY_ATTEMPTS"]);
    const [row] = await owner(`select status, attempts from public.account_recovery_requests where user_id = $1::uuid`, [uid]);
    expect(row).toMatchObject({ status: "expired", attempts: 5 });
    expect(await codeOf(learners.completePhoneRecovery(phone, GOOD))).toBe("OTP_NOT_FOUND");
  }, BOOT_MS);

  it("an expired request is now marked expired too (it was rolled back before)", async () => {
    const { uid, phone } = await arrange();
    await owner(`update public.account_recovery_requests set expires_at = now() - interval '1 minute' where user_id = $1::uuid`, [uid]);
    expect(await codeOf(learnersRepo(asPlatform()).completePhoneRecovery(phone, GOOD))).toBe("OTP_EXPIRED");
    const [row] = await owner(`select status from public.account_recovery_requests where user_id = $1::uuid`, [uid]);
    expect(row!.status).toBe("expired");
  }, BOOT_MS);

  it("the right code still completes it", async () => {
    const { uid, phone } = await arrange();
    await expect(learnersRepo(asPlatform()).completePhoneRecovery(phone, GOOD)).resolves.toMatchObject({ userId: uid });
  }, BOOT_MS);

  it("pre-272 (025's body): the sixth wrong code was OTP_INCORRECT and nothing was expired — the defect", async () => {
    const current = await currentDef("complete_phone_recovery");
    const r = await withOldBody("025", "complete_phone_recovery", current, async () => {
      const { uid, phone } = await arrange();
      const learners = learnersRepo(asPlatform());
      const out: string[] = [];
      for (let i = 0; i < 6; i++) out.push(await codeOf(learners.completePhoneRecovery(phone, BAD)));
      const [row] = await owner(`select status from public.account_recovery_requests where user_id = $1::uuid`, [uid]);
      return { out, status: row!.status };
    });
    expect(r.out).toEqual(Array(6).fill("OTP_INCORRECT"));
    expect(r.status).toBe("pending");
  }, BOOT_MS);
});

describe("272 · 4 a pool invite across a block", () => {
  it("is refused as NOT_FOUND in either direction, and written when there is no block", async () => {
    const [learner, partner, creator, other] = [await person("learner"), await person("partner"), await person("creator"), await person("other")];
    const [track] = await owner(`select key from public.verticals where enabled order by key limit 1`);
    const [pool] = await owner(
      `insert into public.campaigns (originator_id, title, vertical_key, per_learner_paise, viability_paise, floor_learners, status, expires_at)
       values ($1::uuid, '272 pool', $2, 10000, 30000, 3, 'gathering_learners', now() + interval '14 days') returning id`,
      [creator, track!.key]);
    await owner(`insert into public.campaign_members (campaign_id, user_id, invite_depth) values ($1, $2, 0), ($1, $3, 0), ($1, $4, 0)`,
      [pool!.id, creator, partner, learner]);
    await owner(`insert into public.user_blocks (blocker_id, blocked_id, reason) values ($1::uuid, $2::uuid, '272')`, [learner, partner]);

    const invite = (from: string, to: string) => codeOf(withSession(as(from), (sql) => sql.query(
      `insert into public.campaign_invites (campaign_id, token, inviter_id, invitee_id, status, depth, expires_at)
       values ($1, $2, $3, $4, 'sent', 1, now() + interval '14 days') returning id`,
      [pool!.id, randomUUID().replace(/-/g, ""), from, to])));

    const blockedOne = await invite(partner, learner);
    const blocker = await invite(learner, partner);
    const fine = await invite(partner, other);
    expect(blockedOne).toMatch(/^NOT_FOUND/);
    expect(blocker).toMatch(/^NOT_FOUND/);
    expect(blockedOne).not.toMatch(/block/i);
    expect(fine).toBe("SUCCEEDED");
  }, BOOT_MS);
});

describe("272 · 5 each review door needs its own scope", () => {
  let VERIF = "", SAFETY = "";
  beforeAll(async () => {
    const granter = await person("granter");
    VERIF = await person("verification admin");
    SAFETY = await person("safety admin");
    await owner(`insert into public.admin_email_domains (domain, note) values ($1, '272 pglite test') on conflict (domain) do nothing`, [DOMAIN]);
    for (const uid of [granter, VERIF, SAFETY]) {
      await owner(`update public.profiles set email = $2, is_internal = true where id = $1::uuid`, [uid, `${uid.slice(-6)}@${DOMAIN}`]);
    }
    for (const [uid, scope] of [[VERIF, "verification"], [SAFETY, "safety"]] as const) {
      await owner(`insert into public.role_memberships (user_id, role, status, granted_by) values ($1::uuid, 'admin', 'active', $2::uuid)
                   on conflict (user_id, role) do update set status = 'active', granted_by = excluded.granted_by`, [uid, granter]);
      await owner(`insert into public.admin_profiles (user_id, granted_by, scopes) values ($1::uuid, $2::uuid, array[$3]::text[])
                   on conflict (user_id) do update set scopes = excluded.scopes, granted_by = excluded.granted_by`, [uid, granter, scope]);
    }
  }, BOOT_MS);

  const call = (uid: string, stmt: string, params: unknown[]) =>
    codeOf(withSession(as(uid), (sql) => sql.query(stmt, params)));

  it("a verification-only admin cannot resolve a safety report; a safety admin can", async () => {
    const [reporter, reported] = [await person("reporter"), await person("reported")];
    const [rep] = await owner(
      `insert into public.safety_reports (reporter_id, reported_id, category, detail) values ($1, $2, 'harassment', 'Asked for my number in the chat.') returning id`,
      [reporter, reported]);
    const resolve = `select public.resolve_safety_report($1, 'upheld', 'Reviewed the recording.')`;
    expect(await call(VERIF, resolve, [rep!.id])).toMatch(/^SCOPE_REQUIRED/);
    expect(await call(SAFETY, resolve, [rep!.id])).toBe("SUCCEEDED");
    const [row] = await owner(`select status, resolved_by from public.safety_reports where id = $1`, [rep!.id]);
    expect(row).toMatchObject({ status: "upheld", resolved_by: SAFETY });
  }, BOOT_MS);

  it("a safety-only admin cannot review a verification or a profile link", async () => {
    const id = randomUUID();
    expect(await call(SAFETY, `select public.admin_review_verification($1, 'approve', 'ok', false)`, [id])).toMatch(/^SCOPE_REQUIRED/);
    expect(await call(SAFETY, `select public.admin_review_profile_link($1, 'approve', 'ok')`, [id])).toMatch(/^SCOPE_REQUIRED/);
    // the right scope gets past the check, to the lookup
    expect(await call(VERIF, `select public.admin_review_verification($1, 'approve', 'ok', false)`, [id])).toMatch(/^NOT_FOUND/);
    expect(await call(VERIF, `select public.admin_review_profile_link($1, 'approve', 'ok')`, [id])).toMatch(/^NOT_FOUND/);
  }, BOOT_MS);
});
