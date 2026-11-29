import { beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { withSession, type SessionContext } from "./instance";
import { callRpc } from "../mock/rpc";
import { MockStore } from "../mock/store";
import { fromCsv } from "../mock/csv";
import { TABLE_SCHEMAS } from "../mock/store";
import { excerptClean, platformOfUrl, signalUrlOk } from "@/lib/demandSignals/dbRules";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  235 — CAMPAIGN DEMAND SIGNALS, AGAINST REAL POSTGRES
 * ═══════════════════════════════════════════════════════════════════════
 *  · the flag ships off and every signal function fails closed on it;
 *  · RLS: organiser A reads none of pool B's signals, by direct table read
 *    as well as through the functions; a stranger and a signed-out caller
 *    read nothing; nobody can write a table directly;
 *  · every status change is audited with who, when, from and to;
 *  · the bridge's call shape (named arguments, a JS object as jsonb) reaches
 *    the functions intact;
 *  · the SQL validators and their TypeScript twins agree on one case table;
 *  · the mock CSVs hold exactly the vocabulary the migration seeds;
 *  · and the mock driver gives the same answers to the same sequence.
 */

const ORG_A = "72350000-0000-4000-8000-0000000000a1";
const ORG_B = "72350000-0000-4000-8000-0000000000b2";
const STRANGER = "72350000-0000-4000-8000-0000000000c3";
const POOL_A = "82350000-0000-4000-8000-0000000000a1";
const POOL_B = "82350000-0000-4000-8000-0000000000b2";

const service: SessionContext = { role: "service_role", userId: null };
const anon: SessionContext = { role: "anon", userId: null };
const as = (userId: string): SessionContext => ({ role: "authenticated", userId });

type Outcome<T = Record<string, unknown>> = { data?: T; error?: string };
const codeOf = (message: string): string => message.match(/[A-Z_]{6,}/)?.[0] ?? message;

/** The bridge's exact call shape: named arguments, parameters untyped. */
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

async function setFlag(on: boolean): Promise<void> {
  await withSession(service, (sql) =>
    sql.query(
      `update public.feature_flags set rollout = $1, learner_enabled = $2, mentor_enabled = $2, anonymous_enabled = false
        where key = 'enableCampaignDemandSignals'`,
      [on ? "all" : "none", on],
    ),
  );
}

const signal = (n: string, over: Record<string, unknown> = {}) => ({
  platform: "reddit",
  source_url: `https://www.reddit.com/r/probe/comments/${n}/`,
  source_external_id: `t3_${n}`,
  excerpt: "बीपीएससी इंटरव्यू की तैयारी के लिए मेंटर चाहिए",
  language: "hi",
  language_confidence: "high",
  script: "Deva",
  requested_language: null,
  intent: "seeking",
  matched_terms: [{ term: "बीपीएससी", concept: "bpsc", label: "BPSC", relation: "same" }],
  score: 70,
  score_parts: { reasons: ["BPSC ✓"] },
  opt_out: false,
  posted_at: null,
  ...over,
});

beforeAll(async () => {
  await withSession(service, async (sql) => {
    await sql.query("insert into auth.users (id) values ($1), ($2), ($3) on conflict (id) do nothing", [ORG_A, ORG_B, STRANGER]);
    await sql.query(
      `insert into public.profiles (id, full_name) values ($1, '235 organiser A'), ($2, '235 organiser B'), ($3, '235 stranger')
       on conflict (id) do update set full_name = excluded.full_name`,
      [ORG_A, ORG_B, STRANGER],
    );
    await sql.query(
      `insert into public.role_memberships (user_id, role, status) values ($1, 'learner', 'active'), ($2, 'learner', 'active'), ($3, 'learner', 'active')
       on conflict (user_id, role) do update set status = 'active'`,
      [ORG_A, ORG_B, STRANGER],
    );
    await sql.query(
      `insert into public.campaigns (id, originator_id, title, vertical_key, per_learner_paise, viability_paise, expires_at)
       values ($1, $2, '235 pool A', 'bpsc', 0, 0, now() + interval '30 days'), ($3, $4, '235 pool B', 'bpsc', 0, 0, now() + interval '30 days')
       on conflict (id) do nothing`,
      [POOL_A, ORG_A, POOL_B, ORG_B],
    );
  });
}, 300_000);

describe("235 — the flag", () => {
  it("ships off: rollout none, every audience explicitly false, connected", async () => {
    const { rows } = await withSession(service, (sql) =>
      sql.query<Record<string, unknown>>("select * from public.feature_flags where key = 'enableCampaignDemandSignals'"),
    );
    expect(rows[0]).toMatchObject({ rollout: "none", enabled: false, learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_connected: true });
  });
  it("S3 flag-off: every signal function refuses with FEATURE_DISABLED", async () => {
    await setFlag(false);
    expect((await call(as(ORG_A), "demand_signals_board", { p_campaign_id: POOL_A })).error).toBe("FEATURE_DISABLED");
    expect((await call(as(ORG_A), "demand_signal_add", { p_campaign_id: POOL_A, p_signal: signal("off001") })).error).toBe("FEATURE_DISABLED");
    // The vocabulary is configuration and is readable regardless.
    expect((await call<{ concepts: unknown[] }>(as(ORG_A), "demand_vocab_snapshot", {})).data?.concepts.length).toBeGreaterThan(50);
  });
});

describe("235 — RLS, audit and the bridge call shape", () => {
  it("adds through the bridge's call shape, dedupes the same link, and audits", async () => {
    await setFlag(true);
    const first = await call<{ created: boolean; signal: { id: string; seen_count: number } }>(as(ORG_A), "demand_signal_add", { p_campaign_id: POOL_A, p_signal: signal("rls001") });
    expect(first.error).toBeUndefined();
    expect(first.data?.created).toBe(true);
    const again = await call<{ created: boolean; signal: { seen_count: number } }>(as(ORG_A), "demand_signal_add", { p_campaign_id: POOL_A, p_signal: signal("rls001") });
    expect(again.data?.created).toBe(false);
    expect(again.data?.signal.seen_count).toBe(2);
    await call(as(ORG_B), "demand_signal_add", { p_campaign_id: POOL_B, p_signal: signal("rlsb01") });

    const id = first.data!.signal.id;
    const changed = await call<{ status: string }>(as(ORG_A), "demand_signal_set_status", { p_signal_id: id, p_status: "contacted", p_reason: null });
    expect(changed.data?.status).toBe("contacted");
    const { rows } = await withSession(service, (sql) =>
      sql.query<{ action: string; actor_id: string; metadata: Record<string, unknown> }>(
        "select action, actor_id, metadata from public.audit_log where entity_id = $1 order by id",
        [id],
      ),
    );
    expect(rows.map((r) => r.action)).toEqual(["demand_signal.added", "demand_signal.seen_again", "demand_signal.status_changed"]);
    expect(rows[2]).toMatchObject({ actor_id: ORG_A, metadata: { from: "new", to: "contacted" } });
  });

  it("S3-107 organiser A reads none of pool B's signals — directly or through the functions", async () => {
    const direct = await withSession(as(ORG_A), (sql) =>
      sql.query<{ campaign_id: string }>("select campaign_id from public.campaign_demand_signals"),
    );
    expect(direct.rows.every((r) => r.campaign_id === POOL_A)).toBe(true);
    expect(direct.rows.length).toBeGreaterThan(0);
    expect((await call(as(ORG_A), "demand_signals_board", { p_campaign_id: POOL_B })).error).toBe("FORBIDDEN");
    const stranger = await withSession(as(STRANGER), (sql) => sql.query("select 1 from public.campaign_demand_signals"));
    expect(stranger.rows).toHaveLength(0);
  });

  /*
   * ⚠️  THE PGLITE HARNESS RE-GRANTS PRIVILEGES AFTER THE MIGRATIONS (CLAUDE.md),
   *     so here RLS is the only barrier and a direct write matches zero rows
   *     instead of raising. The REVOKES themselves are asserted inside
   *     migration 235, before the re-grant, where they can be seen.
   */
  it("nobody writes a table directly, and a signed-out caller reads nothing", async () => {
    try {
      await withSession(as(ORG_A), (sql) => sql.query("update public.campaign_demand_signals set score = 100"));
    } catch {
      /* refused outright on a real project — either way nothing changes */
    }
    const { rows } = await withSession(service, (sql) =>
      sql.query<{ n: number }>("select count(*)::int as n from public.campaign_demand_signals where score = 100"),
    );
    expect(rows[0]!.n).toBe(0);
    let anonRows = 0;
    try {
      anonRows = (await withSession(anon, (sql) => sql.query("select 1 from public.campaign_demand_signals"))).rows.length;
    } catch {
      anonRows = 0;
    }
    expect(anonRows).toBe(0);
  });

  it("S10-P3 a profile or handle-bearing link is refused by Postgres itself", async () => {
    const r = await call(as(ORG_A), "demand_signal_add", {
      p_campaign_id: POOL_A, p_signal: signal("x", { platform: "x", source_url: "https://x.com/somebody/status/1" }),
    });
    expect(r.error).toBe("VALIDATION_FAILED");
    const e = await call(as(ORG_A), "demand_signal_add", {
      p_campaign_id: POOL_A, p_signal: signal("eml001", { excerpt: "BPSC mentor, mail ravi.k@gmail.com" }),
    });
    expect(e.error).toBe("CONTACT_DETAILS_NOT_ALLOWED");
  });
});

describe("235 — SQL and TypeScript agree", () => {
  const urls = [
    "https://x.com/i/status/123", "https://x.com/somebody/status/123", "https://wa.me/919876543210",
    "https://www.reddit.com/r/BPSC/comments/abc123/", "https://www.reddit.com/user/someone/", "https://bit.ly/x1",
    "https://www.facebook.com/groups/bpsc/posts/123/", "https://www.facebook.com/someone/posts/1",
    "https://www.instagram.com/p/AbCdE123/", "https://www.instagram.com/someone/", "https://forum.example.org/t/1",
    "http://forum.example.org/t/1", "https://www.linkedin.com/feed/update/urn:li:activity:7111111111111111111/",
  ];
  const texts = [
    "बीपीएससी मेंटर चाहिए", "call 9876543210 now", "98765 43210", "mail a@b.co", "see https://x.y", "dm @ravi_k",
    "cutoffs 95 92 88 85 80", "meet @ 5pm", "t.me/somechannel",
  ];
  it("demand_signal_url_ok, demand_signal_platform_of and demand_signal_text_clean match their twins", async () => {
    for (const u of urls) {
      const { rows } = await withSession(service, (sql) =>
        sql.query<{ ok: boolean; platform: string | null }>("select public.demand_signal_url_ok($1) as ok, public.demand_signal_platform_of($1) as platform", [u]),
      );
      expect({ u, ok: rows[0]!.ok }).toEqual({ u, ok: signalUrlOk(u) });
      expect({ u, platform: rows[0]!.platform }).toEqual({ u, platform: platformOfUrl(u) });
    }
    for (const t of texts) {
      const { rows } = await withSession(service, (sql) => sql.query<{ ok: boolean }>("select public.demand_signal_text_clean($1) as ok", [t]));
      expect({ t, ok: rows[0]!.ok }).toEqual({ t, ok: excerptClean(t) });
    }
  });

  it("the mock CSVs hold exactly the vocabulary the migration seeds", async () => {
    for (const table of ["demand_topic_concepts", "demand_topic_terms", "demand_lexicon_terms"] as const) {
      const csv = fromCsv(readFileSync(join(process.cwd(), "mock-data", `${table}.csv`), "utf8"), TABLE_SCHEMAS[table]);
      const key = table === "demand_topic_concepts" ? "key" : "id";
      const { rows } = await withSession(service, (sql) => sql.query<Record<string, unknown>>(`select ${key}::text as k from public.${table}`));
      expect(new Set(csv.map((r) => String(r[key])))).toEqual(new Set(rows.map((r) => String(r.k))));
    }
  });
});

describe("235 — the mock driver answers the same sequence the same way", () => {
  it("flag off → FEATURE_DISABLED; stranger → FORBIDDEN; same link twice → seen again", async () => {
    const store = new MockStore();
    // The vitest mock-data directory can predate the flag; the seed itself is
    // checked by seed.test.ts. Off, exactly as shipped.
    let flag = store.rows("feature_flags").find((f) => f.key === "enableCampaignDemandSignals");
    if (!flag) {
      flag = { key: "enableCampaignDemandSignals", enabled: false, rollout: "none", learner_enabled: false, mentor_enabled: false, anonymous_enabled: false };
      store.rows("feature_flags").push(flag);
    }
    expect(flag).toMatchObject({ rollout: "none", enabled: false });
    store.rows("campaigns").push({
      id: POOL_A, originator_id: ORG_A, title: "235 mock pool", vertical_key: "bpsc", status: "gathering_learners",
      mentor_id: null, expires_at: new Date(Date.now() + 86_400_000).toISOString(), created_at: new Date().toISOString(),
    });
    const rpc = (uid: string | null, name: string, params: Record<string, unknown>) => callRpc(store, name, params, uid);
    const off = await rpc(ORG_A, "demand_signals_board", { p_campaign_id: POOL_A });
    expect(codeOf(off.error?.message ?? "")).toBe("FEATURE_DISABLED");
    Object.assign(flag!, { rollout: "all", enabled: true, learner_enabled: true, mentor_enabled: true });
    store.rows("role_memberships").push({ user_id: ORG_A, role: "learner", status: "active" }, { user_id: STRANGER, role: "learner", status: "active" });
    const first = await rpc(ORG_A, "demand_signal_add", { p_campaign_id: POOL_A, p_signal: signal("mck001") });
    expect((first.data as { created: boolean }).created).toBe(true);
    const again = await rpc(ORG_A, "demand_signal_add", { p_campaign_id: POOL_A, p_signal: signal("mck001") });
    expect((again.data as { created: boolean; signal: { seen_count: number } }).signal.seen_count).toBe(2);
    const stranger = await rpc(STRANGER, "demand_signals_board", { p_campaign_id: POOL_A });
    expect(codeOf(stranger.error?.message ?? "")).toBe("FORBIDDEN");
  });
});
