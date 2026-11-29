/** 301 on real PGlite/Postgres: retention authority, expiry access and queue privacy. */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";

const service: SessionContext = { role: "service_role", userId: null };
const anon: SessionContext = { role: "anon", userId: null };
const as = (userId: string): SessionContext => ({ role: "authenticated", userId });
const BOOT_MS = 300_000;
const tag = randomUUID().replace(/-/g, "").slice(0, 12);
const ADMIN_DOMAIN = "recording-retention301.test.invalid";
type Raw = Record<string, unknown>;
type Attempt<T = Raw> = { value: T[]; error: null } | { value: null; error: string };
type OneAttempt<T = Raw> = { value: T; error: null } | { value: null; error: string };

function json(value: unknown): Raw { return (typeof value === "string" ? JSON.parse(value) : value) as Raw; }

async function owner<T = Raw>(text: string, params: unknown[] = []): Promise<T[]> {
  const { rows } = await withSession(service, async (sql) => {
    await sql.exec("reset role");
    return sql.query<T>(text, params);
  });
  return rows;
}

async function attempt<T = Raw>(ctx: SessionContext, text: string, params: unknown[] = []): Promise<Attempt<T>> {
  try {
    const value = await withSession(ctx, async (sql) => (await sql.query<T>(text, params)).rows);
    return { value, error: null };
  } catch (error) {
    return { value: null, error: String((error as { message?: string }).message ?? error) };
  }
}

async function rpc(ctx: SessionContext, text: string, params: unknown[] = []): Promise<OneAttempt<Raw>> {
  const response = await attempt<Raw>(ctx, text, params);
  return response.error ? { value: null, error: response.error } : { value: json(response.value![0]!.r), error: null };
}

let mentorId = "";
let learnerId = "";
let adminId = "";
let originalDays = 30;
let originalCleanupRollout = "none";
let nextSessionOffsetMinutes = 0;

async function person(label: string): Promise<string> {
  const id = randomUUID();
  await owner(
    `insert into auth.users (id, email, raw_user_meta_data)
     values ($1::uuid, $2, jsonb_build_object('full_name', $3::text))`,
    [id, `retention-301-${label}-${tag}@test.invalid`, `Retention 301 ${label}`],
  );
  return id;
}

async function setRetention(days: number, reason: string): Promise<Raw> {
  const result = await rpc(as(adminId), "select public.admin_set_recording_retention_settings($1::int, $2) as r", [days, reason]);
  expect(result.error).toBeNull();
  return result.value!;
}

async function setRetentionCleanup(enabled: boolean): Promise<void> {
  await owner(
    "update public.feature_flags set rollout = $1 where key = 'enableRecordingStorageRetentionCleanup'",
    [enabled ? "all" : "none"],
  );
}

async function makePublishedRecording(label: string): Promise<{
  sessionId: string; recordingId: string; videoPath: string; captionPath: string;
}> {
  const sessionId = randomUUID();
  // The fixture uses one mentor. Keep each test class in a separate slot so
  // the product's real schedule-conflict guard remains enabled.
  const sessionOffsetMinutes = nextSessionOffsetMinutes;
  nextSessionOffsetMinutes += 120;
  const videoId = randomUUID();
  const captionId = randomUUID();
  const videoPath = `${sessionId}/recordings/${mentorId}/${label}-${tag}.mp4`;
  const captionPath = `${sessionId}/recordings/${mentorId}/${label}-${tag}.vtt`;
  // The product caps a mentor's active sessions. Earlier fixtures are no
  // longer active when the later, independent scenario starts.
  await owner(
    "update public.sessions set status = 'cancelled' where mentor_id = $1::uuid and title like 'Retention 301 %' and status = 'scheduled'",
    [mentorId],
  );
  await owner(
    `insert into public.sessions
       (id, mentor_id, title, vertical_key, price_paise, mode, language, scheduled_at, duration_minutes, timezone, floor_learners, capacity, status)
     values ($1::uuid, $2::uuid, $3, 'general', 0, 'video', 'en', now() + make_interval(days => 2, mins => $4::int), 60, 'Asia/Kolkata', 1, 10, 'scheduled')`,
    [sessionId, mentorId, `Retention 301 ${label}`, sessionOffsetMinutes],
  );
  await owner("insert into public.session_participants (session_id, user_id, seat_status, attended) values ($1::uuid, $2::uuid, 'confirmed', true)", [sessionId, learnerId]);
  await owner(
    `insert into public.session_recording_uploads
       (id, session_id, uploaded_by, purpose, storage_path, content_type, size_bytes, status, uploaded_at)
     values
       ($1::uuid, $2::uuid, $3::uuid, 'recording', $4, 'video/mp4', 1024, 'uploaded', now()),
       ($5::uuid, $2::uuid, $3::uuid, 'captions', $6, 'text/vtt', 128, 'uploaded', now())`,
    [videoId, sessionId, mentorId, videoPath, captionId, captionPath],
  );
  // The old parameter is hostile input. SQL must ignore it and use admin policy.
  const published = await attempt<Raw>(as(mentorId),
    `select public.publish_recording_v2($1::uuid, $2::uuid, 3600, 1,
       jsonb_build_array(jsonb_build_object('uploadId', $3::text, 'languageCode', 'en', 'label', 'English', 'isDefault', true))) as recording_id`,
    [sessionId, videoId, captionId],
  );
  expect(published.error).toBeNull();
  return { sessionId, recordingId: String(published.value![0]!.recording_id), videoPath, captionPath };
}

async function attachPaidGrant(recordingId: string, sessionId: string) {
  const offerId = randomUUID();
  const orderId = randomUUID();
  await owner(
    `insert into public.recording_download_offers
       (id, recording_id, session_id, mentor_id, status, price_paise, license_version, rights_confirmed_at, rights_confirmed_by, submitted_at, reviewed_at, reviewed_by, review_reason)
     values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'approved', 9900, 'Retention 301 personal copy', now(), $4::uuid, now(), now(), $4::uuid, 'Fixture rights check')`,
    [offerId, recordingId, sessionId, mentorId],
  );
  await owner(
    `insert into public.recording_download_orders
       (id, offer_id, recording_id, buyer_id, amount_paise, license_version, status, captured_at)
     values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 9900, 'Retention 301 personal copy', 'captured', now())`,
    [orderId, offerId, recordingId, learnerId],
  );
  await owner("insert into public.recording_download_grants (order_id, recording_id, buyer_id) values ($1::uuid, $2::uuid, $3::uuid)", [orderId, recordingId, learnerId]);
}

beforeAll(async () => {
  const [settings] = await owner<{ retention_days: number }>("select retention_days from public.recording_retention_settings where id = true");
  originalDays = Number(settings?.retention_days ?? 30);
  const [cleanup] = await owner<{ rollout: string }>("select rollout from public.feature_flags where key = 'enableRecordingStorageRetentionCleanup'");
  originalCleanupRollout = String(cleanup?.rollout ?? "none");
  await owner(
    "insert into public.admin_email_domains (domain, note) values ($1, '301 real-PGlite retention administrator') on conflict (domain) do nothing",
    [ADMIN_DOMAIN],
  );
  mentorId = await person("mentor");
  learnerId = await person("learner");
  adminId = await person("platform-admin");
  await owner("update public.profiles set email = $2, is_internal = true where id = $1::uuid", [adminId, `retention-${tag}@${ADMIN_DOMAIN}`]);
  await owner(
    `insert into public.role_memberships (user_id, role, status, granted_by)
     values ($1::uuid, 'mentor', 'active', null), ($2::uuid, 'admin', 'active', $1::uuid)
     on conflict (user_id, role) do update set status = 'active'`,
    [mentorId, adminId],
  );
  await owner(
    `insert into public.admin_profiles (user_id, granted_by, scopes)
     values ($1::uuid, $2::uuid, array['platform']::text[])
     on conflict (user_id) do update set scopes = excluded.scopes`,
    [adminId, mentorId],
  );
}, BOOT_MS);

beforeEach(async () => {
  await setRetentionCleanup(true);
}, BOOT_MS);

afterAll(async () => {
  await owner("update public.recording_retention_settings set retention_days = $1, updated_at = now() where id = true", [originalDays]);
  await owner("update public.feature_flags set rollout = $1 where key = 'enableRecordingStorageRetentionCleanup'", [originalCleanupRollout]);
}, BOOT_MS);

describe("301 — admin-owned hosted recording retention", () => {
  it("requires the separate storage-deletion switch and never queues a legacy recording without a retention snapshot", async () => {
    const recording = await makePublishedRecording("cleanup-guardrail");
    await owner("update public.session_recordings set available_until = now() - interval '1 minute' where id = $1::uuid", [recording.recordingId]);

    await setRetentionCleanup(false);
    const disabled = await attempt<{ queued: number }>(service, "select public.queue_expired_recording_storage_cleanup(10) as queued");
    expect(disabled.error).toBeNull();
    expect(Number(disabled.value![0]!.queued)).toBe(0);
    const [unqueued] = await owner<{ storage_cleanup_queued_at: string | null }>(
      "select storage_cleanup_queued_at from public.session_recordings where id = $1::uuid", [recording.recordingId],
    );
    expect(unqueued!.storage_cleanup_queued_at).toBeNull();
    expect((await attempt<Raw>(service, "select * from public.claim_recording_storage_cleanup(10)")).value).toEqual([]);

    await setRetentionCleanup(true);
    await owner("update public.session_recordings set retention_days_snapshot = null where id = $1::uuid", [recording.recordingId]);
    const legacy = await attempt<{ queued: number }>(service, "select public.queue_expired_recording_storage_cleanup(10) as queued");
    expect(legacy.error).toBeNull();
    expect(Number(legacy.value![0]!.queued)).toBe(0);
    const [legacyUnqueued] = await owner<{ storage_cleanup_queued_at: string | null }>(
      "select storage_cleanup_queued_at from public.session_recordings where id = $1::uuid", [recording.recordingId],
    );
    expect(legacyUnqueued!.storage_cleanup_queued_at).toBeNull();
  }, BOOT_MS);

  it("snapshots the platform policy at publish and leaves historical expiry unchanged", async () => {
    expect(await setRetention(7, "Use one week for this new recording policy")).toMatchObject({ retention_days: 7 });
    const recording = await makePublishedRecording("snapshot");
    const [published] = await owner<{ retention_days_snapshot: number; available_until: string }>(
      "select retention_days_snapshot, available_until from public.session_recordings where id = $1::uuid", [recording.recordingId],
    );
    expect(published).toMatchObject({ retention_days_snapshot: 7 });
    const before = String(published!.available_until);
    const deltaDays = (Date.parse(before) - Date.now()) / 86_400_000;
    expect(deltaDays).toBeGreaterThan(6.95);
    expect(deltaDays).toBeLessThan(7.05);
    expect(await setRetention(30, "Restore the future publication policy")).toMatchObject({ retention_days: 30 });
    const [after] = await owner<{ retention_days_snapshot: number; available_until: string }>(
      "select retention_days_snapshot, available_until from public.session_recordings where id = $1::uuid", [recording.recordingId],
    );
    expect(after).toMatchObject({ retention_days_snapshot: 7 });
    expect(Date.parse(String(after!.available_until))).toBe(Date.parse(before));
    const [audit] = await owner<{ action: string; metadata: Raw }>(
      "select action, metadata from public.audit_log where action = 'recording_retention.settings_updated' order by created_at desc limit 1",
    );
    expect(audit).toMatchObject({ action: "recording_retention.settings_updated" });
    expect(json(audit!.metadata)).toMatchObject({ after_days: 30 });
    // PGlite's harness re-grants EXECUTE to exercise old migration functions,
    // so it cannot prove this migration's revoke. It must still not publish
    // without a managed upload; QA's anon-surface probe verifies the grant.
    const legacy = await attempt(as(mentorId), "select public.publish_recording($1::uuid, 'unsafe/legacy.mp4', 1, 365, null)", [recording.sessionId]);
    expect(legacy.error).toMatch(/UPLOAD_NOT_READY/i);
  }, BOOT_MS);

  it("denies expired playback/download issuance, hides raw cleanup state, and waits for every caption job", async () => {
    await setRetention(7, "Keep the expiry queue fixture deterministic");
    const recording = await makePublishedRecording("expiry");
    await attachPaidGrant(recording.recordingId, recording.sessionId);
    await owner("update public.session_recordings set available_until = now() - interval '1 minute' where id = $1::uuid", [recording.recordingId]);
    const playback = await attempt<Raw>(as(learnerId), "select * from public.recording_for_playback_v2($1::uuid)", [recording.sessionId]);
    expect(playback).toEqual({ value: [], error: null });
    const download = await attempt(service, "select public.recording_download_for_server($1::uuid, $2::uuid)", [recording.recordingId, learnerId]);
    expect(download.error).toMatch(/NOT_FOUND/);

    for (const ctx of [as(learnerId), anon]) {
      // RLS deliberately returns no rows rather than exposing that cleanup
      // work or policy configuration exists. QA separately proves grants.
      expect(await attempt(ctx, "select * from public.recording_storage_cleanup_jobs")).toEqual({ value: [], error: null });
      expect(await attempt(ctx, "select * from public.recording_retention_settings")).toEqual({ value: [], error: null });
      expect((await attempt(ctx, "select public.queue_expired_recording_storage_cleanup(1)")).error).toMatch(/FORBIDDEN/i);
      expect((await attempt(ctx, "select * from public.claim_recording_storage_cleanup(1)")).error).toMatch(/FORBIDDEN/i);
    }

    expect((await attempt(service, "select public.queue_expired_recording_storage_cleanup(500) as queued")).error).toBeNull();
    const claimed = await attempt<Raw>(service, "select * from public.claim_recording_storage_cleanup(100)");
    expect(claimed.error).toBeNull();
    const jobs = claimed.value!.filter((row) => [recording.videoPath, recording.captionPath].includes(String(row.storage_path)));
    expect(jobs).toHaveLength(2);
    expect(jobs.map((job) => job.artifact_kind).sort()).toEqual(["captions", "video"]);
    expect(jobs.every((job) => Object.keys(job).sort().join(",") === "artifact_kind,attempts,job_id,lock_token,storage_path")).toBe(true);
    const video = jobs.find((job) => job.artifact_kind === "video")!;
    const captions = jobs.find((job) => job.artifact_kind === "captions")!;
    // A provider outage gives up the lease for retry; it must not tell the
    // publication that a byte was deleted.
    expect((await attempt(service,
      "select public.finish_recording_storage_cleanup($1::uuid, $2::uuid, false, 'fixture storage outage', 60)",
      [video.job_id, video.lock_token],
    )).error).toBeNull();
    const [retrying] = await owner<{ status: string; attempts: number; last_error: string | null }>(
      "select status, attempts, last_error from public.recording_storage_cleanup_jobs where id = $1::uuid",
      [video.job_id],
    );
    expect(retrying).toMatchObject({ status: "queued", attempts: 1, last_error: "fixture storage outage" });
    const [partlyDeleted] = await owner<{ storage_deleted_at: string | null }>("select storage_deleted_at from public.session_recordings where id = $1::uuid", [recording.recordingId]);
    expect(partlyDeleted!.storage_deleted_at).toBeNull();
    // The worker normally waits for `available_at`; advance only this test
    // fixture so PGlite can prove the next claim uses a fresh lock token.
    await owner("update public.recording_storage_cleanup_jobs set available_at = now() - interval '1 second' where id = $1::uuid", [video.job_id]);
    const retried = await attempt<Raw>(service, "select * from public.claim_recording_storage_cleanup(100)");
    expect(retried.error).toBeNull();
    const retriedVideo = retried.value!.find((job) => String(job.job_id) === String(video.job_id));
    expect(retriedVideo).toMatchObject({ attempts: 2 });
    expect((await attempt(service, "select public.finish_recording_storage_cleanup($1::uuid, $2::uuid, true)", [retriedVideo!.job_id, retriedVideo!.lock_token])).error).toBeNull();
    expect((await attempt(service, "select public.finish_recording_storage_cleanup($1::uuid, $2::uuid, true)", [captions.job_id, captions.lock_token])).error).toBeNull();
    const [deleted] = await owner<{ storage_deleted_at: string | null }>("select storage_deleted_at from public.session_recordings where id = $1::uuid", [recording.recordingId]);
    expect(deleted!.storage_deleted_at).not.toBeNull();
  }, BOOT_MS);

  it("cannot let an old claimed job mark a replacement publication deleted", async () => {
    await setRetention(7, "Use a short snapshot for the replacement fixture");
    const recording = await makePublishedRecording("replacement-old");
    await owner("update public.session_recordings set available_until = now() - interval '1 minute' where id = $1::uuid", [recording.recordingId]);
    await attempt(service, "select public.queue_expired_recording_storage_cleanup(500)");
    const firstClaim = await attempt<Raw>(service, "select * from public.claim_recording_storage_cleanup(100)");
    const oldVideoJob = firstClaim.value!.find((row) => row.storage_path === recording.videoPath)!;
    expect(oldVideoJob).toBeTruthy();

    await setRetention(30, "Use the new policy for this replacement");
    const newVideoId = randomUUID();
    const newCaptionId = randomUUID();
    const newVideoPath = `${recording.sessionId}/recordings/${mentorId}/replacement-new-${tag}.mp4`;
    const newCaptionPath = `${recording.sessionId}/recordings/${mentorId}/replacement-new-${tag}.vtt`;
    await owner(
      `insert into public.session_recording_uploads
         (id, session_id, uploaded_by, purpose, storage_path, content_type, size_bytes, status, uploaded_at)
       values
         ($1::uuid, $2::uuid, $3::uuid, 'recording', $4, 'video/mp4', 2048, 'uploaded', now()),
         ($5::uuid, $2::uuid, $3::uuid, 'captions', $6, 'text/vtt', 256, 'uploaded', now())`,
      [newVideoId, recording.sessionId, mentorId, newVideoPath, newCaptionId, newCaptionPath],
    );
    const replacement = await attempt<Raw>(as(mentorId),
      `select public.publish_recording_v2($1::uuid, $2::uuid, 1800, 1,
       jsonb_build_array(jsonb_build_object('uploadId', $3::text, 'languageCode', 'en', 'label', 'English', 'isDefault', true))) as recording_id`,
      [recording.sessionId, newVideoId, newCaptionId],
    );
    expect(replacement.error).toBeNull();
    expect(String(replacement.value![0]!.recording_id)).toBe(recording.recordingId);
    expect((await attempt(service, "select public.finish_recording_storage_cleanup($1::uuid, $2::uuid, true)", [oldVideoJob.job_id, oldVideoJob.lock_token])).error).toBeNull();
    const [current] = await owner<{ storage_path: string; retention_days_snapshot: number; storage_deleted_at: string | null; available_until: string }>(
      "select storage_path, retention_days_snapshot, storage_deleted_at, available_until from public.session_recordings where id = $1::uuid", [recording.recordingId],
    );
    expect(current).toMatchObject({ storage_path: newVideoPath, retention_days_snapshot: 30, storage_deleted_at: null });
    expect(Date.parse(current!.available_until)).toBeGreaterThan(Date.now());
  }, BOOT_MS);
});
