import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";

/**
 * Migration 292 against real Postgres.
 *
 * The mock already mirrors this feature, but its private-ledger promise is an
 * RLS and security-definer promise. This test therefore exercises the actual
 * functions and policy boundary: a creator gets only delayed aggregates; no
 * signed-in person gets a row from the raw de-duplication ledger.
 */

const id = (n: number) => `29200000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const CREATOR = id(1);
const LEARNERS = [2, 3, 4, 5, 6, 7].map(id);
const MENTORS = [20, 21, 22, 23, 24].map(id);
const MEMBER = id(40);
const INTERNAL = id(41);
const BLOCKED = id(42);
const CAMPAIGN = id(100);
const LEARNER_TRACK = "zz_creator292_learner";
const MENTOR_TRACK = "zz_creator292_mentor";

const service: SessionContext = { role: "service_role", userId: null };
const as = (userId: string): SessionContext => ({ role: "authenticated", userId });
const BOOT_MS = 300_000;

type FlagState = {
  enabled: boolean;
  rollout: string;
  learner_enabled: boolean;
  mentor_enabled: boolean;
  anonymous_enabled: boolean;
  parent_key: string | null;
};

type ViewRecord = { recorded: boolean; reason: string | null };
type Reach = {
  sampleReady: boolean;
  uniqueViews: number | null;
  viewerKinds: Array<{ key: string; count: number }>;
  segments: Array<{ key: string; label: string; count: number }>;
  updatedAt: string;
};

let originalFlag: FlagState | null = null;

async function owner<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  const { rows } = await withSession(service, async (sql) => {
    await sql.exec("reset role");
    return sql.query<T>(text, params);
  });
  return rows;
}

async function recordAs(userId: string): Promise<ViewRecord> {
  const { rows } = await withSession(as(userId), (sql) =>
    sql.query<{ value: ViewRecord }>(
      "select public.record_campaign_creator_view($1::uuid) as value",
      [CAMPAIGN],
    ));
  return rows[0]!.value;
}

async function reachAs(userId: string): Promise<Reach> {
  const { rows } = await withSession(as(userId), (sql) =>
    sql.query<{ value: Reach }>(
      "select public.campaign_creator_reach($1::uuid) as value",
      [CAMPAIGN],
    ));
  return rows[0]!.value;
}

async function errorCode(action: () => Promise<unknown>): Promise<string> {
  try {
    await action();
    return "SUCCEEDED";
  } catch (error) {
    return String((error as { message?: string }).message ?? error).match(/[A-Z_]{6,}/)?.[0] ?? "UNKNOWN";
  }
}

async function person(userId: string, name: string, track: string): Promise<void> {
  await owner(
    `insert into auth.users (id, email, raw_user_meta_data)
     values ($1::uuid, $2, jsonb_build_object('full_name', $3::text))
     on conflict (id) do nothing`,
    [userId, `${userId.slice(-6)}@creator292.test.invalid`, name],
  );
  // `handle_new_user` makes a profile, active learner role and learner row;
  // repeat the state explicitly so this fixture stays independent of seed
  // details and makes the qualification source obvious.
  await owner(
    `update public.profiles set full_name = $2, is_internal = false where id = $1::uuid`,
    [userId, name],
  );
  await owner(
    `insert into public.role_memberships (user_id, role, status)
     values ($1::uuid, 'learner', 'active')
     on conflict (user_id, role) do update set status = 'active'`,
    [userId],
  );
  await owner(
    `update public.learner_profiles set primary_vertical_key = $2 where user_id = $1::uuid`,
    [userId, track],
  );
}

async function verifiedMentor(userId: string, name: string): Promise<void> {
  await person(userId, name, MENTOR_TRACK);
  await owner(
    `insert into public.role_memberships (user_id, role, status)
     values ($1::uuid, 'mentor', 'active')
     on conflict (user_id, role) do update set status = 'active'`,
    [userId],
  );
  await owner(
    `insert into public.mentor_profiles (user_id, verified_title, domain)
     values ($1::uuid, '292 verified mentor', $2)
     on conflict (user_id) do update set verified_title = excluded.verified_title, domain = excluded.domain`,
    [userId, MENTOR_TRACK],
  );
  await owner(
    `insert into public.mentor_credentials (user_id, domain, verified_title, evidence_class)
     values ($1::uuid, $2, '292 verified mentor', 'document')
     on conflict (user_id, domain) do update set revoked_at = null`,
    [userId, MENTOR_TRACK],
  );
}

async function setFlag(enabled: boolean): Promise<void> {
  await owner(
    `update public.feature_flags
        set enabled = $1,
            rollout = $2,
            learner_enabled = false,
            mentor_enabled = false,
            anonymous_enabled = false,
            parent_key = null
      where key = 'enableCampaignCreatorInsights'`,
    [enabled, enabled ? "all" : "none"],
  );
}

beforeAll(async () => {
  const [flag] = await owner<FlagState>(
    `select enabled, rollout, learner_enabled, mentor_enabled, anonymous_enabled, parent_key
       from public.feature_flags where key = 'enableCampaignCreatorInsights'`,
  );
  if (!flag) throw new Error("292 test: campaign creator insights flag is missing");
  originalFlag = flag;

  await owner(
    `insert into public.verticals (key, label, category, enabled, sort_order, creator_reach_eligible)
     values
       ($1, '292 learner segment', 'exam', true, 992, true),
       ($2, '292 mentor segment', 'exam', true, 993, true)
     on conflict (key) do update
       set enabled = true, creator_reach_eligible = true`,
    [LEARNER_TRACK, MENTOR_TRACK],
  );

  await person(CREATOR, "292 pool creator", LEARNER_TRACK);
  for (const [index, viewer] of LEARNERS.entries()) await person(viewer, `292 learner ${index + 1}`, LEARNER_TRACK);
  for (const [index, viewer] of MENTORS.entries()) await verifiedMentor(viewer, `292 mentor ${index + 1}`);
  await person(MEMBER, "292 existing member", LEARNER_TRACK);
  await person(INTERNAL, "292 internal viewer", LEARNER_TRACK);
  await person(BLOCKED, "292 blocked viewer", LEARNER_TRACK);

  await owner(
    `insert into public.campaigns
       (id, originator_id, title, description, vertical_key, per_learner_paise, viability_paise,
        floor_learners, status, expires_at, visibility, origin)
     values
       ($1::uuid, $2::uuid, '292 private campaign reach', 'Privacy-proof fixture.', $3,
        10000, 500000, 50, 'gathering_learners', now() + interval '30 days', 'public', 'learner')
     on conflict (id) do nothing`,
    [CAMPAIGN, CREATOR, LEARNER_TRACK],
  );
  await owner(
    `insert into public.campaign_members (campaign_id, user_id)
     values ($1::uuid, $2::uuid) on conflict do nothing`,
    [CAMPAIGN, MEMBER],
  );
  await owner("update public.profiles set is_internal = true where id = $1::uuid", [INTERNAL]);
  await owner(
    `insert into public.user_blocks (blocker_id, blocked_id, reason)
     values ($1::uuid, $2::uuid, '292 fixture') on conflict do nothing`,
    [CREATOR, BLOCKED],
  );
}, BOOT_MS);

afterAll(async () => {
  if (!originalFlag) return;
  await owner(
    `update public.feature_flags
        set enabled = $1,
            rollout = $2,
            learner_enabled = $3,
            mentor_enabled = $4,
            anonymous_enabled = $5,
            parent_key = $6
      where key = 'enableCampaignCreatorInsights'`,
    [
      originalFlag.enabled,
      originalFlag.rollout,
      originalFlag.learner_enabled,
      originalFlag.mentor_enabled,
      originalFlag.anonymous_enabled,
      originalFlag.parent_key,
    ],
  );
});

describe("292 — campaign creator reach against real Postgres", () => {
  it("ships OFF and neither writes a raw row nor releases a creator aggregate", async () => {
    await setFlag(false);
    expect(await recordAs(LEARNERS[0]!)).toEqual({ recorded: false, reason: "disabled" });
    expect(await errorCode(() => reachAs(CREATOR))).toBe("FEATURE_DISABLED");
    const [raw] = await owner<{ count: number }>(
      "select count(*)::int as count from public.campaign_creator_view_events where campaign_id = $1::uuid",
      [CAMPAIGN],
    );
    expect(raw?.count).toBe(0);
  }, BOOT_MS);

  it("records only qualified signed-in outsiders once per day and ignores role overrides", async () => {
    await setFlag(true);

    expect(await recordAs(LEARNERS[0]!)).toEqual({ recorded: true, reason: null });
    expect(await recordAs(LEARNERS[0]!)).toEqual({ recorded: false, reason: "duplicate" });
    for (const viewer of LEARNERS.slice(1)) expect(await recordAs(viewer)).toEqual({ recorded: true, reason: null });
    for (const viewer of MENTORS) expect(await recordAs(viewer)).toEqual({ recorded: true, reason: null });

    // The flag's audience columns remain false above. `rollout=all` is the
    // intentional authority: otherwise one marketplace fact differs by the
    // active role of the viewer or creator.
    const [raw] = await owner<{ count: number }>(
      "select count(*)::int as count from public.campaign_creator_view_events where campaign_id = $1::uuid",
      [CAMPAIGN],
    );
    expect(raw?.count).toBe(11);
  }, BOOT_MS);

  it("rejects organisers, members, internal staff and blocked people before any raw row is written", async () => {
    expect(await recordAs(CREATOR)).toEqual({ recorded: false, reason: "organiser" });
    expect(await recordAs(MEMBER)).toEqual({ recorded: false, reason: "already_committed" });
    expect(await recordAs(INTERNAL)).toEqual({ recorded: false, reason: "internal" });
    expect(await recordAs(BLOCKED)).toEqual({ recorded: false, reason: "blocked" });

    const [raw] = await owner<{ count: number }>(
      "select count(*)::int as count from public.campaign_creator_view_events where campaign_id = $1::uuid",
      [CAMPAIGN],
    );
    expect(raw?.count).toBe(11);
  }, BOOT_MS);

  it("keeps immediate events delayed, hides raw rows, and makes the aggregate creator-only", async () => {
    expect(await reachAs(CREATOR)).toMatchObject({
      sampleReady: false,
      uniqueViews: null,
      viewerKinds: [],
      segments: [],
    });
    expect(await errorCode(() => reachAs(LEARNERS[0]!))).toBe("FORBIDDEN");

    // The events exist (service can prove that) but no authenticated caller
    // can select the opaque viewer ledger directly, including the creator.
    const directCreator = await withSession(as(CREATOR), (sql) => sql.query(
      "select viewer_id, viewer_kind, viewer_segment, created_at from public.campaign_creator_view_events where campaign_id = $1::uuid",
      [CAMPAIGN],
    ));
    const directViewer = await withSession(as(LEARNERS[0]!), (sql) => sql.query(
      "select viewer_id from public.campaign_creator_view_events where campaign_id = $1::uuid",
      [CAMPAIGN],
    ));
    expect(directCreator.rows).toEqual([]);
    expect(directViewer.rows).toEqual([]);
  }, BOOT_MS);

  it("releases only rounded delayed aggregates and rechecks a viewer who became a member", async () => {
    // One of the six learner opens becomes a member after opening. The raw
    // row remains for its short retention period, but the aggregate must no
    // longer treat that person as marketplace audience.
    await owner(
      `insert into public.campaign_members (campaign_id, user_id)
       values ($1::uuid, $2::uuid) on conflict do nothing`,
      [CAMPAIGN, LEARNERS[5]!],
    );
    await owner(
      `update public.campaign_creator_view_events
          set created_at = now() - interval '16 minutes'
        where campaign_id = $1::uuid`,
      [CAMPAIGN],
    );

    const reach = await reachAs(CREATOR);
    expect(Object.keys(reach).sort()).toEqual(["sampleReady", "segments", "uniqueViews", "updatedAt", "viewerKinds"]);
    expect(reach).toMatchObject({
      sampleReady: true,
      uniqueViews: 10,
      viewerKinds: [
        { key: "learner", count: 5 },
        { key: "verified_mentor", count: 5 },
      ],
      segments: [
        { key: `learner:${LEARNER_TRACK}`, label: "Preparing for 292 learner segment", count: 5 },
        { key: `verified_mentor:${MENTOR_TRACK}`, label: "Verified 292 mentor segment mentor", count: 5 },
      ],
    });
    expect(reach.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:(?:00|15|30|45):00Z$/);
    expect(JSON.stringify(reach)).not.toContain(LEARNERS[0]!);
    expect(JSON.stringify(reach)).not.toContain("292 learner 1");

    const [raw] = await owner<{ count: number }>(
      "select count(*)::int as count from public.campaign_creator_view_events where campaign_id = $1::uuid",
      [CAMPAIGN],
    );
    expect(raw?.count).toBe(11);
  }, BOOT_MS);
});
