/**
 * 298 on real PGlite/Postgres — the phone prerequisite belongs to both
 * authorities that can make someone a mentor: the initial pending request
 * and an approval of a legacy pending submission.
 */
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { createPgliteClientFor } from "./client";
import { withSession, type SessionContext } from "./instance";
import type { Client } from "../repositories/support";
import { identityRepo } from "../repositories/identity";
import { DataError } from "../types";

const service: SessionContext = { role: "service_role", userId: null };
const as = (userId: string): SessionContext => ({ role: "authenticated", userId });
const BOOT_MS = 300_000;
const DOMAIN = "phone298.test.invalid";

let reviewerId = "";

async function owner(text: string, params: unknown[] = []): Promise<Record<string, unknown>[]> {
  const { rows } = await withSession(service, async (sql) => {
    await sql.exec("reset role");
    return sql.query<Record<string, unknown>>(text, params);
  });
  return rows;
}

async function codeOf(call: Promise<unknown>): Promise<string> {
  try {
    await call;
    return "SUCCEEDED";
  } catch (error) {
    if (error instanceof DataError) return error.code;
    return String((error as { message?: string }).message ?? error);
  }
}

function identityAs(userId: string) {
  const client = createPgliteClientFor(as(userId));
  return identityRepo(async () => client as unknown as Client);
}

async function person(label: string, phoneVerified: boolean): Promise<string> {
  const id = randomUUID();
  const phone = `+9198${String(Math.floor(Math.random() * 100_000_000)).padStart(8, "0")}`;
  await owner(
    `insert into auth.users (id, email, raw_user_meta_data)
     values ($1::uuid, $2, jsonb_build_object('full_name', $3::text))`,
    [id, `${label}-${id.slice(0, 8)}@${DOMAIN}`, `298 ${label}`],
  );
  await owner(
    `update public.profiles
        set phone = $2, phone_verified = $3
      where id = $1::uuid`,
    [id, phone, phoneVerified],
  );
  return id;
}

async function legacyPendingSubmission(phoneVerified: boolean): Promise<{ applicantId: string; submissionId: string }> {
  const applicantId = await person("legacy applicant", phoneVerified);
  const submissionId = randomUUID();
  // This deliberately represents the state created before 298: the
  // application and pending membership already exist, but the phone was
  // never verified. We test the approval authority, not a new request.
  await owner(
    `insert into public.role_memberships (user_id, role, status)
     values ($1::uuid, 'mentor', 'pending')`,
    [applicantId],
  );
  await owner(
    `insert into public.mentor_profiles (user_id) values ($1::uuid)`,
    [applicantId],
  );
  await owner(
    `insert into public.verification_submissions
       (id, user_id, claimed_title, exam, stage, vertical_key, service_status, status)
     values ($1::uuid, $2::uuid, 'BPSC 2026 Mains Qualifier', 'BPSC', 'Mains', 'bpsc',
             'selected_not_joined', 'pending')`,
    [submissionId, applicantId],
  );
  return { applicantId, submissionId };
}

async function review(submissionId: string, decision: "approve" | "reject"): Promise<string> {
  return codeOf(withSession(as(reviewerId), (sql) => sql.query(
    `select public.admin_review_verification($1::uuid, $2, '298 reviewer note', false)`,
    [submissionId, decision],
  )));
}

beforeAll(async () => {
  await owner("select 1");
  await owner(
    `insert into public.admin_email_domains (domain, note)
     values ($1, '298 real-PGlite reviewer') on conflict (domain) do nothing`,
    [DOMAIN],
  );

  const granterId = await person("granter", true);
  reviewerId = await person("verification reviewer", true);
  await owner(
    `update public.profiles set is_internal = true where id = $1::uuid`,
    [reviewerId],
  );
  await owner(
    `insert into public.role_memberships (user_id, role, status, granted_by)
     values ($1::uuid, 'admin', 'active', $2::uuid)`,
    [reviewerId, granterId],
  );
  await owner(
    `insert into public.admin_profiles (user_id, granted_by, scopes)
     values ($1::uuid, $2::uuid, array['verification']::text[])`,
    [reviewerId, granterId],
  );
}, BOOT_MS);

describe("298 · request_mentor_role on real Postgres", () => {
  it("refuses an unverified profile without leaving pending mentor state", async () => {
    const applicantId = await person("new applicant", false);

    expect(await codeOf(identityAs(applicantId).requestMentorRole())).toBe("PHONE_VERIFICATION_REQUIRED");
    const [state] = await owner(
      `select
         exists(select 1 from public.role_memberships where user_id = $1::uuid and role = 'mentor') as has_mentor_role,
         exists(select 1 from public.mentor_profiles where user_id = $1::uuid) as has_mentor_profile`,
      [applicantId],
    );
    expect(state).toMatchObject({ has_mentor_role: false, has_mentor_profile: false });
  }, BOOT_MS);

  it("still creates the established pending role once the profile number is verified", async () => {
    const applicantId = await person("verified applicant", true);

    await expect(identityAs(applicantId).requestMentorRole()).resolves.toEqual({ role: "mentor", status: "pending" });
    const [state] = await owner(
      `select m.status, exists(select 1 from public.mentor_profiles where user_id = $1::uuid) as has_mentor_profile
         from public.role_memberships m
        where m.user_id = $1::uuid and m.role = 'mentor'`,
      [applicantId],
    );
    expect(state).toMatchObject({ status: "pending", has_mentor_profile: true });
  }, BOOT_MS);
});

describe("298 · approval closes the legacy pending-submission gap", () => {
  it("does not activate an unverified legacy applicant, but still permits rejection", async () => {
    const { applicantId, submissionId } = await legacyPendingSubmission(false);

    expect(await review(submissionId, "approve")).toBe("PHONE_VERIFICATION_REQUIRED");
    let [state] = await owner(
      `select s.status as submission_status, m.status as mentor_status
         from public.verification_submissions s
         join public.role_memberships m on m.user_id = s.user_id and m.role = 'mentor'
        where s.id = $1::uuid`,
      [submissionId],
    );
    expect(state).toMatchObject({ submission_status: "pending", mentor_status: "pending" });

    expect(await review(submissionId, "reject")).toBe("SUCCEEDED");
    [state] = await owner(
      `select s.status as submission_status, m.status as mentor_status
         from public.verification_submissions s
         join public.role_memberships m on m.user_id = s.user_id and m.role = 'mentor'
        where s.id = $1::uuid and s.user_id = $2::uuid`,
      [submissionId, applicantId],
    );
    expect(state).toMatchObject({ submission_status: "rejected", mentor_status: "revoked" });
  }, BOOT_MS);

  it("approves the same legacy shape once the profile has a verified phone", async () => {
    const { applicantId, submissionId } = await legacyPendingSubmission(true);

    expect(await review(submissionId, "approve")).toBe("SUCCEEDED");
    const [state] = await owner(
      `select s.status as submission_status, m.status as mentor_status, mp.verified_title
         from public.verification_submissions s
         join public.role_memberships m on m.user_id = s.user_id and m.role = 'mentor'
         join public.mentor_profiles mp on mp.user_id = s.user_id
        where s.id = $1::uuid and s.user_id = $2::uuid`,
      [submissionId, applicantId],
    );
    expect(state).toMatchObject({
      submission_status: "approved", mentor_status: "active", verified_title: "BPSC 2026 Mains Qualifier",
    });
  }, BOOT_MS);
});
