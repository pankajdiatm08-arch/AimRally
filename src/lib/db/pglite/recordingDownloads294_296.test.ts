/**
 * 294–296 on real PGlite/Postgres: action roles, kill switches and recording
 * webhook routing. Fixtures use fresh UUIDs; global flag state is restored.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";

const service: SessionContext = { role: "service_role", userId: null };
const as = (userId: string): SessionContext => ({ role: "authenticated", userId });
const BOOT_MS = 300_000;
const FLAG_ROOTS = ["enableRecordings", "enableRecordingDownloads", "enablePayments"] as const;
const tag = randomUUID().replace(/-/g, "").slice(0, 12);

type Raw = Record<string, unknown>;
type Outcome = { rows: Raw[]; error: null } | { rows: null; error: string };
type FlagSnapshot = {
  key: string;
  rollout: string;
  learner_enabled: boolean | null;
  mentor_enabled: boolean | null;
  anonymous_enabled: boolean | null;
};

async function owner(text: string, params: unknown[] = []): Promise<Raw[]> {
  const { rows } = await withSession(service, async (sql) => {
    await sql.exec("reset role");
    return sql.query<Raw>(text, params);
  });
  return rows;
}

async function run(ctx: SessionContext, text: string, params: unknown[] = []): Promise<Outcome> {
  try {
    const { rows } = await withSession(ctx, (sql) => sql.query<Raw>(text, params));
    return { rows, error: null };
  } catch (error) {
    return { rows: null, error: String((error as { message?: string }).message ?? error) };
  }
}

const json = (value: unknown): Raw =>
  (typeof value === "string" ? JSON.parse(value) : value) as Raw;

async function rpc(ctx: SessionContext, text: string, params: unknown[] = []) {
  const response = await run(ctx, text, params);
  return { data: response.rows ? json(response.rows[0]!.r) : null, error: response.error };
}

async function count(text: string, params: unknown[] = []): Promise<number> {
  const [row] = await owner(text, params);
  return Number(row!.n);
}

async function dualRolePerson(label: string, activeRole: "learner" | "mentor"): Promise<string> {
  const userId = randomUUID();
  await owner(
    `insert into auth.users (id, email, raw_user_meta_data)
     values ($1::uuid, $2, jsonb_build_object('full_name', $3::text))`,
    [userId, `recording-296-${label}-${tag}@test.invalid`, `Recording 296 ${label}`],
  );
  // The normal auth trigger creates learner state. Add mentor membership too,
  // then deliberately point active_role at the role that does NOT own the
  // action tested below.
  await owner(
    `insert into public.role_memberships (user_id, role, status)
     values ($1::uuid, 'learner', 'active'), ($1::uuid, 'mentor', 'active')
     on conflict (user_id, role) do update set status = 'active'`,
    [userId],
  );
  await owner(
    `update public.profiles set full_name = $2, active_role = $3 where id = $1::uuid`,
    [userId, `Recording 296 ${label}`, activeRole],
  );
  return userId;
}

let flagKeys: string[] = [];
let flagSnapshot: FlagSnapshot[] = [];

async function setAudience(learner: boolean, mentor: boolean) {
  await owner(
    `update public.feature_flags
        set rollout = 'all', learner_enabled = $2, mentor_enabled = $3, anonymous_enabled = false
      where key = any($1::text[])`,
    [flagKeys, learner, mentor],
  );
}

async function setFlag(key: string, rollout: "none" | "all", learner: boolean, mentor: boolean) {
  await owner(
    `update public.feature_flags
        set rollout = $2, learner_enabled = $3, mentor_enabled = $4, anonymous_enabled = false
      where key = $1`,
    [key, rollout, learner, mentor],
  );
}

let mentorId = "";
let buyerId = "";
let parentOffBuyerId = "";
let childOffBuyerId = "";
let recordingId = "";

beforeAll(async () => {
  // Snapshot all ancestors too: a pre-existing parent must not cause an
  // unrelated OFF result, and the test must leave every global flag as found.
  const chain = await owner(
    `with recursive parents as (
       select key, parent_key, 0 as depth
         from public.feature_flags where key = any($1::text[])
       union all
       select f.key, f.parent_key, parents.depth + 1
         from public.feature_flags f join parents on parents.parent_key = f.key
        where parents.parent_key is not null and parents.depth < 10
     ) select distinct key from parents`,
    [FLAG_ROOTS],
  );
  flagKeys = chain.map((row) => String(row.key));
  expect(flagKeys).toEqual(expect.arrayContaining([...FLAG_ROOTS]));
  flagSnapshot = (await owner(
    `select key, rollout, learner_enabled, mentor_enabled, anonymous_enabled
       from public.feature_flags where key = any($1::text[])`,
    [flagKeys],
  )) as FlagSnapshot[];

  mentorId = await dualRolePerson("mentor", "learner");
  buyerId = await dualRolePerson("buyer", "mentor");
  parentOffBuyerId = await dualRolePerson("parent-off", "mentor");
  childOffBuyerId = await dualRolePerson("child-off", "mentor");
  await owner(
    `insert into public.mentor_profiles (user_id, verified_title)
     values ($1::uuid, 'Recording 296 qualified mentor') on conflict (user_id) do nothing`,
    [mentorId],
  );

  const sessionId = randomUUID();
  await owner(
    `insert into public.sessions
       (id, mentor_id, title, vertical_key, price_paise, mode, language,
        scheduled_at, duration_minutes, timezone, floor_learners, capacity, status)
     values ($1::uuid, $2::uuid, 'Recording 296 action role class', 'general', 0, 'video', 'en',
             now() + interval '2 days', 60, 'Asia/Kolkata', 1, 10, 'scheduled')`,
    [sessionId, mentorId],
  );
  await owner(
    `insert into public.session_participants (session_id, user_id, seat_status, attended)
     values ($1::uuid, $2::uuid, 'confirmed', true),
            ($1::uuid, $3::uuid, 'confirmed', true),
            ($1::uuid, $4::uuid, 'confirmed', true)`,
    [sessionId, buyerId, parentOffBuyerId, childOffBuyerId],
  );
  recordingId = randomUUID();
  await owner(
    `insert into public.session_recordings
       (id, session_id, storage_path, duration_seconds, uploaded_by, available_until, visible)
     values ($1::uuid, $2::uuid, $3, 3600, $4::uuid, now() + interval '14 days', true)`,
    [recordingId, sessionId, `recordings/296/${tag}.mp4`, mentorId],
  );
}, BOOT_MS);

afterAll(async () => {
  for (const flag of flagSnapshot) {
    await owner(
      `update public.feature_flags
          set rollout = $2, learner_enabled = $3, mentor_enabled = $4, anonymous_enabled = $5
        where key = $1`,
      [flag.key, flag.rollout, flag.learner_enabled, flag.mentor_enabled, flag.anonymous_enabled],
    );
  }
}, BOOT_MS);

describe("294–296 — recording download action roles and webhook isolation", () => {
  it("uses action roles, blocks new orders while off, and grants only on a matching capture", async () => {
    // Active profile role is learner, but only mentor audiences are enabled.
    await setAudience(false, true);
    const offer = await rpc(
      as(mentorId),
      "select public.submit_recording_download_offer($1::uuid, 9900, true) as r",
      [recordingId],
    );
    expect(offer.error).toBeNull();
    expect(offer.data).toMatchObject({ status: "submitted" });
    const offerId = String(offer.data!.id);
    await owner(
      `update public.recording_download_offers
          set status = 'approved', price_paise = 9900, license_version = 'Personal study 296',
              reviewed_at = now(), reviewed_by = $2::uuid, review_reason = 'Rights review passed'
        where id = $1::uuid`,
      [offerId, mentorId],
    );

    // Active profile role is mentor, but only learner/payment audiences are on.
    await setAudience(true, false);
    const started = await rpc(
      as(buyerId),
      "select public.begin_recording_download_order($1::uuid) as r",
      [recordingId],
    );
    expect(started.error).toBeNull();
    expect(started.data).toMatchObject({ status: "created", amount_paise: 9900 });
    const orderId = String(started.data!.order_id);
    const gatewayOrderId = `order_296_${tag}`;
    const bound = await rpc(
      as(buyerId),
      "select public.bind_recording_download_gateway_order($1::uuid, $2, 'razorpay') as r",
      [orderId, gatewayOrderId],
    );
    expect(bound.error).toBeNull();
    expect(bound.data).toMatchObject({ order_id: orderId, gateway_order_id: gatewayOrderId, gateway: "razorpay" });

    // Parent OFF suppresses the child: no fresh independent order is written.
    await setFlag("enableRecordings", "none", true, false);
    const beforeParentOff = await count(
      "select count(*)::int as n from public.recording_download_orders where buyer_id = $1::uuid",
      [parentOffBuyerId],
    );
    const parentOff = await rpc(
      as(parentOffBuyerId), "select public.begin_recording_download_order($1::uuid) as r", [recordingId],
    );
    expect(parentOff.error).toMatch(/FEATURE_DISABLED/);
    expect(await count(
      "select count(*)::int as n from public.recording_download_orders where buyer_id = $1::uuid",
      [parentOffBuyerId],
    )).toBe(beforeParentOff);

    // Re-enable the parent and stop the child itself: same no-new-order rule.
    await setFlag("enableRecordings", "all", true, false);
    await setFlag("enableRecordingDownloads", "none", true, false);
    const beforeChildOff = await count(
      "select count(*)::int as n from public.recording_download_orders where buyer_id = $1::uuid",
      [childOffBuyerId],
    );
    const childOff = await rpc(
      as(childOffBuyerId), "select public.begin_recording_download_order($1::uuid) as r", [recordingId],
    );
    expect(childOff.error).toMatch(/FEATURE_DISABLED/);
    expect(await count(
      "select count(*)::int as n from public.recording_download_orders where buyer_id = $1::uuid",
      [childOffBuyerId],
    )).toBe(beforeChildOff);

    // 295: a class/unrelated gateway order is not claimed as a download event.
    const eventsBefore = await count("select count(*)::int as n from public.recording_download_gateway_events");
    const unrelated = await rpc(
      service,
      "select public.record_recording_download_gateway_event($1, $2, $3, 'payment.captured', 9900, $4) as r",
      ["razorpay", `evt_296_unrelated_${tag}`, `order_unrelated_${tag}`, `pay_296_unrelated_${tag}`],
    );
    expect(unrelated.error).toBeNull();
    expect(unrelated.data).toMatchObject({ matched: false, duplicate: false, moved_money: false, order_id: null });
    expect(await count("select count(*)::int as n from public.recording_download_gateway_events")).toBe(eventsBefore);

    // Existing checkout can finish securely after the child is stopped; one
    // matching capture grants exactly once, and a retry stays idempotent.
    const captureEventId = `evt_296_capture_${tag}`;
    const captured = await rpc(
      service,
      "select public.record_recording_download_gateway_event($1, $2, $3, 'payment.captured', 9900, $4) as r",
      ["razorpay", captureEventId, gatewayOrderId, `pay_296_capture_${tag}`],
    );
    expect(captured.error).toBeNull();
    expect(captured.data).toMatchObject({ matched: true, duplicate: false, moved_money: true, order_id: orderId });
    expect(await count(
      "select count(*)::int as n from public.recording_download_grants where order_id = $1::uuid", [orderId],
    )).toBe(1);
    const retry = await rpc(
      service,
      "select public.record_recording_download_gateway_event($1, $2, $3, 'payment.captured', 9900, $4) as r",
      ["razorpay", captureEventId, gatewayOrderId, `pay_296_capture_${tag}`],
    );
    expect(retry.error).toBeNull();
    expect(retry.data).toMatchObject({ matched: true, duplicate: true, moved_money: false, order_id: orderId });
    expect(await count(
      "select count(*)::int as n from public.recording_download_grants where order_id = $1::uuid", [orderId],
    )).toBe(1);
  }, BOOT_MS);
});
