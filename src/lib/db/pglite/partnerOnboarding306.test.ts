/**
 * 306 — how a new tutor joins is a setting; what was checked is a badge.
 *
 * Real Postgres, the real definer functions, as real people:
 *   1  SHIPPED ('documents'): exactly the old rule — an applicant stays
 *      pending, cannot publish in a track, has no public profile.
 *   2  INSTANT: a phone-verified person is an active partner at once, can
 *      publish in a track with no proof, and has a public profile with no
 *      badges; a person a reviewer revoked does NOT bypass review.
 *   3  APPROVAL: pending until one tap; refused while in 'documents' mode.
 *   4  A TRACK'S SWITCH brings back "proof required" for that track only.
 *   5  BADGES: only a verification-scope reviewer records one, never about
 *      themselves; the profile shows kinds, never evidence; a withdrawn
 *      check disappears.
 */
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";

const service: SessionContext = { role: "service_role", userId: null };
const as = (userId: string): SessionContext => ({ role: "authenticated", userId });
const BOOT_MS = 600_000;
const TRACK = "bpsc";
const DOMAIN = "partner306-test.invalid";

type Outcome = { rows: Record<string, unknown>[]; error: null } | { rows: null; error: string };

async function run(ctx: SessionContext, text: string, params: unknown[] = []): Promise<Outcome> {
  try {
    const { rows } = await withSession(ctx, (sql) => sql.query<Record<string, unknown>>(text, params));
    return { rows, error: null };
  } catch (e) {
    return { rows: null, error: String((e as { message?: string }).message ?? e) };
  }
}

async function owner(text: string, params: unknown[] = []): Promise<Record<string, unknown>[]> {
  const { rows } = await withSession(service, async (sql) => {
    await sql.exec("reset role");
    return sql.query<Record<string, unknown>>(text, params);
  });
  return rows;
}

const json = (v: unknown): Record<string, unknown> => (typeof v === "string" ? JSON.parse(v) : v) as Record<string, unknown>;
const value = (o: Outcome) => {
  if (o.error !== null) throw new Error(`expected success, got: ${o.error}`);
  return json(o.rows[0]!.r);
};

async function learner(phoneVerified = true): Promise<string> {
  const uid = randomUUID();
  await owner(`insert into auth.users (id) values ($1::uuid) on conflict do nothing`, [uid]);
  await owner(`insert into public.profiles (id, full_name, phone_verified) values ($1::uuid, $2, $3)
               on conflict (id) do update set phone_verified = excluded.phone_verified`, [uid, `306 person ${uid.slice(0, 4)}`, phoneVerified]);
  await owner(`insert into public.role_memberships (user_id, role, status) values ($1::uuid, 'learner', 'active') on conflict do nothing`, [uid]);
  return uid;
}

async function staff(scopes: string[]): Promise<string> {
  const granter = randomUUID();
  const uid = randomUUID();
  for (const id of [granter, uid]) {
    await owner(`insert into auth.users (id) values ($1::uuid) on conflict do nothing`, [id]);
    await owner(`insert into public.profiles (id, full_name, email, is_internal) values ($1::uuid, '306 staff', $2, true)
                 on conflict (id) do update set is_internal = true, email = excluded.email`, [id, `${id.slice(-6)}@${DOMAIN}`]);
  }
  await owner(`insert into public.role_memberships (user_id, role, status, granted_by) values ($1::uuid, 'admin', 'active', $2::uuid)
               on conflict (user_id, role) do update set status = 'active', granted_by = excluded.granted_by`, [uid, granter]);
  await owner(`insert into public.admin_profiles (user_id, granted_by, scopes) values ($1::uuid, $2::uuid, $3::text[])
               on conflict (user_id) do update set scopes = excluded.scopes`, [uid, granter, scopes]);
  return uid;
}

let PLATFORM = "";
let REVIEWER = "";
const setMode = async (mode: string) =>
  value(await run(as(PLATFORM), "select public.admin_set_partner_onboarding_mode($1, '306 test') as r", [mode]));
const apply = (who: string) => run(as(who), "select public.request_mentor_role() as r");
const canPublish = async (who: string, track: string) => {
  const o = await run(as(who), "select public.assert_can_publish_in($1)", [track]);
  return o.error;
};
const publicProfile = async (who: string) => {
  const o = await run(as(who), "select public.get_public_mentor($1::uuid) as r", [who]);
  if (o.error !== null) throw new Error(o.error);
  return o.rows[0]!.r === null ? null : json(o.rows[0]!.r);
};

beforeAll(async () => {
  await owner(`update public.verticals set enabled = true where key in ($1, 'general')`, [TRACK]);
  await owner(`update public.feature_flags set rollout = 'all' where key = 'enableMentorRoleSelfRequest'`);
  await owner(`insert into public.admin_email_domains (domain, note) values ($1, '306 pglite test') on conflict (domain) do nothing`, [DOMAIN]);
  PLATFORM = await staff(["platform"]);
  REVIEWER = await staff(["verification"]);
}, BOOT_MS);

describe("306 — shipped as 'documents': the old rule exactly", () => {
  it("ships documents; an applicant stays pending and cannot teach or be found", async () => {
    const [row] = await owner(`select mode from public.partner_onboarding_settings where id`);
    expect(row!.mode).toBe("documents");
    const p = await learner();
    expect(value(await apply(p))).toMatchObject({ status: "pending" });
    expect(await canPublish(p, TRACK)).toMatch(/NOT_VERIFIED_IN_DOMAIN|VERIFICATION_REQUIRED/);
    expect(await publicProfile(p)).toBeNull();
  });
});

describe("306 — instant", () => {
  it("a phone-verified person teaches at once, with a profile and no badges", async () => {
    await setMode("instant");
    try {
      const p = await learner();
      expect(value(await apply(p))).toMatchObject({ status: "active" });
      expect(await canPublish(p, TRACK)).toBeNull();
      expect(await canPublish(p, "general")).toBeNull();
      const profile = await publicProfile(p);
      expect(profile).not.toBeNull();
      expect(profile!.verified_title).toBeNull();
      expect(profile!.checks).toEqual([]);
      const [audit] = await owner(`select action from public.audit_log where actor_id = $1::uuid and action like 'role.%' order by id desc limit 1`, [p]);
      expect(audit!.action).toBe("role.granted_instant");
    } finally {
      await setMode("documents");
    }
  });

  it("an unverified phone is still refused, and a revoked person goes back to review", async () => {
    await setMode("instant");
    try {
      const noPhone = await learner(false);
      expect((await apply(noPhone)).error).toMatch(/^PHONE_VERIFICATION_REQUIRED/);
      const revoked = await learner();
      await owner(`insert into public.role_memberships (user_id, role, status) values ($1::uuid, 'mentor', 'revoked')`, [revoked]);
      expect(value(await apply(revoked))).toMatchObject({ status: "pending" });
    } finally {
      await setMode("documents");
    }
  });

  it("a track's switch brings proof back for that track only", async () => {
    await setMode("instant");
    try {
      value(await run(as(PLATFORM), "select public.admin_set_track_teaching_proof($1, true, '306 test') as r", [TRACK]));
      const p = await learner();
      value(await apply(p));
      expect(await canPublish(p, TRACK)).toMatch(/^NOT_VERIFIED_IN_DOMAIN/);
      expect(await canPublish(p, "general")).toBeNull();
      expect((await run(as(PLATFORM), "select public.admin_set_track_teaching_proof('general', true, '306 test') as r")).error)
        .toMatch(/^VALIDATION_FAILED/);
    } finally {
      await run(as(PLATFORM), "select public.admin_set_track_teaching_proof($1, false, '306 test restore') as r", [TRACK]);
      await setMode("documents");
    }
  });
});

describe("306 — approval", () => {
  it("pending until one tap; the tap is refused in documents mode and by the wrong scope", async () => {
    const p = await learner();
    value(await apply(p));
    expect((await run(as(REVIEWER), "select public.admin_approve_partner_application($1::uuid) as r", [p])).error).toMatch(/^CONFLICT/);
    await setMode("approval");
    try {
      expect(await canPublish(p, TRACK)).not.toBeNull();
      expect((await run(as(PLATFORM), "select public.admin_approve_partner_application($1::uuid) as r", [p])).error).toMatch(/SCOPE|FORBIDDEN/);
      value(await run(as(REVIEWER), "select public.admin_approve_partner_application($1::uuid, 'looked fine') as r", [p]));
      expect(await canPublish(p, TRACK)).toBeNull();
      const queue = await run(as(REVIEWER), "select * from public.admin_pending_partner_applications()");
      expect(queue.error).toBeNull();
      expect(queue.rows!.some((r) => r.user_id === p)).toBe(false);
    } finally {
      await setMode("documents");
    }
  });

  it("only platform scope changes the joining rule, with a reason", async () => {
    expect((await run(as(REVIEWER), "select public.admin_set_partner_onboarding_mode('instant', '306 test') as r")).error).toMatch(/SCOPE|FORBIDDEN/);
    expect((await run(as(PLATFORM), "select public.admin_set_partner_onboarding_mode('instant', '') as r")).error).toMatch(/^REASON_REQUIRED/);
  });
});

describe("306 — badges", () => {
  it("a reviewer records a check; the profile shows the kind, never the evidence; withdrawing hides it", async () => {
    await setMode("instant");
    try {
      const p = await learner();
      value(await apply(p));
      const rec = value(await run(as(REVIEWER),
        "select public.admin_record_partner_check($1::uuid, 'identity', 'admit_card', 'roll no matched') as r", [p]));
      let profile = await publicProfile(p);
      expect(profile!.checks).toEqual(["identity"]);
      expect(JSON.stringify(profile)).not.toMatch(/admit_card|roll no matched/);

      expect((await run(as(p), "select public.admin_record_partner_check($1::uuid, 'result', 'result_document') as r", [p])).error)
        .toMatch(/FORBIDDEN|SCOPE/);

      value(await run(as(REVIEWER), "select public.admin_revoke_partner_check($1::uuid, 'wrong person') as r", [rec.id]));
      profile = await publicProfile(p);
      expect(profile!.checks).toEqual([]);
    } finally {
      await setMode("documents");
    }
  });
});
