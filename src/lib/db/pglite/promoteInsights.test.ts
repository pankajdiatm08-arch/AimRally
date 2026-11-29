import { beforeAll, describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";
import { callRpc } from "../mock/rpc";
import { MockStore } from "../mock/store";
import { promoteRepo } from "../repositories/promote";
import { demandSignalsRepo } from "../repositories/demandSignals";
import type { Client } from "../repositories/support";
import { compileVocabulary } from "@/lib/demandSignals/vocabularyModel";
import { EXPECTED_246, fixture246, id246 } from "@/lib/promote/insights/fixture246.testkit";
import { buildInsights } from "@/lib/promote/insights/service";
import type { PromoteInsights, RankedPlace } from "@/lib/promote/insights/types";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  246 — PROMOTE INSIGHTS, AGAINST REAL POSTGRES
 * ═══════════════════════════════════════════════════════════════════════
 *  The shared scenario (`fixture246.testkit.ts`) — one pool, seven places, a
 *  sibling pool for history, and the people who arrived through them — run
 *  through the real repository and the real `buildInsights`, for the owner's
 *  S3 cases:
 *
 *    #30 a Telegram place is assessed on topics, language and activity
 *    #32 a YouTube place gets a fit score with its reasons
 *    #34 a place with no recent activity loses points and ranks lower
 *    #35 a targeted 20,000-member group beats a generic 1,000,000 one
 *    #37 a place whose rules forbid links is marked unsuitable, sorts last
 *    #38 healthy conversions on similar pools boost a place, capped
 *    #94 every joiner's touch path is kept, not only the last touch
 *    #95 the better-converting place ranks higher on a new similar pool
 *    #115 a credited joiner's payment shows per place, in paise
 *    #116 attendance is counted per place
 *    #117 completion (a certificate) is counted per place
 *    #118 a refund is not a healthy conversion — here or in history
 *    #119 repeat buyers are counted, their value withheld below 3 people
 *    #120 partner supply: applied, verified, accepted — per place
 *
 *  Plus the gates, the staff write path (audited, idempotent, validated),
 *  RLS on the new tables, and the mock giving the same answers.
 */

const TRACK = "zz_insights246";
const NOW = Date.now();
const F = fixture246({ track: TRACK, organiser: id246("0000", 1), now: NOW });
const { U, P, POOL, S_POOL, S_OTHER, ref } = F;
const PLACES = F.places;
const TG_PLACE = PLACES.find((p) => p.id === P.TG) ?? (() => { throw new Error("246 test: the Telegram place is missing from the fixture"); })();
const PEOPLE: [string, string][] = [[U.ORG, "246 organiser"], ...F.people];
const DAY = 86_400_000;

const service: SessionContext = { role: "service_role", userId: null };
const anon: SessionContext = { role: "anon", userId: null };
const as = (userId: string): SessionContext => ({ role: "authenticated", userId });
const BOOT_MS = 300_000;

let ADMIN = "";

type Outcome<T = Record<string, unknown>> = { data?: T; error?: string };
const codeOf = (message: string): string => message.match(/[A-Z_]{6,}/)?.[0] ?? message;

async function call<T = Record<string, unknown>>(ctx: SessionContext, fn: string, args: Record<string, unknown>): Promise<Outcome<T>> {
  const keys = Object.keys(args);
  const list = keys.map((k, i) => `${k} => $${i + 1}`).join(", ");
  try {
    const { rows } = await withSession(ctx, (sql) =>
      sql.query<{ r: T }>(`select * from public.${fn}(${list}) as r`, keys.map((k) => args[k])),
    );
    return { data: rows[0]?.r };
  } catch (e) {
    return { error: codeOf(String((e as Error).message)) };
  }
}

/** The repositories, on real Postgres: `.rpc()` through the bridge's own call shape. */
function clientAs(ctx: SessionContext): () => Promise<Client> {
  const client = {
    async rpc(fn: string, args: Record<string, unknown>) {
      const out = await call(ctx, fn, args);
      return out.error ? { data: null, error: { message: out.error } } : { data: out.data ?? null, error: null };
    },
  };
  return async () => client as unknown as Client;
}

const q = (text: string, params: unknown[] = []) => withSession(service, (sql) => sql.query(text, params));

async function setFlags(promote: boolean, insights: boolean): Promise<void> {
  for (const [key, on] of [["enablePromoteChannels", promote], ["enablePromoteInsights", insights]] as const) {
    await q(
      `update public.feature_flags
          set rollout = $2, learner_enabled = $3, mentor_enabled = $3, anonymous_enabled = $3, updated_at = now()
        where key = $1`,
      [key, on ? "all" : "none", on],
    );
  }
}

beforeAll(async () => {
  await q(
    `insert into public.verticals (key, label, category, enabled, sort_order) values ($1, '246 insights track', 'exam', true, 992)
     on conflict (key) do nothing`,
    [TRACK],
  );
  for (const [uid, name] of PEOPLE) {
    await q("insert into auth.users (id) values ($1) on conflict (id) do nothing", [uid]);
    await q("insert into public.profiles (id, full_name) values ($1, $2) on conflict (id) do update set full_name = excluded.full_name", [uid, name]);
    await q(
      `insert into public.role_memberships (user_id, role, status) values ($1, 'learner', 'active')
       on conflict (user_id, role) do update set status = 'active'`,
      [uid],
    );
  }
  await q(
    `insert into public.role_memberships (user_id, role, status) values ($1, 'mentor', 'active')
     on conflict (user_id, role) do update set status = 'active'`,
    [U.PARTNER],
  );
  await q("insert into public.mentor_profiles (user_id, verified_title) values ($1, '246 test qualifier') on conflict (user_id) do nothing", [U.PARTNER]);
  await q(
    "insert into public.mentor_credentials (user_id, domain, verified_title, evidence_class) values ($1, $2, '246 test qualifier', 'document')",
    [U.PARTNER, TRACK],
  );
  for (const c of [F.pool, F.sibling]) {
    await q(
      `insert into public.campaigns (id, originator_id, title, description, vertical_key, per_learner_paise, viability_paise, expires_at, status, mentor_id)
       values ($1, $2, $3, $4, $5, $6, $7, now() + interval '30 days', $8, $9) on conflict (id) do nothing`,
      [c.id, c.originator_id, c.title, c.description, c.vertical_key, c.per_learner_paise, c.viability_paise, c.status, c.mentor_id],
    );
  }
  // The pool's class is sold while it is still ahead — Postgres refuses an
  // order for a finished class (SESSION_CLOSED) — and finished afterwards.
  await q(
    `insert into public.sessions (id, mentor_id, title, vertical_key, price_paise, mode, language, scheduled_at, duration_minutes,
                                  timezone, floor_learners, capacity, status, visibility, completed_at, campaign_id)
     values ($1, $3, 'BPSC Mains answer writing (pool class)', $4, 9900, 'video', 'hi', now() + interval '1 day', 60,
             'Asia/Kolkata', 1, 50, 'scheduled', 'public', null, $5),
            ($2, $3, 'BPSC Mains essay clinic', $4, 49900, 'video', 'hi', now() + interval '5 days', 60,
             'Asia/Kolkata', 1, 50, 'scheduled', 'public', null, null)`,
    [S_POOL, S_OTHER, U.PARTNER, TRACK, POOL],
  );
  for (const p of PLACES) {
    await q(
      `insert into public.promotion_channels (id, name, kind, url, vertical_tags, languages, join_mode, sort_weight, approved_at)
       values ($1, $2, $3, $4, array[$5], $6::text[], 'open', 100, now())`,
      [p.id, p.name, p.kind, p.url, TRACK, p.languages],
    );
  }
  for (const v of F.visits) {
    await q("insert into public.promotion_visits (campaign_id, channel_ref, visitor_id, visited_at) values ($1, $2, $3, $4)", [v.campaign, v.ref, v.visitor, v.at]);
  }
  for (const m of F.members) {
    await q("insert into public.campaign_members (campaign_id, user_id, joined_at) values ($1, $2, $3)", [m.campaign, m.user, m.at]);
  }
  for (const o of F.orders) {
    await q(
      `insert into public.payment_orders (id, campaign_id, session_id, learner_id, payer_user_id, mentor_id, amount_paise,
                                          platform_fee_paise, mentor_amount_paise, status, refunded_paise, paid_at)
       values ($1, $2, $3, $4, $4, $5, $6, 0, $6, $7, $8, $9)`,
      [o.id, o.campaign, o.session, o.learner, U.PARTNER, o.amount, o.status, o.refunded, o.paidAt],
    );
  }
  await q(
    `insert into public.session_participants (session_id, user_id, seat_status, attended) values
       ($1, $2, 'confirmed', true), ($1, $3, 'confirmed', false)`,
    [S_POOL, U.L1, U.L4],
  );
  await q("insert into public.live_attendance (session_id, user_id, seconds_present) values ($1, $2, 3000)", [S_POOL, U.L2]);
  // The real lifecycle (015): scheduled → live → completed.
  await q("update public.sessions set status = 'live', scheduled_at = now() - interval '5 days' where id = $1", [S_POOL]);
  await q(
    "update public.sessions set status = 'completed', completed_at = now() - interval '5 days' + interval '60 minutes' where id = $1",
    [S_POOL],
  );
  await q(
    `insert into public.certificates (session_id, learner_id, code, learner_name, session_title, mentor_name, mentor_title,
                                      vertical_key, session_date, duration_minutes)
     values ($1, $2, 'ZZ246CERT01', '246 learner one', 'BPSC Mains answer writing (pool class)', '246 partner',
             '246 test qualifier', $3, now() - interval '5 days', 60)`,
    [S_POOL, U.L1, TRACK],
  );
  for (const s of F.submissions) {
    await q(
      `insert into public.verification_submissions (id, user_id, claimed_title, exam, stage, vertical_key, service_status, status, created_at)
       values ($1, $2, '246 applicant qualifier', 'BPSC', 'Final', $3, 'student', $4, $5)`,
      [s.id, s.user, TRACK, s.status, s.at],
    );
  }
  const { rows } = await q(
    `select p.id from public.profiles p
       join public.role_memberships m on m.user_id = p.id and m.role = 'admin' and m.status = 'active'
      where p.is_internal = true and public.has_scope(p.id, 'platform')
      order by p.id limit 1`,
  );
  ADMIN = String((rows[0] as { id?: string } | undefined)?.id ?? "");
  if (!ADMIN) throw new Error("246 test: the pglite boot bootstrapped no platform admin");

  // The facts, through the staff write path itself.
  for (const p of PLACES) {
    const saved = await call(as(ADMIN), "promote_admin_save_place_facts", F.factsArgs(p));
    if (saved.error) throw new Error(`246 test: could not save facts for ${p.name}: ${saved.error}`);
  }
}, BOOT_MS);

async function insightsFor(ctx: SessionContext): Promise<PromoteInsights> {
  const raw = await promoteRepo(clientAs(ctx)).insights(POOL);
  const vocab = compileVocabulary(await demandSignalsRepo(clientAs(service)).vocabulary());
  return buildInsights(raw, vocab, [], Date.now());
}

const placeOf = (i: PromoteInsights, placeId: string): RankedPlace => {
  const found = i.ranked.find((r) => r.place.id === placeId);
  if (!found) throw new Error(`no ranked place ${placeId}`);
  return found;
};
const codes = (r: RankedPlace) => r.fit.reasons.map((x) => x.code);
const funnelOf = (i: PromoteInsights, placeId: string) => {
  const row = i.funnel.find((f) => f.ref === ref(placeId));
  if (!row) throw new Error(`no funnel row for ${placeId}`);
  return row;
};

describe("246 — gates", () => {
  it("ships off; both flags are needed; signed out, a stranger and an unknown pool are refused", async () => {
    const { rows } = await q(
      "select rollout, enabled, learner_enabled, mentor_enabled, anonymous_enabled, is_connected, parent_key from public.feature_flags where key = 'enablePromoteInsights'",
    );
    expect(rows).toEqual([{ rollout: "none", enabled: false, learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_connected: true, parent_key: "enablePromoteChannels" }]);

    expect(await call(as(U.ORG), "promote_insights", { p_campaign_id: POOL })).toEqual({ error: "FEATURE_DISABLED" });
    await setFlags(true, false);
    expect(await call(as(U.ORG), "promote_insights", { p_campaign_id: POOL })).toEqual({ error: "FEATURE_DISABLED" });
    await setFlags(false, true);
    expect(await call(as(U.ORG), "promote_insights", { p_campaign_id: POOL })).toEqual({ error: "FEATURE_DISABLED" });

    await setFlags(true, true);
    expect(await call(anon, "promote_insights", { p_campaign_id: POOL })).toEqual({ error: "UNAUTHENTICATED" });
    expect(await call(as(U.STRANGER), "promote_insights", { p_campaign_id: POOL })).toEqual({ error: "FORBIDDEN" });
    expect(await call(as(U.ORG), "promote_insights", { p_campaign_id: id246("1111", 99) })).toEqual({ error: "NOT_FOUND" });
    expect((await call(as(U.ORG), "promote_insights", { p_campaign_id: POOL })).error).toBeUndefined();
    // The accepted partner is an organiser too (228's rule).
    expect((await call(as(U.PARTNER), "promote_insights", { p_campaign_id: POOL })).error).toBeUndefined();
  }, BOOT_MS);
});

describe("246 — how well each place fits (S3 #30 #32 #34 #35 #37 #38 #95)", () => {
  it("reads the pool's concepts from its own words", async () => {
    await setFlags(true, true);
    const i = await insightsFor(as(U.ORG));
    expect(i.concepts.map((c) => c.key)).toEqual(expect.arrayContaining(["bpsc", "mains", "answer_writing"]));
    expect(i.concepts.some((c) => c.key === "study_group")).toBe(false);
    expect(i.language).toBe("hi");
    expect(i.ranked).toHaveLength(PLACES.length);
  }, BOOT_MS);

  it("#30 a Telegram place is assessed on topics, language and activity, each explained", async () => {
    const tg = placeOf(await insightsFor(as(U.ORG)), P.TG);
    expect(tg.place.kind).toBe("telegram");
    expect(codes(tg)).toEqual(expect.arrayContaining(["track", "topic", "language", "fresh", "size", "links_allowed"]));
    expect(tg.fit.reasons.find((r) => r.code === "fresh")?.text).toBe("Last active 5 days ago");
    expect(tg.fit.reasons.find((r) => r.code === "topic")?.text).toMatch(/\(3 of its 3\)$/);
    expect(tg.fit.parts.language).toBe(15);
  }, BOOT_MS);

  it("#32 a YouTube place gets a 0–100 fit score with its reasons", async () => {
    const yt = placeOf(await insightsFor(as(U.ORG)), P.YT);
    expect(yt.place.kind).toBe("youtube");
    expect(Number.isInteger(yt.fit.score)).toBe(true);
    expect(yt.fit.score).toBeGreaterThan(0);
    expect(yt.fit.score).toBeLessThanOrEqual(100);
    const sum = yt.fit.parts.track + yt.fit.parts.topic + yt.fit.parts.language + yt.fit.parts.size + yt.fit.parts.history + yt.fit.parts.freshness;
    expect(yt.fit.score).toBe(Math.max(0, Math.min(100, sum)));
    expect(yt.fit.reasons.reduce((n, r) => n + r.points, 0)).toBe(sum);
  }, BOOT_MS);

  it("#34 a place with no activity for 200 days loses 25 points and ranks below fresh places", async () => {
    const i = await insightsFor(as(U.ORG));
    const dead = placeOf(i, P.DEAD);
    const twin = placeOf(i, P.NOLINK); // the same topics, language and size band, but fresh
    expect(dead.fit.reasons.find((r) => r.code === "stale")).toMatchObject({ points: -25 });
    expect(dead.fit.parts.freshness).toBe(-25);
    expect(twin.fit.score - dead.fit.score).toBe(25);
    expect(dead.rank).toBeGreaterThan(placeOf(i, P.TWIN_A).rank);
    expect(dead.rank).toBeGreaterThan(placeOf(i, P.TWIN_B).rank);
  }, BOOT_MS);

  it("#35 a targeted 20,000-member group beats a generic 1,000,000-member one", async () => {
    const i = await insightsFor(as(U.ORG));
    const tg = placeOf(i, P.TG);
    const big = placeOf(i, P.BIG);
    expect(tg.place.memberCount).toBe(20_000);
    expect(big.place.memberCount).toBe(1_000_000);
    expect(tg.rank).toBeLessThan(big.rank);
    expect(tg.fit.parts.topic).toBeGreaterThan(big.fit.parts.topic);
    expect(big.fit.parts.size).toBeGreaterThan(tg.fit.parts.size);
  }, BOOT_MS);

  it("#37 a place whose rules forbid links is unsuitable for a linked share and sorts last", async () => {
    const i = await insightsFor(as(U.ORG));
    const nolink = placeOf(i, P.NOLINK);
    expect(nolink.fit.unsuitable).toBe(true);
    expect(codes(nolink)).toContain("links_forbidden");
    expect(nolink.rank).toBe(PLACES.length);
    expect(i.ranked.filter((r) => r.fit.unsuitable).map((r) => r.place.id)).toEqual([P.NOLINK]);
  }, BOOT_MS);

  it("#38 / #95 / #118 healthy conversions on a similar pool boost a place; refunded ones do not", async () => {
    const i = await insightsFor(as(U.ORG));
    const a = placeOf(i, P.TWIN_A);
    const b = placeOf(i, P.TWIN_B);
    expect(a.place.history).toEqual({ pools: 1, visits: 20, healthy: 4 });
    expect(b.place.history).toEqual({ pools: 1, visits: 20, healthy: 0 });
    expect(a.fit.parts.history).toBe(10);
    expect(b.fit.parts.history).toBe(0);
    expect(b.fit.reasons.find((r) => r.code === "history")?.text).toBe("On similar pools, 0 of 20 visits became paying learners who kept their place");
    // Otherwise identical, so the history boost is the whole difference.
    expect(a.fit.score - b.fit.score).toBe(10);
    expect(a.rank).toBeLessThan(b.rank);
  }, BOOT_MS);
});

describe("246 — what each place delivered (S3 #94 #115–#120)", () => {
  it("#115 #116 #117 #118 the Telegram place's funnel, from visit to completion", async () => {
    const tg = funnelOf(await insightsFor(as(U.ORG)), P.TG);
    expect(tg).toMatchObject({ name: "BPSC Mains Telegram (Hindi)", ...EXPECTED_246.tg });
  }, BOOT_MS);

  it("#94 every touch path is kept, and the place that only assisted is credited as an assist", async () => {
    const i = await insightsFor(as(U.ORG));
    expect(i.paths).toEqual([
      { path: [ref(P.TG)], credited: ref(P.TG), joiners: 2 },
      { path: [ref(P.YT), ref(P.TG)], credited: ref(P.TG), joiners: 1 },
      { path: [ref(P.BIG)], credited: ref(P.BIG), joiners: 1 },
      { path: [ref(P.YT)], credited: ref(P.YT), joiners: 1 },
    ]);
    expect(funnelOf(i, P.YT)).toMatchObject(EXPECTED_246.yt);
    expect(funnelOf(i, P.BIG)).toMatchObject(EXPECTED_246.big);
  }, BOOT_MS);

  it("#119 a repeat buyer is counted; the organiser does not see one person's spending, staff do", async () => {
    const org = funnelOf(await insightsFor(as(U.ORG)), P.TG);
    expect(org).toMatchObject({ repeatBuyers: 1, repeatValuePaise: null, repeatValueWithheld: true });
    const staff = funnelOf(await insightsFor(as(ADMIN)), P.TG);
    expect(staff).toMatchObject({ repeatBuyers: 1, repeatValuePaise: EXPECTED_246.repeatValuePaise, repeatValueWithheld: false });
  }, BOOT_MS);

  it("#120 partner supply per place: applied, verified, and the partner who accepted", async () => {
    const i = await insightsFor(as(U.ORG));
    expect(funnelOf(i, P.TG)).toMatchObject({ partnersApplied: 1, partnersApproved: 1, partnerAccepted: false });
    expect(funnelOf(i, P.YT)).toMatchObject({ partnersApplied: 1, partnersApproved: 0, partnerAccepted: true });
    expect(i.totals).toMatchObject(EXPECTED_246.totals);
  }, BOOT_MS);

  it("nobody is named: no person id appears anywhere in the organiser's payload", async () => {
    const raw = JSON.stringify((await call(as(U.ORG), "promote_insights", { p_campaign_id: POOL })).data);
    for (const [uid] of PEOPLE) {
      if (uid === U.ORG) continue;
      expect(raw.includes(uid), uid).toBe(false);
    }
  }, BOOT_MS);
});

describe("246 — staff keep the facts", () => {
  it("platform scope only; a save is audited; the same save again records nothing", async () => {
    const tg = TG_PLACE;
    expect((await call(as(U.ORG), "promote_admin_save_place_facts", F.factsArgs(tg))).error).toBe("FORBIDDEN");
    expect((await call(as(U.ORG), "promote_admin_place_facts", {})).error).toBe("FORBIDDEN");

    const before = await q("select count(*)::int as n from public.audit_log where action = 'promotion.place_facts_saved' and entity_id = $1", [P.TG]);
    const changed = await call(as(ADMIN), "promote_admin_save_place_facts", F.factsArgs(tg, { p_member_count: 21_000, p_reason: "246 test: count grew" }));
    expect(changed.data).toMatchObject({ saved: true, unchanged: false });
    const again = await call(as(ADMIN), "promote_admin_save_place_facts", F.factsArgs(tg, { p_member_count: 21_000, p_reason: "246 test: same again" }));
    expect(again.data).toMatchObject({ saved: false, unchanged: true });
    const after = await q(
      `select count(*)::int as n,
              (array_agg(actor_id order by id desc))[1] as actor,
              (array_agg(reason order by id desc))[1] as reason,
              (array_agg(metadata order by id desc))[1] as metadata
         from public.audit_log where action = 'promotion.place_facts_saved' and entity_id = $1`,
      [P.TG],
    );
    const a = after.rows[0] as { n: number; actor: string; reason: string; metadata: { before: { member_count: number }; after: { member_count: number } } };
    const b = before.rows[0] as { n: number };
    expect(a.n - b.n).toBe(1);
    expect(a.actor).toBe(ADMIN);
    expect(a.reason).toBe("246 test: count grew");
    expect(a.metadata.before.member_count).toBe(20_000);
    expect(a.metadata.after.member_count).toBe(21_000);
    // Put it back for the other tests' numbers.
    expect((await call(as(ADMIN), "promote_admin_save_place_facts", F.factsArgs(tg, { p_reason: "246 test: restore" }))).error).toBeUndefined();
  }, BOOT_MS);

  it("refuses what is not a fact: unknown or generic topics, negative counts, future dates, no reason, no place", async () => {
    const tg = TG_PLACE;
    const refuse = async (over: Record<string, unknown>) => (await call(as(ADMIN), "promote_admin_save_place_facts", F.factsArgs(tg, over))).error;
    expect(await refuse({ p_topics: ["zz_not_a_topic"] })).toBe("VALIDATION_FAILED");
    expect(await refuse({ p_topics: ["study_group"] })).toBe("VALIDATION_FAILED");
    expect(await refuse({ p_member_count: -1 })).toBe("VALIDATION_FAILED");
    expect(await refuse({ p_last_activity_at: new Date(NOW + 5 * DAY).toISOString() })).toBe("VALIDATION_FAILED");
    expect(await refuse({ p_activity_note: "x".repeat(301) })).toBe("VALIDATION_FAILED");
    expect(await refuse({ p_topics: Array.from({ length: 21 }, (_, n) => `zz_topic_${n}`) })).toBe("VALIDATION_FAILED");
    expect(await refuse({ p_reason: "  " })).toBe("REASON_REQUIRED");
    expect(await refuse({ p_channel_id: id246("3333", 99) })).toBe("NOT_FOUND");
    // Spelling differences in a key are not a different topic.
    expect((await call(as(ADMIN), "promote_admin_save_place_facts", F.factsArgs(tg, { p_topics: [" BPSC", "mains ", "Answer_Writing"], p_reason: "246 test: case" }))).data)
      .toMatchObject({ unchanged: true });
  }, BOOT_MS);

  it("lists approved places with their facts, and only concepts a place can be about", async () => {
    const list = await promoteRepo(clientAs(as(ADMIN))).adminPlaceFacts();
    const tg = list.places.find((p) => p.id === P.TG);
    expect(tg).toMatchObject({ linksAllowed: true, memberCount: 20_000, topics: ["answer_writing", "bpsc", "mains"] });
    expect(list.concepts.length).toBeGreaterThan(30);
    expect(list.concepts.some((c) => c.kind === "generic")).toBe(false);
  }, BOOT_MS);

  it("the new tables answer nobody directly — RLS on and no policy, so every row is invisible", async () => {
    // ⚠️  PGlite's harness re-grants privileges after the migrations, so the
    //     `revoke` cannot be seen here (it is checked on the QA project, by
    //     `qa:behaviour`). What this proves is the layer under it: rows exist,
    //     and RLS with no policy still returns none of them.
    for (const table of ["promotion_place_facts", "promotion_place_topics", "promotion_insight_settings"]) {
      const total = await q(`select count(*)::int as n from public.${table}`);
      expect((total.rows[0] as { n: number }).n, `${table} has rows`).toBeGreaterThan(0);
      for (const ctx of [as(U.ORG), anon]) {
        const seen = await withSession(ctx, (sql) => sql.query<{ n: number }>(`select count(*)::int as n from public.${table}`))
          .then((r) => r.rows[0]?.n ?? 0, () => 0);
        expect(seen, `${table} as ${ctx.role}`).toBe(0);
      }
    }
  }, BOOT_MS);
});

describe("246 — mock and Postgres agree", () => {
  it("the same fixture gives the same insights on both drivers, for the organiser, staff and a stranger", async () => {
    await setFlags(true, true);
    const mock = new MockStore(false, true);
    mock.rows("verticals").push({ key: TRACK, label: "246 insights track", category: "exam", enabled: true, sort_order: 992, config: {} });
    for (const [uid, name] of [[U.ORG, "246 organiser"], [ADMIN, "Staff"]] as const) {
      mock.rows("profiles").push({ id: uid, full_name: name, preferred_language: "en", active_role: null });
      mock.rows("role_memberships").push({ user_id: uid, role: "learner", status: "active" });
    }
    mock.rows("role_memberships").push({ user_id: ADMIN, role: "admin", status: "active" });
    mock.rows("admin_profiles").push({ user_id: ADMIN, scopes: ["verification", "finance", "safety", "platform"] });
    for (const key of ["enablePromoteChannels", "enablePromoteInsights"]) {
      const flags = mock.rows("feature_flags");
      const on = { key, enabled: true, rollout: "all", learner_enabled: true, mentor_enabled: true, anonymous_enabled: true, parent_key: null };
      const existing = flags.find((f) => f.key === key);
      if (existing) Object.assign(existing, on);
      else flags.push(on);
    }
    // 235's vocabulary, exactly as Postgres holds it.
    const concepts = await q("select key, label, kind, families, implies, verticals, active from public.demand_topic_concepts");
    mock.rows("demand_topic_concepts").length = 0;
    mock.rows("demand_topic_concepts").push(...(concepts.rows as Record<string, unknown>[]));

    F.intoMock(mock);
    for (const p of PLACES) {
      const out = await callRpc(mock, "promote_admin_save_place_facts", F.factsArgs(p), ADMIN);
      expect(out.error ?? null, p.name).toBeNull();
    }

    // Instants compare as instants: Postgres prints +00:00, the mock Z.
    const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
    const normalise = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(normalise);
      if (value && typeof value === "object") {
        return Object.fromEntries(
          Object.entries(value as Record<string, unknown>)
            .filter(([k]) => k !== "generated_at")
            .map(([k, v]) => [k, normalise(v)]),
        );
      }
      return typeof value === "string" && iso.test(value) ? new Date(value).toISOString() : value;
    };
    for (const who of [U.ORG, ADMIN, U.STRANGER]) {
      const pg = await call(as(who), "promote_insights", { p_campaign_id: POOL });
      const raw = await callRpc(mock, "promote_insights", { p_campaign_id: POOL }, who);
      const mk: Outcome = raw.error ? { error: codeOf(raw.error.message) } : { data: raw.data as Record<string, unknown> };
      expect(normalise(mk), who).toEqual(normalise(pg));
    }
  }, BOOT_MS);
});
