/**
 * ═══════════════════════════════════════════════════════════════════════
 *  250 — AI OFF MEANS NO AI INFLUENCE, EVEN FROM A WARM CACHE
 * ═══════════════════════════════════════════════════════════════════════
 *  The exact sequence an outside review traced in 239's source:
 *
 *    AI on + Hyper on → an AI concept is stored for the learner's query →
 *    the admin turns AI search OFF, Hyper stays ON → the next search must
 *    carry NO AI-linked result, and nothing new may be stored.
 *
 *  Paired the usual way: the AI link is first shown to WORK (positive half),
 *  so its absence afterwards is the switch, not an empty catalogue. And Hyper
 *  is shown to still answer on its own with AI off — the kill switch removes
 *  the AI's contribution, not the deterministic ranker.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";

const U = {
  MENTOR: "f2500000-0000-4000-8000-000000000001",
  LEARNER: "f2500000-0000-4000-8000-000000000002",
} as const;
const CLASS = "f2500000-0000-4000-8000-0000000000c1";
const QUERY = "zzqq widget metrics";          // shares no word with the class
const CONCEPT = "product analytics";          // what the "AI" suggested

const service: SessionContext = { role: "service_role", userId: null };
const learner: SessionContext = { role: "authenticated", userId: U.LEARNER };

async function rows<T = Record<string, unknown>>(ctx: SessionContext, q: string, params: unknown[] = []): Promise<T[]> {
  return (await withSession(ctx, (sql) => sql.query<T>(q, params))).rows;
}
const setFlag = (key: string, rollout: "all" | "none") =>
  rows(service, `update public.feature_flags set rollout = $2, learner_enabled = case when $2 = 'all' then true else learner_enabled end where key = $1`, [key, rollout]);

type R3 = { entity_id: string; metadata: Record<string, unknown> };
const search = (q: string) =>
  rows<R3>(learner, `select entity_id, metadata from public.recommend_learning_feed_hyper_r3($1, null, null, 30, 0, false, false)`, [q]);
const aiLinked = (rs: R3[]) => rs.filter((r) => String(r.metadata?.conceptLink ?? "").startsWith("AI →"));

beforeAll(async () => {
  await withSession(service, async (sql) => {
    await sql.exec("reset role");
    await sql.exec("alter table public.sessions disable trigger trg_commitment_limits");
    await sql.query("update public.verticals set enabled = true where key = 'tech'");
    for (const [name, uid] of Object.entries(U)) {
      await sql.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1::uuid, $2, jsonb_build_object('full_name', $3::text)) on conflict (id) do nothing`,
        [uid, `${uid.slice(-4)}@t250.test`, `250 ${name}`]);
      await sql.query(`insert into public.profiles (id, full_name, username) values ($1::uuid, $2, $3) on conflict (id) do update set full_name = excluded.full_name`,
        [uid, `250 ${name}`, `t250${name.toLowerCase()}`]);
      await sql.query(`insert into public.role_memberships (user_id, role, status) values ($1::uuid, 'learner', 'active') on conflict (user_id, role) do update set status = 'active'`, [uid]);
    }
    await sql.query(`insert into public.role_memberships (user_id, role, status) values ($1::uuid, 'mentor', 'active') on conflict (user_id, role) do update set status = 'active'`, [U.MENTOR]);
    await sql.query(`insert into public.mentor_profiles (user_id, verified_title, domain, bio) values ($1::uuid, 'Product Analyst', 'tech', 'Product analytics.') on conflict (user_id) do nothing`, [U.MENTOR]);
    await sql.query(`insert into public.mentor_credentials (user_id, domain, verified_title, evidence_class) values ($1::uuid, 'tech', 'Product Analyst', 'document')`, [U.MENTOR]);
    await sql.query(`insert into public.learner_profiles (user_id, primary_vertical_key, area_of_study, current_level) values ($1::uuid, 'tech', 'Data analyst', 2)
                     on conflict (user_id) do update set primary_vertical_key = 'tech'`, [U.LEARNER]);
    await sql.query(
      `insert into public.sessions (id, mentor_id, title, vertical_key, price_paise, mode, language, scheduled_at, duration_minutes, timezone, floor_learners, capacity, status, visibility)
       values ($1::uuid, $2::uuid, 'Product Analytics Interview Clinic', 'tech', 0, 'video', 'en', now() + interval '6 days', 60, 'Asia/Kolkata', 1, 20, 'scheduled', 'public')
       on conflict (id) do nothing`, [CLASS, U.MENTOR]);
    await sql.exec("alter table public.sessions enable trigger trg_commitment_limits");
  });
  await setFlag("enableHyperPersonalRecommendations", "all");
  await setFlag("enableAiUnderstanding", "all");
  await setFlag("enableAiSearchUnderstanding", "all");
}, 240_000);

describe("250: AI off removes the AI's influence, warm cache or not", () => {
  it("with AI on, a stored AI concept brings in a class the words alone do not (the positive half)", async () => {
    const stored = await rows<{ ok: boolean }>(learner, `select public.remember_query_expansion($1, $2::text[], 'test') ok`, [QUERY, [CONCEPT]]);
    expect(stored[0]?.ok).toBe(true);
    const linked = aiLinked(await search(QUERY));
    expect(linked.map((r) => r.entity_id)).toContain(CLASS);
  });

  it("AI search OFF, Hyper still ON: the unexpired AI concept no longer counts", async () => {
    await setFlag("enableAiSearchUnderstanding", "none");
    const cache = await rows<{ n: number }>(service, `select count(*)::int n from public.hyper_query_expansions where user_id = $1::uuid and expires_at > now()`, [U.LEARNER]);
    expect(cache[0]?.n).toBeGreaterThan(0); // the row is still there — ignored, not deleted
    expect(aiLinked(await search(QUERY))).toHaveLength(0);
  });

  it("…and nothing new is stored while it is off", async () => {
    const stored = await rows<{ ok: boolean }>(learner, `select public.remember_query_expansion($1, $2::text[], 'test') ok`, ["another query words", [CONCEPT]]);
    expect(stored[0]?.ok).toBe(false);
  });

  it("the AI MASTER off suppresses it too, through the flag hierarchy", async () => {
    await setFlag("enableAiSearchUnderstanding", "all");
    await setFlag("enableAiUnderstanding", "none");
    expect(aiLinked(await search(QUERY))).toHaveLength(0);
  });

  it("Hyper keeps answering on its own with AI off — the switch removes AI, not the ranker", async () => {
    const plain = await search(CONCEPT);
    expect(plain.map((r) => r.entity_id)).toContain(CLASS);
  });
});
