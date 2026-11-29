import { beforeAll, describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";
import { callRpc } from "../mock/rpc";
import { MockStore } from "../mock/store";
import { URL_CASES } from "@/lib/promote/urlCases";
import { isHttpsUrl } from "@/lib/promote/urls";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  228 — PROMOTE, AGAINST REAL POSTGRES
 * ═══════════════════════════════════════════════════════════════════════
 *  · the flag ships off, and every organiser function fails closed on it;
 *  · RLS: organiser A can neither read nor write pool B's progress, and
 *    nobody reads another person's own channels — by direct table access,
 *    not only through the RPCs;
 *  · a non-https address is refused by the RPC AND by the CHECK constraint;
 *  · a pending suggestion is invisible to every other organiser until a
 *    platform admin approves it; approve, reject, edit and switch-off are
 *    each audited, naming the admin;
 *  · a status upsert is idempotent — one row, one first timestamp;
 *  · visits are recorded, the organiser's own are not, a later join is
 *    attributed — reading campaign_members, never writing it;
 *  · the bridge's own call shape (named arguments, JS arrays and objects as
 *    untyped parameters) reaches these functions intact;
 *  · the URL rule answers the shared case table exactly as TypeScript does;
 *  · and the mock driver gives the same answers to the same sequence.
 *
 *  Each test file boots its own PGlite, so flipping the flag here reaches no
 *  other file. Every fixture lives on two private tracks so nothing a
 *  migration or another test creates can appear in these lists.
 */

const TRACK = "zz_promote_main";
const PARITY_TRACK = "zz_promote_parity";

const ORG_A = "72280000-0000-4000-8000-0000000000a1";
const ORG_B = "72280000-0000-4000-8000-0000000000b2";
const VISITOR = "72280000-0000-4000-8000-0000000000c3";
const PARTNER = "72280000-0000-4000-8000-0000000000d4";
// The parity sequence has its own people, so nothing earlier tests wrote
// (suggestions, channels) can appear on one driver and not the other.
const P_ORG_A = "72280000-0000-4000-8000-0000000000e1";
const P_ORG_B = "72280000-0000-4000-8000-0000000000e2";
const P_VISITOR = "72280000-0000-4000-8000-0000000000e3";

const POOL_A = "82280000-0000-4000-8000-0000000000a1";
const POOL_B = "82280000-0000-4000-8000-0000000000b2";
const POOL_P = "82280000-0000-4000-8000-0000000000d4";
const PAR_A = "82280000-0000-4000-8000-0000000000f1";
const PAR_B = "82280000-0000-4000-8000-0000000000f2";

const service: SessionContext = { role: "service_role", userId: null };
const anon: SessionContext = { role: "anon", userId: null };
const as = (userId: string): SessionContext => ({ role: "authenticated", userId });

const BOOT_MS = 300_000;

let ADMIN = "";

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
      `update public.feature_flags
          set rollout = $1, learner_enabled = $2, mentor_enabled = $2, anonymous_enabled = $2, updated_at = now()
        where key = 'enablePromoteChannels'`,
      [on ? "all" : "none", on],
    ),
  );
}

const staffArgs = (name: string, url: string, track: string, languages: string[], over: Record<string, unknown> = {}) => ({
  p_id: null,
  p_name: name,
  p_kind: "forum",
  p_url: url,
  p_vertical_tags: [track],
  p_languages: languages,
  p_join_mode: "request",
  p_join_instructions: "Ask the moderators first.",
  p_posting_notes: "One post a week.",
  p_post_templates: { en: "{{title}} — {{price}} — {{url}}", hi: "HI {{title}} {{url}}" },
  p_is_active: true,
  p_sort_weight: 100,
  p_reason: "seeding the 228 test",
  ...over,
});

const names = (board: Record<string, unknown> | undefined) =>
  ((board?.channels ?? []) as Record<string, unknown>[]).map((c) => String(c.name));

async function auditFor(entityId: string): Promise<{ action: string; actor_id: string | null; reason: string | null; metadata: Record<string, unknown> }[]> {
  const { rows } = await withSession(service, (sql) =>
    sql.query<{ action: string; actor_id: string | null; reason: string | null; metadata: Record<string, unknown> }>(
      `select action, actor_id, reason, metadata from public.audit_log
        where entity_type = 'promotion_channel' and entity_id = $1 order by id`,
      [entityId],
    ),
  );
  return rows;
}

beforeAll(async () => {
  await withSession(service, async (sql) => {
    await sql.query(
      `insert into public.verticals (key, label, category, enabled, sort_order)
       values ($1, '228 main track', 'exam', true, 990), ($2, '228 parity track', 'exam', true, 991)
       on conflict (key) do nothing`,
      [TRACK, PARITY_TRACK],
    );
    await sql.query(
      "insert into auth.users (id) values ($1), ($2), ($3), ($4), ($5), ($6), ($7) on conflict (id) do nothing",
      [ORG_A, ORG_B, VISITOR, PARTNER, P_ORG_A, P_ORG_B, P_VISITOR],
    );
    await sql.query(
      `insert into public.profiles (id, full_name) values ($1, '228 organiser A'), ($2, '228 organiser B'),
         ($3, '228 visitor'), ($4, '228 partner'), ($5, '228 parity organiser A'), ($6, '228 parity organiser B'),
         ($7, '228 parity visitor')
       on conflict (id) do update set full_name = excluded.full_name`,
      [ORG_A, ORG_B, VISITOR, PARTNER, P_ORG_A, P_ORG_B, P_VISITOR],
    );
    await sql.query(
      `insert into public.role_memberships (user_id, role, status) values
         ($1, 'learner', 'active'), ($2, 'learner', 'active'), ($3, 'learner', 'active'), ($4, 'mentor', 'active'),
         ($5, 'learner', 'active'), ($6, 'learner', 'active'), ($7, 'learner', 'active')
       on conflict (user_id, role) do update set status = 'active'`,
      [ORG_A, ORG_B, VISITOR, PARTNER, P_ORG_A, P_ORG_B, P_VISITOR],
    );
    await sql.query(
      `insert into public.campaigns (id, originator_id, title, vertical_key, per_learner_paise, viability_paise, expires_at)
       values ($1, $2, '228 pool A', $5, 9900, 99000, now() + interval '30 days'),
              ($3, $4, '228 pool B', $5, 0, 0, now() + interval '30 days'),
              ($6, $8, '228 parity pool A', $7, 0, 0, now() + interval '30 days'),
              ($9, $10, '228 parity pool B', $7, 0, 0, now() + interval '30 days')
       on conflict (id) do nothing`,
      [POOL_A, ORG_A, POOL_B, ORG_B, TRACK, PAR_A, PARITY_TRACK, P_ORG_A, PAR_B, P_ORG_B],
    );
    // A partner counts as an organiser only once the pool is theirs.
    await sql.query(
      `insert into public.campaigns
         (id, originator_id, title, vertical_key, per_learner_paise, viability_paise, expires_at, status, mentor_id)
       values ($1, $2, '228 pool with a partner', $3, 0, 0, now() + interval '30 days', 'mentor_accepted', $4)
       on conflict (id) do nothing`,
      [POOL_P, ORG_A, TRACK, PARTNER],
    );
    const { rows } = await sql.query<{ id: string }>(
      `select p.id from public.profiles p
         join public.role_memberships m on m.user_id = p.id and m.role = 'admin' and m.status = 'active'
        where p.is_internal = true and public.has_scope(p.id, 'platform')
        order by p.id limit 1`,
    );
    ADMIN = rows[0]?.id ?? "";
  });
  if (!ADMIN) throw new Error("228 test: the pglite boot bootstrapped no platform admin");
}, BOOT_MS);

describe("228 — the flag ships off and the organiser surface fails closed", () => {
  it("rollout is 'none' with every audience explicitly off, and nothing organiser-facing runs", async () => {
    const { rows } = await withSession(service, (sql) =>
      sql.query<{ rollout: string; enabled: boolean; learner_enabled: boolean | null; mentor_enabled: boolean | null; anonymous_enabled: boolean | null; is_connected: boolean }>(
        "select rollout, enabled, learner_enabled, mentor_enabled, anonymous_enabled, is_connected from public.feature_flags where key = 'enablePromoteChannels'",
      ),
    );
    expect(rows).toEqual([{ rollout: "none", enabled: false, learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_connected: true }]);

    expect(await call(as(ORG_A), "promote_board", { p_campaign_id: POOL_A, p_all_languages: false })).toEqual({ error: "FEATURE_DISABLED" });
    expect(await call(as(ORG_A), "promote_set_language", { p_campaign_id: POOL_A, p_language: "hi" })).toEqual({ error: "FEATURE_DISABLED" });
    expect(await call(anon, "promote_record_visit", { p_campaign_id: POOL_A, p_channel_ref: `ch_${POOL_A}` })).toEqual({ error: "FEATURE_DISABLED" });
    // The staff catalog is not gated: it is built before organisers are switched on.
    const list = await call<{ channels: unknown[] }>(as(ADMIN), "promote_admin_list_channels", {});
    expect(list.error).toBeUndefined();
  }, BOOT_MS);
});

describe("228 — the URL rule is one rule", () => {
  it("promote_url_ok answers the shared case table exactly as the TypeScript does", async () => {
    for (const [url, expected] of URL_CASES) {
      const { rows } = await withSession(service, (sql) =>
        sql.query<{ ok: boolean }>("select public.promote_url_ok($1) as ok", [url]),
      );
      expect(rows[0]?.ok, url).toBe(expected);
      expect(isHttpsUrl(url), url).toBe(expected);
    }
  }, BOOT_MS);

  it("A6: a non-https address is refused by the function AND by the CHECK constraint", async () => {
    await setFlag(true);
    expect(await call(as(ORG_A), "promote_add_my_channel", {
      p_label: "Plain web", p_url: "http://plain.example.org/x", p_kind: "website", p_vertical_tags: [], p_languages: [],
    })).toEqual({ error: "INSECURE_URL" });
    expect((await call(as(ADMIN), "promote_admin_save_channel", staffArgs("Plain place", "http://plain.example.org/y", TRACK, []))).error)
      .toBe("INSECURE_URL");

    // Past every function: the table itself refuses it.
    await expect(withSession(service, (sql) =>
      sql.query(
        "insert into public.promotion_my_channels (owner_id, label, url, kind) values ($1, 'Direct', 'http://direct.example.org', 'website')",
        [ORG_A],
      ),
    )).rejects.toThrow(/check constraint|violates/i);
    await expect(withSession(service, (sql) =>
      sql.query(
        `insert into public.promotion_channels (name, kind, url, vertical_tags, approved_at)
         values ('Direct place', 'forum', 'http://direct.example.org', array[$1], now())`,
        [TRACK],
      ),
    )).rejects.toThrow(/check constraint|violates/i);
  }, BOOT_MS);
});

describe("228 — staff curate, organisers see only what is listed", () => {
  it("A1 / A2 / A5: create (bridge-shaped arrays and objects), hide when inactive, reflect an edit — each audited", async () => {
    await setFlag(true);
    const created = await call<Record<string, unknown>>(as(ADMIN), "promote_admin_save_channel",
      staffArgs("228 English place", "https://forum.example.org/228-english", TRACK, ["en"]));
    expect(created.error).toBeUndefined();
    expect(created.data).toMatchObject({ state: "approved", is_active: true, languages: ["en"], vertical_tags: [TRACK], origin: "staff" });
    expect((created.data?.post_templates as Record<string, string>).hi).toBe("HI {{title}} {{url}}");
    const id = String(created.data?.id);

    expect(names((await call(as(ORG_A), "promote_board", { p_campaign_id: POOL_A, p_all_languages: false })).data)).toContain("228 English place");

    const off = await call(as(ADMIN), "promote_admin_set_active", { p_id: id, p_active: false, p_reason: "Went private" });
    expect(off.data).toMatchObject({ is_active: false });
    expect(names((await call(as(ORG_A), "promote_board", { p_campaign_id: POOL_A, p_all_languages: true })).data)).not.toContain("228 English place");
    await call(as(ADMIN), "promote_admin_set_active", { p_id: id, p_active: true, p_reason: "Public again" });

    await call(as(ORG_A), "promote_set_language", { p_campaign_id: POOL_A, p_language: "hi" });
    expect(names((await call(as(ORG_A), "promote_board", { p_campaign_id: POOL_A, p_all_languages: false })).data)).not.toContain("228 English place");
    const edited = await call(as(ADMIN), "promote_admin_save_channel",
      staffArgs("228 English place", "https://forum.example.org/228-english", TRACK, ["en", "hi"], { p_id: id, p_reason: "Takes Hindi too" }));
    expect(edited.data).toMatchObject({ languages: ["en", "hi"] });
    expect(names((await call(as(ORG_A), "promote_board", { p_campaign_id: POOL_A, p_all_languages: false })).data)).toContain("228 English place");

    const audit = await auditFor(id);
    expect(audit.map((a) => a.action)).toEqual([
      "promotion.channel_created", "promotion.channel_disabled", "promotion.channel_enabled", "promotion.channel_edited",
    ]);
    expect(audit.every((a) => a.actor_id === ADMIN)).toBe(true);
    expect(audit[1]?.reason).toBe("Went private");
    expect(audit[3]?.metadata.changed).toEqual(["languages"]);
  }, BOOT_MS);

  it("refuses the staff functions to an organiser, and writes nothing", async () => {
    await setFlag(true);
    expect((await call(as(ORG_A), "promote_admin_list_channels", { p_state: "pending" })).error).toBe("FORBIDDEN");
    expect((await call(as(ORG_A), "promote_admin_save_channel",
      staffArgs("Sneaky place", "https://sneaky.example.org/x", TRACK, []))).error).toBe("FORBIDDEN");
    const { rows } = await withSession(service, (sql) =>
      sql.query<{ n: number }>("select count(*)::int as n from public.promotion_channels where name = 'Sneaky place'"),
    );
    expect(rows[0]?.n).toBe(0);
  }, BOOT_MS);
});

describe("228 — RLS: each organiser sees their own pool and their own channels only", () => {
  it("organiser A can neither read nor write pool B's progress, directly or through the functions", async () => {
    await setFlag(true);
    const place = await call<Record<string, unknown>>(as(ADMIN), "promote_admin_save_channel",
      staffArgs("228 shared place", "https://forum.example.org/228-shared", TRACK, []));
    const ref = `ch_${String(place.data?.id)}`;

    expect((await call(as(ORG_B), "promote_set_status", { p_campaign_id: POOL_B, p_channel_ref: ref, p_status: "posted" })).data)
      .toMatchObject({ status: "posted", created: true });
    expect(await call(as(ORG_A), "promote_set_status", { p_campaign_id: POOL_B, p_channel_ref: ref, p_status: "declined" }))
      .toEqual({ error: "FORBIDDEN" });
    expect(await call(as(ORG_A), "promote_board", { p_campaign_id: POOL_B, p_all_languages: false })).toEqual({ error: "FORBIDDEN" });

    const seen = await withSession(as(ORG_A), (sql) =>
      sql.query<{ n: number }>("select count(*)::int as n from public.promotion_progress where campaign_id = $1", [POOL_B]),
    );
    expect(seen.rows[0]?.n).toBe(0);
    const updated = await withSession(as(ORG_A), (sql) =>
      sql.query("update public.promotion_progress set status = 'declined' where campaign_id = $1", [POOL_B]),
    );
    expect(updated.affectedRows ?? 0).toBe(0);
    await expect(withSession(as(ORG_A), (sql) =>
      sql.query(
        "insert into public.promotion_progress (campaign_id, channel_id, channel_ref, status, posted_at) values ($1, $2, $3, 'posted', now())",
        [POOL_B, String(place.data?.id), ref],
      ),
    )).rejects.toThrow(/row-level security|permission denied/i);

    // B still reads B's own, unchanged.
    const own = await withSession(as(ORG_B), (sql) =>
      sql.query<{ status: string }>("select status from public.promotion_progress where campaign_id = $1", [POOL_B]),
    );
    expect(own.rows).toEqual([{ status: "posted" }]);

    // Visits are counts for organisers; the rows are for platform staff only.
    await call(as(VISITOR), "promote_record_visit", { p_campaign_id: POOL_B, p_channel_ref: ref });
    const asOrganiser = await withSession(as(ORG_B), (sql) =>
      sql.query<{ n: number }>("select count(*)::int as n from public.promotion_visits where campaign_id = $1", [POOL_B]),
    );
    expect(asOrganiser.rows[0]?.n).toBe(0);
    const asStaff = await withSession(as(ADMIN), (sql) =>
      sql.query<{ n: number }>("select count(*)::int as n from public.promotion_visits where campaign_id = $1", [POOL_B]),
    );
    expect(asStaff.rows[0]?.n).toBe(1);
  }, BOOT_MS);

  it("F26 / F29: nobody reads, edits or removes another person's own channels", async () => {
    await setFlag(true);
    const mine = await call<Record<string, unknown>>(as(ORG_B), "promote_add_my_channel", {
      p_label: "B's college group", p_url: "https://t.me/b_college_group", p_kind: "telegram", p_vertical_tags: [TRACK], p_languages: ["hi"],
    });
    expect(mine.data).toMatchObject({ label: "B's college group", languages: ["hi"] });
    const id = String(mine.data?.id);

    const read = await withSession(as(ORG_A), (sql) =>
      sql.query<{ n: number }>("select count(*)::int as n from public.promotion_my_channels where owner_id = $1", [ORG_B]),
    );
    expect(read.rows[0]?.n).toBe(0);
    const staffRead = await withSession(as(ADMIN), (sql) =>
      sql.query<{ n: number }>("select count(*)::int as n from public.promotion_my_channels where owner_id = $1", [ORG_B]),
    );
    expect(staffRead.rows[0]?.n, "private means private: no staff branch either").toBe(0);
    const deleted = await withSession(as(ORG_A), (sql) =>
      sql.query("delete from public.promotion_my_channels where id = $1", [id]),
    );
    expect(deleted.affectedRows ?? 0).toBe(0);
    expect(await call(as(ORG_A), "promote_remove_my_channel", { p_id: id })).toEqual({ error: "NOT_FOUND" });
    expect(await call(as(ORG_A), "promote_set_status", { p_campaign_id: POOL_A, p_channel_ref: `my_${id}`, p_status: "posted" }))
      .toEqual({ error: "NOT_FOUND" });

    const boardA = (await call(as(ORG_A), "promote_board", { p_campaign_id: POOL_A, p_all_languages: true })).data;
    expect(boardA?.my_channels).toEqual([]);
    const boardB = (await call(as(ORG_B), "promote_board", { p_campaign_id: POOL_B, p_all_languages: true })).data;
    expect((boardB?.my_channels as Record<string, unknown>[]).map((c) => c.label)).toEqual(["B's college group"]);

    expect(await call(as(ORG_B), "promote_remove_my_channel", { p_id: id })).toMatchObject({ data: { removed: true } });
  }, BOOT_MS);

  it("the accepted partner organises the pool too, and a stranger does not", async () => {
    await setFlag(true);
    const board = await call<Record<string, unknown>>(as(PARTNER), "promote_board", { p_campaign_id: POOL_P, p_all_languages: false });
    expect(board.data).toMatchObject({ can_manage: true, role: "partner" });
    expect(await call(as(PARTNER), "promote_board", { p_campaign_id: POOL_A, p_all_languages: false })).toEqual({ error: "FORBIDDEN" });
    expect(await call(as(VISITOR), "promote_board", { p_campaign_id: POOL_P, p_all_languages: false })).toEqual({ error: "FORBIDDEN" });
    expect(await call(anon, "promote_board", { p_campaign_id: POOL_P, p_all_languages: false })).toEqual({ error: "UNAUTHENTICATED" });
  }, BOOT_MS);
});

describe("228 — suggestions wait for a person, and the decision is audited", () => {
  it("E23 / E24 / E25 / A3 / A4", async () => {
    await setFlag(true);
    const s = await call<Record<string, unknown>>(as(ORG_B), "promote_suggest_channel", {
      p_name: "228 suggested group", p_kind: "telegram", p_url: "https://t.me/zz_228_suggested", p_vertical_tags: [TRACK],
      p_languages: [], p_join_mode: "request", p_note: "Where the toppers hang out",
    });
    expect(s.data).toMatchObject({ state: "pending" });
    const id = String(s.data?.id);

    // Invisible to another organiser — in their board AND by direct read.
    expect(names((await call(as(ORG_A), "promote_board", { p_campaign_id: POOL_A, p_all_languages: true })).data)).not.toContain("228 suggested group");
    const direct = await withSession(as(ORG_A), (sql) =>
      sql.query<{ n: number }>("select count(*)::int as n from public.promotion_channels where id = $1", [id]),
    );
    expect(direct.rows[0]?.n).toBe(0);
    // Visible to its suggester as theirs, never as a listed place.
    const boardB = (await call(as(ORG_B), "promote_board", { p_campaign_id: POOL_B, p_all_languages: true })).data;
    expect(names(boardB)).not.toContain("228 suggested group");
    expect(boardB?.suggestions).toEqual([expect.objectContaining({ id, state: "pending" })]);

    const queue = (await call<{ channels: Record<string, unknown>[]; pending_count: number }>(as(ADMIN), "promote_admin_list_channels", { p_state: "pending" })).data;
    expect(queue?.channels.map((c) => c.id)).toContain(id);
    expect(queue?.channels.find((c) => c.id === id)).toMatchObject({ created_by_name: "228 organiser B", suggestion_note: "Where the toppers hang out" });

    expect((await call(as(ADMIN), "promote_admin_review_channel", { p_id: id, p_decision: "approve", p_reason: null })).data)
      .toMatchObject({ state: "approved" });
    expect(names((await call(as(ORG_A), "promote_board", { p_campaign_id: POOL_A, p_all_languages: true })).data)).toContain("228 suggested group");
    // Listed now — through the board. The ROW, with who suggested it and
    // their note, stays readable only by its suggester and platform staff.
    const approvedDirect = await withSession(as(ORG_A), (sql) =>
      sql.query<{ n: number }>("select count(*)::int as n from public.promotion_channels where id = $1", [id]),
    );
    expect(approvedDirect.rows[0]?.n).toBe(0);
    const bySuggester = await withSession(as(ORG_B), (sql) =>
      sql.query<{ suggestion_note: string }>("select suggestion_note from public.promotion_channels where id = $1", [id]),
    );
    expect(bySuggester.rows).toEqual([{ suggestion_note: "Where the toppers hang out" }]);
    const boardRow = ((await call(as(ORG_A), "promote_board", { p_campaign_id: POOL_A, p_all_languages: true })).data?.channels as Record<string, unknown>[])
      .find((c) => c.id === id);
    expect(boardRow && "suggestion_note" in boardRow).toBe(false);
    expect(boardRow && "created_by" in boardRow).toBe(false);

    const bad = await call<Record<string, unknown>>(as(ORG_A), "promote_suggest_channel", {
      p_name: "228 rejected place", p_kind: "website", p_url: "https://zz-228-rejected.example.org/", p_vertical_tags: [TRACK],
      p_languages: [], p_join_mode: "open", p_note: null,
    });
    const badId = String(bad.data?.id);
    expect(await call(as(ADMIN), "promote_admin_review_channel", { p_id: badId, p_decision: "reject", p_reason: " " }))
      .toEqual({ error: "REASON_REQUIRED" });
    expect((await call(as(ADMIN), "promote_admin_review_channel", { p_id: badId, p_decision: "reject", p_reason: "Private group" })).data)
      .toMatchObject({ state: "rejected", rejected_reason: "Private group" });
    expect(names((await call(as(ORG_B), "promote_board", { p_campaign_id: POOL_B, p_all_languages: true })).data)).not.toContain("228 rejected place");

    const approvedAudit = await auditFor(id);
    expect(approvedAudit.map((a) => [a.action, a.actor_id])).toEqual([
      ["promotion.channel_suggested", ORG_B],
      ["promotion.channel_approved", ADMIN],
    ]);
    const rejectedAudit = await auditFor(badId);
    expect(rejectedAudit.map((a) => [a.action, a.actor_id, a.reason])).toEqual([
      ["promotion.channel_suggested", ORG_A, null],
      ["promotion.channel_rejected", ADMIN, "Private group"],
    ]);
  }, BOOT_MS);
});

describe("228 — progress is idempotent; visits attribute joins without touching the join flow", () => {
  it("C13 / C14 / C17 / C18 / C19: one row per pool and place, the first moment kept", async () => {
    await setFlag(true);
    const place = await call<Record<string, unknown>>(as(ADMIN), "promote_admin_save_channel",
      staffArgs("228 progress place", "https://forum.example.org/228-progress", TRACK, []));
    const ref = `ch_${String(place.data?.id)}`;

    expect((await call(as(ORG_A), "promote_set_status", { p_campaign_id: POOL_A, p_channel_ref: ref, p_status: "requested" })).data)
      .toMatchObject({ status: "requested", created: true });
    expect((await call(as(ORG_A), "promote_set_status", { p_campaign_id: POOL_A, p_channel_ref: ref, p_status: "joined" })).data)
      .toMatchObject({ status: "joined", created: false });
    const first = await call<Record<string, unknown>>(as(ORG_A), "promote_set_status", { p_campaign_id: POOL_A, p_channel_ref: ref, p_status: "posted" });
    const second = await call<Record<string, unknown>>(as(ORG_A), "promote_set_status", { p_campaign_id: POOL_A, p_channel_ref: ref, p_status: "posted" });
    expect(second.data).toMatchObject({ status: "posted", created: false });
    expect(second.data?.posted_at).toBe(first.data?.posted_at);
    expect(second.data?.requested_at).toBeTruthy();
    expect((await call(as(ORG_A), "promote_set_status", { p_campaign_id: POOL_A, p_channel_ref: ref, p_status: "discovered" })).data)
      .toMatchObject({ status: "posted" });

    const { rows } = await withSession(service, (sql) =>
      sql.query<{ n: number }>("select count(*)::int as n from public.promotion_progress where campaign_id = $1 and channel_ref = $2", [POOL_A, ref]),
    );
    expect(rows[0]?.n).toBe(1);

    // C19: pool B sees the same place with no status of its own.
    const boardB = (await call(as(ORG_B), "promote_board", { p_campaign_id: POOL_B, p_all_languages: true })).data;
    const rowB = (boardB?.channels as Record<string, unknown>[]).find((c) => c.ref === ref);
    expect(rowB?.status).toBeNull();
  }, BOOT_MS);

  it("G33 / H34: a visit is recorded, the organiser's own is not, a later join is attributed", async () => {
    await setFlag(true);
    const place = await call<Record<string, unknown>>(as(ADMIN), "promote_admin_save_channel",
      staffArgs("228 attribution place", "https://forum.example.org/228-attribution", TRACK, []));
    const ref = `ch_${String(place.data?.id)}`;
    const before = (await call<Record<string, number>>(as(ORG_A), "promote_campaign_attribution", { p_campaign_id: POOL_A })).data;

    expect((await call(as(VISITOR), "promote_record_visit", { p_campaign_id: POOL_A, p_channel_ref: ref })).data).toMatchObject({ recorded: true });
    expect((await call(as(VISITOR), "promote_record_visit", { p_campaign_id: POOL_A, p_channel_ref: ref })).data).toMatchObject({ recorded: false, reason: "duplicate" });
    expect((await call(as(ORG_A), "promote_record_visit", { p_campaign_id: POOL_A, p_channel_ref: ref })).data).toMatchObject({ recorded: false, reason: "organiser" });
    expect((await call(anon, "promote_record_visit", { p_campaign_id: POOL_A, p_channel_ref: ref })).data).toMatchObject({ recorded: true });

    // The join happens through the existing table, untouched by 228.
    await withSession(service, (sql) =>
      sql.query("insert into public.campaign_members (campaign_id, user_id, joined_at) values ($1, $2, now() + interval '1 second')", [POOL_A, VISITOR]),
    );
    const after = (await call<Record<string, number>>(as(ORG_A), "promote_campaign_attribution", { p_campaign_id: POOL_A })).data;
    expect(Number(after?.visits) - Number(before?.visits ?? 0)).toBe(2);
    expect(Number(after?.joins) - Number(before?.joins ?? 0)).toBe(1);
    const board = (await call(as(ORG_A), "promote_board", { p_campaign_id: POOL_A, p_all_languages: true })).data;
    expect((board?.channels as Record<string, unknown>[]).find((c) => c.ref === ref)).toMatchObject({ visits: 2, joins: 1 });

    const cols = await withSession(service, (sql) =>
      sql.query<{ column_name: string }>(
        "select column_name from information_schema.columns where table_schema = 'public' and table_name = 'promotion_visits' order by column_name",
      ),
    );
    expect(cols.rows.map((c) => c.column_name)).toEqual(["campaign_id", "channel_ref", "id", "visited_at", "visitor_id"]);
  }, BOOT_MS);
});

describe("228 — mock and Postgres agree", () => {
  it("the same sequence gives the same answers on both drivers", async () => {
    await setFlag(true);
    const mock = new MockStore(false, true);
    mock.rows("verticals").push({ key: PARITY_TRACK, label: "228 parity track", category: "exam", enabled: true, sort_order: 991, config: {} });
    for (const [id, name] of [[P_ORG_A, "228 parity organiser A"], [P_ORG_B, "228 parity organiser B"], [P_VISITOR, "228 parity visitor"], [ADMIN, "Staff"]] as const) {
      mock.rows("profiles").push({ id, full_name: name, preferred_language: "en", active_role: null });
      mock.rows("role_memberships").push({ user_id: id, role: "learner", status: "active" });
    }
    mock.rows("role_memberships").push({ user_id: ADMIN, role: "admin", status: "active" });
    mock.rows("admin_profiles").push({ user_id: ADMIN, scopes: ["verification", "finance", "safety", "platform"] });
    mock.rows("campaigns").push(
      { id: PAR_A, originator_id: P_ORG_A, title: "228 parity pool A", vertical_key: PARITY_TRACK, per_learner_paise: 0, status: "gathering_learners", mentor_id: null },
      { id: PAR_B, originator_id: P_ORG_B, title: "228 parity pool B", vertical_key: PARITY_TRACK, per_learner_paise: 0, status: "gathering_learners", mentor_id: null },
    );
    mock.rows("feature_flags").push({ key: "enablePromoteChannels", enabled: true, rollout: "all", learner_enabled: true, mentor_enabled: true, anonymous_enabled: true });

    type Who = string | null;
    type Step = { label: string; fn: string; who: Who; args: (ids: Record<string, string>) => Record<string, unknown>; capture?: string; pick: (d: Record<string, unknown>) => unknown };
    const staff = (name: string, slug: string, languages: string[]): Step => ({
      label: `staff creates ${name}`,
      fn: "promote_admin_save_channel",
      who: ADMIN,
      capture: name,
      args: () => staffArgs(name, `https://parity.example.org/${slug}`, PARITY_TRACK, languages),
      pick: (d) => ({ name: d.name, state: d.state, active: d.is_active, languages: d.languages }),
    });
    const board = (who: Who, pool: string, all: boolean): Step => ({
      label: `board ${pool === PAR_A ? "A" : "B"} all=${all}`,
      fn: "promote_board",
      who,
      args: () => ({ p_campaign_id: pool, p_all_languages: all }),
      pick: (d) => ({
        language: d.language, source: d.language_source, role: d.role, channels: names(d),
        statuses: (d.channels as Record<string, unknown>[]).map((c) => c.status ?? null),
        mine: (d.my_channels as Record<string, unknown>[]).map((c) => c.label),
        suggestions: (d.suggestions as Record<string, unknown>[]).map((c) => `${String(c.name)}:${String(c.state)}`),
      }),
    });
    const status = (who: Who, pool: string, name: string, value: string): Step => ({
      label: `${value} on ${name}`,
      fn: "promote_set_status",
      who,
      args: (ids) => ({ p_campaign_id: pool, p_channel_ref: `ch_${ids[name]}`, p_status: value }),
      pick: (d) => ({ status: d.status, created: d.created, posted: Boolean(d.posted_at) }),
    });
    const visit = (who: Who, name: string): Step => ({
      label: `visit to ${name} by ${who ?? "anonymous"}`,
      fn: "promote_record_visit",
      who,
      args: (ids) => ({ p_campaign_id: PAR_A, p_channel_ref: `ch_${ids[name]}` }),
      pick: (d) => ({ recorded: d.recorded, reason: d.reason ?? null }),
    });

    const steps: Step[] = [
      staff("Parity Hindi place", "hindi", ["hi"]),
      staff("Parity any place", "any", []),
      staff("Parity English place", "english", ["en"]),
      board(P_ORG_A, PAR_A, false),
      { label: "language hi", fn: "promote_set_language", who: P_ORG_A, args: () => ({ p_campaign_id: PAR_A, p_language: "hi" }), pick: (d) => d.language },
      board(P_ORG_A, PAR_A, false),
      board(P_ORG_A, PAR_A, true),
      status(P_ORG_A, PAR_A, "Parity any place", "requested"),
      status(P_ORG_A, PAR_A, "Parity any place", "posted"),
      status(P_ORG_A, PAR_A, "Parity any place", "posted"),
      status(P_ORG_A, PAR_A, "Parity any place", "discovered"),
      status(P_ORG_B, PAR_A, "Parity any place", "declined"),
      board(null, PAR_A, false),
      board(P_ORG_B, PAR_A, false),
      { label: "http own channel", fn: "promote_add_my_channel", who: P_ORG_A, args: () => ({ p_label: "Plain", p_url: "http://plain.example.org", p_kind: "website", p_vertical_tags: [], p_languages: [] }), pick: (d) => d.label },
      { label: "own channel", fn: "promote_add_my_channel", who: P_ORG_A, args: () => ({ p_label: "Parity own group", p_url: "https://t.me/parity_own_group", p_kind: "telegram", p_vertical_tags: [PARITY_TRACK], p_languages: [] }), pick: (d) => ({ label: d.label, kind: d.kind }) },
      { label: "suggestion", fn: "promote_suggest_channel", who: P_ORG_B, capture: "Parity suggested place", args: () => ({ p_name: "Parity suggested place", p_kind: "telegram", p_url: "https://t.me/parity_suggested", p_vertical_tags: [PARITY_TRACK], p_languages: [], p_join_mode: "request", p_note: null }), pick: (d) => d.state },
      board(P_ORG_A, PAR_A, true),
      board(P_ORG_B, PAR_B, true),
      { label: "approve suggestion", fn: "promote_admin_review_channel", who: ADMIN, args: (ids) => ({ p_id: ids["Parity suggested place"], p_decision: "approve", p_reason: null }), pick: (d) => d.state },
      board(P_ORG_A, PAR_A, true),
      visit(P_VISITOR, "Parity any place"),
      visit(P_VISITOR, "Parity any place"),
      visit(P_ORG_A, "Parity any place"),
      visit(null, "Parity Hindi place"),
      { label: "attribution", fn: "promote_campaign_attribution", who: P_ORG_A, args: () => ({ p_campaign_id: PAR_A }), pick: (d) => ({ visits: Number(d.visits), joins: Number(d.joins) }) },
      { label: "switch off English", fn: "promote_admin_set_active", who: ADMIN, args: (ids) => ({ p_id: ids["Parity English place"], p_active: false, p_reason: "parity" }), pick: (d) => d.is_active },
      board(P_ORG_A, PAR_A, true),
      { label: "organiser lists staff catalog", fn: "promote_admin_list_channels", who: P_ORG_A, args: () => ({}), pick: () => "listed" },
      { label: "reject without reason", fn: "promote_admin_review_channel", who: ADMIN, args: (ids) => ({ p_id: ids["Parity any place"], p_decision: "reject", p_reason: null }), pick: (d) => d.state },
    ];

    const ids = { pg: {} as Record<string, string>, mock: {} as Record<string, string> };
    for (const step of steps) {
      const pgOut = await call<Record<string, unknown>>(step.who === null ? anon : as(step.who), step.fn, step.args(ids.pg));
      const raw = await callRpc(mock, step.fn, step.args(ids.mock), step.who);
      const mockOut: Outcome = raw.error ? { error: codeOf(raw.error.message) } : { data: raw.data as Record<string, unknown> };

      if (step.capture) {
        if (pgOut.data?.id) ids.pg[step.capture] = String(pgOut.data.id);
        if (mockOut.data?.id) ids.mock[step.capture] = String(mockOut.data.id);
      }
      const normalise = (o: Outcome) => (o.error ? { error: o.error } : { ok: step.pick(o.data ?? {}) });
      expect(normalise(mockOut), step.label).toEqual(normalise(pgOut));
    }

    // And the sequence said what it should, on Postgres.
    const final = (await call(as(P_ORG_A), "promote_board", { p_campaign_id: PAR_A, p_all_languages: true })).data;
    expect(names(final)).toEqual(["Parity Hindi place", "Parity any place", "Parity suggested place"]);
  }, BOOT_MS);
});
