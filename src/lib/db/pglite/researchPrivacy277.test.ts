/**
 * ═══════════════════════════════════════════════════════════════════════
 *  277 ON REAL POSTGRES — consent means yes, a researcher sees codes not
 *  people, and every bucket the code uses exists
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  Before/after on the same database: each "pre-277" case puts back the
 *  definition 277 replaced (095's `join_research_study`, 091's policy, no
 *  buckets) and shows the defect, then restores 277's.
 *
 *    1  join_research_study — NULL consent is refused like FALSE; TRUE unchanged
 *    2  research_participation — the researcher's raw read is empty; the
 *       workspace reads codes through research_participants_for_study, with
 *       no user_id; participant, staff and export are unchanged
 *    3  storage.buckets — note-attachments, media, branding exist, private,
 *       and an existing bucket's settings are never overwritten
 */
import { createHash, randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";
import { createPgliteClientFor } from "./client";
import type { Client } from "../repositories/support";
import { v13Repo } from "../repositories/v13";

const service: SessionContext = { role: "service_role", userId: null };
const as = (userId: string): SessionContext => ({ role: "authenticated", userId });
const anon: SessionContext = { role: "anon", userId: null };
const BOOT_MS = 300_000;
const DOMAIN = "research277-test.invalid";
const FLAGS = ["enableResearchStudies", "enableResearchDataExport"];

type Row = Record<string, unknown>;

async function owner(text: string, params: unknown[] = []): Promise<Row[]> {
  const { rows } = await withSession(service, async (sql) => {
    await sql.exec("reset role");
    return sql.query<Row>(text, params);
  });
  return rows;
}

async function asCaller(ctx: SessionContext, text: string, params: unknown[] = []): Promise<Row[]> {
  const { rows } = await withSession(ctx, (sql) => sql.query<Row>(text, params));
  return rows;
}

/** The leading code of a refusal (`CONSENT_REQUIRED`), or SUCCEEDED. */
async function codeOf(p: Promise<unknown>): Promise<string> {
  try { await p; return "SUCCEEDED"; } catch (e) {
    const msg = String((e as { message?: string }).message ?? e);
    return /^([A-Z][A-Z0-9_]{2,})/.exec(msg.trim())?.[1] ?? msg;
  }
}

const migration = (prefix: string): string => {
  const dir = join(process.cwd(), "supabase", "migrations");
  const name = readdirSync(dir).find((f) => f.startsWith(prefix))!;
  return readFileSync(join(dir, name), "utf8");
};

async function person(name: string): Promise<string> {
  const uid = randomUUID();
  await owner(`insert into auth.users (id, raw_user_meta_data) values ($1::uuid, jsonb_build_object('full_name', $2::text))`, [uid, `277 ${name}`]);
  return uid;
}

const expectedCode = (study: string, uid: string) =>
  `P-${createHash("sha256").update(`${study}:${uid}`).digest("hex").slice(0, 10).toUpperCase()}`;

let RESEARCHER = "", P1 = "", P2 = "", OUTSIDER = "", STAFF = "";
let STUDY = "", REQUIRED_STUDY = "", QUESTION = "", REQUIRED_QUESTION = "";
let flagSnapshot: Row[] = [];

async function study(recordingPolicy: string): Promise<{ id: string; question: string }> {
  const [s] = await owner(
    `insert into public.research_studies
       (researcher_id, title, institution_name, purpose, study_mode, eligibility_text, participant_information,
        target_participants, duration_minutes, recording_policy, status)
     values ($1, '277 revision habits', 'Test University', 'How aspirants plan their revision before a state exam.',
             'survey', 'Preparing for BPSC', 'A twenty minute survey; answers are stored against a code, never a name.',
             50, 20, $2, 'recruiting') returning id`,
    [RESEARCHER, recordingPolicy]);
  const [q] = await owner(
    `insert into public.research_screening_questions (study_id, prompt, response_type, required)
     values ($1, 'Which exam are you preparing for?', 'text', true) returning id`, [s!.id]);
  return { id: String(s!.id), question: String(q!.id) };
}

const join277 = (uid: string, studyId: string, answers: Row, consent: boolean | null, recording: boolean | null) =>
  asCaller(as(uid), `select public.join_research_study($1::uuid, $2::jsonb, $3::boolean, $4::boolean) as code`,
    [studyId, JSON.stringify(answers), consent, recording]);

const stored = (studyId: string, uid: string) =>
  owner(`select * from public.research_participation where study_id = $1 and user_id = $2`, [studyId, uid]);

beforeAll(async () => {
  // Every flag the doors read, and every ancestor, on for this file only.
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

  RESEARCHER = await person("researcher");
  P1 = await person("participant one");
  P2 = await person("participant two");
  OUTSIDER = await person("outsider");
  STAFF = await person("verification staff");
  const granter = await person("granter");
  await owner(`insert into public.admin_email_domains (domain, note) values ($1, '277 pglite test') on conflict (domain) do nothing`, [DOMAIN]);
  for (const uid of [granter, STAFF]) {
    await owner(`update public.profiles set email = $2, is_internal = true where id = $1::uuid`, [uid, `${uid.slice(-6)}@${DOMAIN}`]);
  }
  await owner(`insert into public.role_memberships (user_id, role, status, granted_by) values ($1::uuid, 'admin', 'active', $2::uuid)`, [STAFF, granter]);
  await owner(`insert into public.admin_profiles (user_id, granted_by, scopes) values ($1::uuid, $2::uuid, array['verification']::text[])`, [STAFF, granter]);

  ({ id: STUDY, question: QUESTION } = await study("optional"));
  ({ id: REQUIRED_STUDY, question: REQUIRED_QUESTION } = await study("required"));
}, BOOT_MS);

afterAll(async () => {
  for (const f of flagSnapshot) {
    await owner(
      `update public.feature_flags set rollout = $2, learner_enabled = $3, mentor_enabled = $4, anonymous_enabled = $5 where key = $1`,
      [f.key, f.rollout, f.learner_enabled, f.mentor_enabled, f.anonymous_enabled]);
  }
}, BOOT_MS);

/* ── 1. consent ──────────────────────────────────────────────────────── */

describe("277 · 1 join_research_study — consent must be exactly TRUE", () => {
  it("refuses NULL consent with the same CONSENT_REQUIRED a FALSE gets, and stores nothing", async () => {
    const who = await person("null consenter");
    const answers = { [QUESTION]: "BPSC" };
    expect(await codeOf(join277(who, STUDY, answers, null, false))).toBe("CONSENT_REQUIRED");
    expect(await codeOf(join277(who, STUDY, answers, false, false))).toBe("CONSENT_REQUIRED");
    expect(await stored(STUDY, who)).toEqual([]);
  }, BOOT_MS);

  it("refuses NULL recording consent on a 'required' study like FALSE, and accepts TRUE", async () => {
    const who = await person("recording consenter");
    const answers = { [REQUIRED_QUESTION]: "CUET" };
    expect(await codeOf(join277(who, REQUIRED_STUDY, answers, true, null))).toBe("RECORDING_CONSENT_REQUIRED");
    expect(await codeOf(join277(who, REQUIRED_STUDY, answers, true, false))).toBe("RECORDING_CONSENT_REQUIRED");
    expect(await stored(REQUIRED_STUDY, who)).toEqual([]);
    const [row] = await join277(who, REQUIRED_STUDY, answers, true, true);
    expect(row!.code).toBe(expectedCode(REQUIRED_STUDY, who));
    const [p] = await stored(REQUIRED_STUDY, who);
    expect(p!.recording_consented_at).not.toBeNull();
  }, BOOT_MS);

  it("TRUE consent is unchanged: the same participant code, the row, the required-answer check", async () => {
    const who = await person("true consenter");
    expect(await codeOf(join277(who, STUDY, {}, true, false))).toBe("VALIDATION_FAILED");
    const [row] = await join277(who, STUDY, { [QUESTION]: "BPSC" }, true, false);
    expect(row!.code).toBe(expectedCode(STUDY, who));
    const [p] = await stored(STUDY, who);
    expect(p).toMatchObject({ participant_code: expectedCode(STUDY, who), status: "screening", recording_consented_at: null });
    expect(p!.consented_at).not.toBeNull();
    expect(p!.screening_answers).toEqual({ [QUESTION]: "BPSC" });
  }, BOOT_MS);

  it("pre-277 (095's body): NULL consent was accepted and consented_at stored — the defect", async () => {
    const [cur] = await owner(`select pg_get_functiondef('public.join_research_study(uuid,jsonb,boolean,boolean)'::regprocedure) as d`);
    const old = /create or replace function public\.join_research_study[\s\S]*?\$\$;/.exec(migration("095_"))![0];
    const who = await person("pre-277 null consenter");
    await owner(old);
    try {
      const [row] = await join277(who, STUDY, { [QUESTION]: "BPSC" }, null, false);
      expect(row!.code).toBe(expectedCode(STUDY, who));
      const [p] = await stored(STUDY, who);
      expect(p!.consented_at).not.toBeNull();
    } finally {
      await owner(String(cur!.d));
    }
    // and 277's body is back
    expect(await codeOf(join277(await person("after restore"), STUDY, { [QUESTION]: "BPSC" }, null, false))).toBe("CONSENT_REQUIRED");
  }, BOOT_MS);
});

/* ── 2. who reads research_participation ─────────────────────────────── */

describe("277 · 2 a researcher sees codes, never user_id", () => {
  const PROJECTION = ["participant_code", "status", "screening_answers", "recording_consented", "consented_at"];
  let C1 = "", C2 = "";

  beforeAll(async () => {
    C1 = String((await join277(P1, STUDY, { [QUESTION]: "BPSC" }, true, false))[0]!.code);
    C2 = String((await join277(P2, STUDY, { [QUESTION]: "BHU" }, true, true))[0]!.code);
  }, BOOT_MS);

  it("the researcher's raw SELECT of the table returns no rows (and no error)", async () => {
    const rows = await asCaller(as(RESEARCHER), `select * from public.research_participation where study_id = $1`, [STUDY]);
    expect(rows).toEqual([]);
  }, BOOT_MS);

  it("the researcher's projection returns every code, with no user_id anywhere", async () => {
    const rows = await asCaller(as(RESEARCHER), `select * from public.research_participants_for_study($1)`, [STUDY]);
    const codes = rows.map((r) => String(r.participant_code));
    expect(codes).toEqual(expect.arrayContaining([C1, C2]));
    for (const r of rows) expect(Object.keys(r).sort()).toEqual([...PROJECTION].sort());
    const text = JSON.stringify(rows);
    expect(text).not.toContain(P1);
    expect(text).not.toContain(P2);
  }, BOOT_MS);

  it("the workspace repository shows what it showed before: code, status, answers, recording consent", async () => {
    const repo = v13Repo(async () => createPgliteClientFor(as(RESEARCHER)) as unknown as Client);
    const list = await repo.researchParticipants(STUDY);
    const one = list.find((p) => p.participantCode === C1)!;
    const two = list.find((p) => p.participantCode === C2)!;
    expect(one).toMatchObject({ status: "screening", screeningAnswers: { [QUESTION]: "BPSC" }, recordingConsented: false });
    expect(two).toMatchObject({ status: "screening", screeningAnswers: { [QUESTION]: "BHU" }, recordingConsented: true });
    expect(one.consentedAt).toBeTruthy();
    // the decision button still works, and the list reflects it
    await repo.reviewResearchParticipant(STUDY, C1, true);
    expect((await repo.researchParticipants(STUDY)).find((p) => p.participantCode === C1)!.status).toBe("eligible");
  }, BOOT_MS);

  it("a participant still reads their own row (with their own user_id) and nobody else's", async () => {
    const raw = await asCaller(as(P1), `select user_id, participant_code from public.research_participation where study_id = $1`, [STUDY]);
    expect(raw).toEqual([{ user_id: P1, participant_code: C1 }]);
    const viaFn = await asCaller(as(P1), `select participant_code from public.research_participants_for_study($1)`, [STUDY]);
    expect(viaFn).toEqual([{ participant_code: C1 }]);
  }, BOOT_MS);

  it("an outsider and a signed-out caller get nothing, either way", async () => {
    expect(await asCaller(as(OUTSIDER), `select * from public.research_participation where study_id = $1`, [STUDY])).toEqual([]);
    expect(await asCaller(as(OUTSIDER), `select * from public.research_participants_for_study($1)`, [STUDY])).toEqual([]);
    expect(await asCaller(anon, `select * from public.research_participants_for_study($1)`, [STUDY])).toEqual([]);
  }, BOOT_MS);

  it("verification staff are unchanged: the raw table, user_id included", async () => {
    const raw = await asCaller(as(STAFF), `select user_id from public.research_participation where study_id = $1`, [STUDY]);
    expect(raw.map((r) => r.user_id)).toEqual(expect.arrayContaining([P1, P2]));
    const viaFn = await asCaller(as(STAFF), `select participant_code from public.research_participants_for_study($1)`, [STUDY]);
    expect(viaFn.map((r) => r.participant_code)).toEqual(expect.arrayContaining([C1, C2]));
  }, BOOT_MS);

  it("the export is unchanged: the same five columns, and it still writes its audit row", async () => {
    const before = await owner(`select count(*)::int as n from public.audit_log where action = 'research.responses_exported' and entity_id = $1`, [STUDY]);
    const rows = await asCaller(as(RESEARCHER), `select * from public.export_research_responses($1)`, [STUDY]);
    expect(rows.map((r) => r.participant_code)).toEqual(expect.arrayContaining([C1, C2]));
    for (const r of rows) expect(Object.keys(r).sort()).toEqual([...PROJECTION].sort());
    const after = await owner(`select count(*)::int as n from public.audit_log where action = 'research.responses_exported' and entity_id = $1`, [STUDY]);
    expect(Number(after[0]!.n)).toBe(Number(before[0]!.n) + 1);
  }, BOOT_MS);

  it("pre-277 (091's policy): the researcher read every participant's user_id from the table — the defect", async () => {
    const [cur] = await owner(`select qual from pg_policies where tablename = 'research_participation' and policyname = 'research_participant_self'`);
    expect(String(cur!.qual)).not.toContain("researcher_id");
    await owner(`drop policy research_participant_self on public.research_participation`);
    await owner(`create policy research_participant_self on public.research_participation for select using(user_id=auth.uid() or exists(select 1 from public.research_studies s where s.id=study_id and s.researcher_id=auth.uid()) or public.has_scope('verification'))`);
    try {
      const rows = await asCaller(as(RESEARCHER), `select user_id from public.research_participation where study_id = $1`, [STUDY]);
      expect(rows.map((r) => r.user_id)).toEqual(expect.arrayContaining([P1, P2]));
    } finally {
      await owner(`drop policy research_participant_self on public.research_participation`);
      await owner(`create policy research_participant_self on public.research_participation for select using (user_id = auth.uid() or public.has_scope('verification'))`);
    }
    expect(await asCaller(as(RESEARCHER), `select * from public.research_participation where study_id = $1`, [STUDY])).toEqual([]);
  }, BOOT_MS);
});

/* ── 3. buckets ──────────────────────────────────────────────────────── */

describe("277 · 3 every bucket the code uses exists, private", () => {
  const THREE = ["branding", "media", "note-attachments"];
  const bucketInsert = () => /insert into storage\.buckets[\s\S]*?on conflict \(id\) do nothing;/.exec(migration("277_"))![0];
  const buckets = () => owner(
    `select id, public, file_size_limit::bigint::text as size_limit, allowed_mime_types from storage.buckets order by id`);

  it("note-attachments, media and branding exist and are private; 074's two are untouched", async () => {
    const all = await buckets();
    const byId = new Map(all.map((b) => [String(b.id), b]));
    for (const id of THREE) expect(byId.get(id), id).toMatchObject({ public: false, size_limit: "5242880" });
    expect(byId.get("note-attachments")!.allowed_mime_types).toEqual(["application/pdf", "image/jpeg", "image/png"]);
    expect(byId.get("media")!.allowed_mime_types).toEqual(["image/jpeg", "image/png", "image/webp"]);
    expect(byId.get("branding")!.allowed_mime_types).toEqual(["image/svg+xml", "image/png", "image/jpeg", "image/webp"]);
    expect(byId.get("verification-documents")).toMatchObject({ public: false, size_limit: "26214400" });
    expect(byId.get("session-materials")).toMatchObject({ public: false, size_limit: "2147483648" });
  }, BOOT_MS);

  it("pre-277: without the three, 277's statement creates them", async () => {
    await owner(`delete from storage.buckets where id = any($1::text[])`, [THREE]);
    expect((await buckets()).filter((b) => THREE.includes(String(b.id)))).toEqual([]);
    await owner(bucketInsert());
    expect((await buckets()).filter((b) => THREE.includes(String(b.id))).map((b) => [b.id, b.public])).toEqual(
      THREE.map((id) => [id, false]));
  }, BOOT_MS);

  it("a bucket made by hand keeps its own settings — create-if-missing, never overwrite", async () => {
    await owner(`update storage.buckets set public = true, file_size_limit = 1, allowed_mime_types = array['image/gif'] where id = 'media'`);
    try {
      await owner(bucketInsert());
      const media = (await buckets()).find((b) => b.id === "media")!;
      expect(media).toMatchObject({ public: true, size_limit: "1", allowed_mime_types: ["image/gif"] });
    } finally {
      await owner(`update storage.buckets set public = false, file_size_limit = 5242880,
                     allowed_mime_types = array['image/jpeg','image/png','image/webp'] where id = 'media'`);
    }
  }, BOOT_MS);
});
