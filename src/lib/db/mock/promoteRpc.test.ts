import { beforeEach, describe, expect, it } from "vitest";
import { callRpc } from "./rpc";
import { MockStore } from "./store";

/**
 * 228 — the mock driver's Promote functions, through the same `callRpc`
 * entry point every repository uses. Fast and offline; the SAME behaviours
 * are run against real Postgres, and compared with this file's driver, in
 * `src/lib/db/pglite/promoteChannels.test.ts`.
 */

const ORG_A = "a2280000-0000-4000-8000-00000000000a";
const ORG_B = "a2280000-0000-4000-8000-00000000000b";
const VISITOR = "a2280000-0000-4000-8000-00000000000c";
const ADMIN = "a2280000-0000-4000-8000-00000000000d";
const POOL_A = "b2280000-0000-4000-8000-00000000000a";
const POOL_B = "b2280000-0000-4000-8000-00000000000b";

let store: MockStore;

function seed(flag: "on" | "off" = "on") {
  store = new MockStore(false, true);
  store.rows("verticals").push(
    { key: "bpsc", label: "BPSC", category: "exam", enabled: true, sort_order: 10, config: {} },
    { key: "cuet", label: "CUET", category: "exam", enabled: true, sort_order: 30, config: {} },
  );
  for (const [id, name] of [[ORG_A, "Organiser A"], [ORG_B, "Organiser B"], [VISITOR, "Visitor"], [ADMIN, "Staff"]] as const) {
    store.rows("profiles").push({ id, full_name: name, preferred_language: "en", active_role: id === ADMIN ? "admin" : "learner" });
    store.rows("role_memberships").push({ user_id: id, role: "learner", status: "active" });
  }
  store.rows("role_memberships").push({ user_id: ADMIN, role: "admin", status: "active" });
  store.rows("admin_profiles").push({ user_id: ADMIN, scopes: ["platform"] });
  store.rows("campaigns").push(
    { id: POOL_A, originator_id: ORG_A, title: "BPSC prelims sprint", vertical_key: "bpsc", per_learner_paise: 9900, status: "gathering_learners", mentor_id: null },
    { id: POOL_B, originator_id: ORG_B, title: "Second BPSC pool", vertical_key: "bpsc", per_learner_paise: 0, status: "gathering_learners", mentor_id: null },
  );
  store.rows("feature_flags").push({
    key: "enablePromoteChannels", enabled: flag === "on", rollout: flag === "on" ? "all" : "none",
    learner_enabled: flag === "on", mentor_enabled: flag === "on", anonymous_enabled: flag === "on",
  });
}

async function rpc(name: string, params: Record<string, unknown>, uid: string | null) {
  const r = await callRpc(store, name, params, uid);
  return r.error ? { error: r.error.message.match(/^[A-Z_]+/)?.[0] ?? r.error.message } : { data: r.data as Record<string, unknown> };
}

async function staffCreate(over: Record<string, unknown> = {}) {
  const r = await rpc("promote_admin_save_channel", {
    p_id: null, p_name: "BPSC Hindi Reddit", p_kind: "reddit", p_url: `https://www.reddit.com/r/bpsc_${Math.random().toString(36).slice(2, 8)}`,
    p_vertical_tags: ["bpsc"], p_languages: ["hi"], p_join_mode: "request", p_join_instructions: "Ask the mods",
    p_posting_notes: "No links on Mondays", p_post_templates: { hi: "HI {{title}} {{url}}", en: "EN {{title}} {{url}}" },
    p_is_active: true, p_sort_weight: 100, p_reason: "seeding", ...over,
  }, ADMIN);
  if (!r.data) throw new Error(`staff create failed: ${JSON.stringify(r)}`);
  return r.data;
}

const channelsOf = (board: Record<string, unknown> | undefined) =>
  ((board?.channels ?? []) as Record<string, unknown>[]).map((c) => String(c.id));

beforeEach(() => seed("on"));

describe("228 mock — flag, identity and the organiser rule", () => {
  it("H36: with the flag off every organiser function refuses, and the beacon too", async () => {
    seed("off");
    expect(await rpc("promote_board", { p_campaign_id: POOL_A, p_all_languages: false }, ORG_A)).toEqual({ error: "FEATURE_DISABLED" });
    expect(await rpc("promote_set_status", { p_campaign_id: POOL_A, p_channel_ref: `ch_${POOL_B}`, p_status: "posted" }, ORG_A)).toEqual({ error: "FEATURE_DISABLED" });
    expect(await rpc("promote_record_visit", { p_campaign_id: POOL_A, p_channel_ref: `ch_${POOL_B}` }, null)).toEqual({ error: "FEATURE_DISABLED" });
  });

  it("G31 / G32: signed out is UNAUTHENTICATED; another organiser is FORBIDDEN", async () => {
    const ch = await staffCreate();
    expect(await rpc("promote_board", { p_campaign_id: POOL_A }, null)).toEqual({ error: "UNAUTHENTICATED" });
    expect(await rpc("promote_board", { p_campaign_id: POOL_A }, ORG_B)).toEqual({ error: "FORBIDDEN" });
    expect(await rpc("promote_set_status", { p_campaign_id: POOL_A, p_channel_ref: `ch_${ch.id}`, p_status: "posted" }, ORG_B)).toEqual({ error: "FORBIDDEN" });
    expect(store.rows("promotion_progress")).toHaveLength(0);
  });
});

describe("228 mock — matching on the board", () => {
  it("B7 / B8 / D22: a Hindi pool sees Hindi and any-language places; English-only only with all languages", async () => {
    const hindi = await staffCreate({ p_languages: ["hi"] });
    const any = await staffCreate({ p_languages: [] });
    const english = await staffCreate({ p_languages: ["en"] });
    const cuet = await staffCreate({ p_vertical_tags: ["cuet"], p_languages: [] });
    await rpc("promote_set_language", { p_campaign_id: POOL_A, p_language: "hi" }, ORG_A);

    const narrow = (await rpc("promote_board", { p_campaign_id: POOL_A, p_all_languages: false }, ORG_A)).data;
    expect(narrow?.language).toBe("hi");
    expect(narrow?.language_source).toBe("chosen");
    expect(channelsOf(narrow)).toEqual([hindi.id, any.id]);

    const wide = (await rpc("promote_board", { p_campaign_id: POOL_A, p_all_languages: true }, ORG_A)).data;
    expect(channelsOf(wide)).toEqual([hindi.id, any.id, english.id]);
    expect(channelsOf(wide)).not.toContain(cuet.id);
  });

  it("A2: an inactive place disappears; A5: an edit to its languages is reflected", async () => {
    const ch = await staffCreate({ p_languages: ["en"] });
    expect(channelsOf((await rpc("promote_board", { p_campaign_id: POOL_A }, ORG_A)).data)).toEqual([ch.id]);

    await rpc("promote_admin_set_active", { p_id: ch.id, p_active: false, p_reason: "Went private" }, ADMIN);
    expect(channelsOf((await rpc("promote_board", { p_campaign_id: POOL_A }, ORG_A)).data)).toEqual([]);

    await rpc("promote_admin_set_active", { p_id: ch.id, p_active: true, p_reason: "Public again" }, ADMIN);
    await rpc("promote_set_language", { p_campaign_id: POOL_A, p_language: "hi" }, ORG_A);
    expect(channelsOf((await rpc("promote_board", { p_campaign_id: POOL_A }, ORG_A)).data)).toEqual([]);
    await rpc("promote_admin_save_channel", {
      p_id: ch.id, p_name: "BPSC Hindi Reddit", p_kind: "reddit", p_url: ch.url, p_vertical_tags: ["bpsc"],
      p_languages: ["en", "hi"], p_join_mode: "request", p_join_instructions: null, p_posting_notes: null,
      p_post_templates: {}, p_is_active: true, p_sort_weight: 100, p_reason: "Hindi too",
    }, ADMIN);
    expect(channelsOf((await rpc("promote_board", { p_campaign_id: POOL_A }, ORG_A)).data)).toEqual([ch.id]);

    const actions = store.rows("audit_log").map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining([
      "promotion.channel_created", "promotion.channel_disabled", "promotion.channel_enabled", "promotion.channel_edited",
    ]));
    const edit = store.rows("audit_log").find((a) => a.action === "promotion.channel_edited");
    expect((edit?.metadata as { changed?: string[] }).changed).toEqual(["languages", "join_instructions", "posting_notes", "post_templates"]);
  });
});

describe("228 mock — progress is idempotent and private to the pool", () => {
  it("C13 / C14 / C17 / C18: statuses move forward, posting twice is one row with one timestamp", async () => {
    const ch = await staffCreate({ p_languages: [] });
    const ref = `ch_${ch.id}`;
    const first = await rpc("promote_set_status", { p_campaign_id: POOL_A, p_channel_ref: ref, p_status: "requested" }, ORG_A);
    expect(first.data).toMatchObject({ status: "requested", created: true });
    expect(first.data?.requested_at).toBeTruthy();
    await rpc("promote_set_status", { p_campaign_id: POOL_A, p_channel_ref: ref, p_status: "joined" }, ORG_A);
    const posted = await rpc("promote_set_status", { p_campaign_id: POOL_A, p_channel_ref: ref, p_status: "posted" }, ORG_A);
    const again = await rpc("promote_set_status", { p_campaign_id: POOL_A, p_channel_ref: ref, p_status: "posted" }, ORG_A);
    expect(again.data).toMatchObject({ status: "posted", created: false, posted_at: posted.data?.posted_at });
    expect(store.rows("promotion_progress")).toHaveLength(1);

    const reopened = await rpc("promote_set_status", { p_campaign_id: POOL_A, p_channel_ref: ref, p_status: "discovered" }, ORG_A);
    expect(reopened.data?.status).toBe("posted");
  });

  it("C19: a status on one pool says nothing about another pool", async () => {
    const ch = await staffCreate({ p_languages: [] });
    await rpc("promote_set_status", { p_campaign_id: POOL_A, p_channel_ref: `ch_${ch.id}`, p_status: "posted" }, ORG_A);
    const boardB = (await rpc("promote_board", { p_campaign_id: POOL_B }, ORG_B)).data;
    const row = (boardB?.channels as Record<string, unknown>[]).find((c) => c.id === ch.id);
    expect(row?.status).toBeNull();
  });

  it("F26 / F29: my channels are link-only and private to their owner", async () => {
    const added = await rpc("promote_add_my_channel", {
      p_label: "My college group", p_url: "https://t.me/my_college_group", p_kind: "telegram", p_vertical_tags: ["bpsc"], p_languages: [],
    }, ORG_A);
    expect(added.data?.ref).toBe(`my_${String(added.data?.id)}`);
    const mineA = (await rpc("promote_board", { p_campaign_id: POOL_A }, ORG_A)).data?.my_channels as unknown[];
    const mineB = (await rpc("promote_board", { p_campaign_id: POOL_B }, ORG_B)).data?.my_channels as unknown[];
    expect(mineA).toHaveLength(1);
    expect(mineB).toHaveLength(0);
    expect(await rpc("promote_remove_my_channel", { p_id: added.data?.id }, ORG_B)).toEqual({ error: "NOT_FOUND" });
    expect(await rpc("promote_set_status", { p_campaign_id: POOL_B, p_channel_ref: added.data?.ref, p_status: "posted" }, ORG_B)).toEqual({ error: "NOT_FOUND" });
  });

  it("A6: a non-https address is refused for every writer", async () => {
    expect(await rpc("promote_add_my_channel", { p_label: "Plain", p_url: "http://t.me/x", p_kind: "telegram" }, ORG_A)).toEqual({ error: "INSECURE_URL" });
    expect(await rpc("promote_suggest_channel", { p_name: "Plain", p_kind: "forum", p_url: "http://f.example.org", p_vertical_tags: ["bpsc"] }, ORG_A)).toEqual({ error: "INSECURE_URL" });
    expect((await rpc("promote_admin_save_channel", {
      p_id: null, p_name: "Plain", p_kind: "forum", p_url: "http://f.example.org", p_vertical_tags: ["bpsc"], p_languages: [],
      p_join_mode: "open", p_join_instructions: null, p_posting_notes: null, p_post_templates: {}, p_is_active: true, p_sort_weight: 100,
    }, ADMIN)).error).toBe("INSECURE_URL");
  });
});

describe("228 mock — suggestions wait for a person", () => {
  it("E23 / E24 / E25 / A3 / A4: pending is invisible to others until approved; rejection is audited and unlisted", async () => {
    const s = await rpc("promote_suggest_channel", {
      p_name: "BPSC Telegram", p_kind: "telegram", p_url: "https://t.me/bpsc_suggested", p_vertical_tags: ["bpsc"], p_languages: [],
      p_join_mode: "request", p_note: "Big group",
    }, ORG_B);
    expect(s.data).toMatchObject({ state: "pending" });
    const id = String(s.data?.id);

    const boardB = (await rpc("promote_board", { p_campaign_id: POOL_B, p_all_languages: true }, ORG_B)).data;
    expect((boardB?.suggestions as Record<string, unknown>[])[0]).toMatchObject({ id, state: "pending" });
    expect(channelsOf(boardB)).not.toContain(id);
    expect(channelsOf((await rpc("promote_board", { p_campaign_id: POOL_A, p_all_languages: true }, ORG_A)).data)).not.toContain(id);

    const queue = (await rpc("promote_admin_list_channels", { p_state: "pending" }, ADMIN)).data;
    expect((queue?.channels as Record<string, unknown>[]).map((c) => c.id)).toEqual([id]);
    expect(queue?.pending_count).toBe(1);

    await rpc("promote_admin_review_channel", { p_id: id, p_decision: "approve", p_reason: null }, ADMIN);
    expect(channelsOf((await rpc("promote_board", { p_campaign_id: POOL_A, p_all_languages: true }, ORG_A)).data)).toContain(id);

    const other = await rpc("promote_suggest_channel", {
      p_name: "Spam place", p_kind: "website", p_url: "https://spam.example.org/x", p_vertical_tags: ["bpsc"], p_languages: [],
    }, ORG_A);
    expect(await rpc("promote_admin_review_channel", { p_id: other.data?.id, p_decision: "reject", p_reason: "" }, ADMIN)).toEqual({ error: "REASON_REQUIRED" });
    await rpc("promote_admin_review_channel", { p_id: other.data?.id, p_decision: "reject", p_reason: "Not public" }, ADMIN);
    expect(channelsOf((await rpc("promote_board", { p_campaign_id: POOL_A, p_all_languages: true }, ORG_A)).data)).not.toContain(other.data?.id);

    const audit = store.rows("audit_log").map((a) => a.action);
    expect(audit.filter((a) => a === "promotion.channel_suggested")).toHaveLength(2);
    expect(audit).toContain("promotion.channel_approved");
    expect(audit).toContain("promotion.channel_rejected");
  });

  it("refuses the staff functions to an organiser", async () => {
    expect(await rpc("promote_admin_list_channels", {}, ORG_A)).toEqual({ error: "FORBIDDEN" });
    expect(await rpc("promote_admin_set_active", { p_id: POOL_A, p_active: false, p_reason: "nope" }, ORG_A)).toEqual({ error: "FORBIDDEN" });
  });
});

describe("228 mock — visits and attribution", () => {
  it("G33 / H34: a visit is recorded, the organiser's own is not, and a later join is attributed", async () => {
    const ch = await staffCreate({ p_languages: [] });
    const ref = `ch_${ch.id}`;
    expect((await rpc("promote_record_visit", { p_campaign_id: POOL_A, p_channel_ref: ref }, VISITOR)).data).toMatchObject({ recorded: true });
    expect((await rpc("promote_record_visit", { p_campaign_id: POOL_A, p_channel_ref: ref }, VISITOR)).data).toMatchObject({ reason: "duplicate" });
    expect((await rpc("promote_record_visit", { p_campaign_id: POOL_A, p_channel_ref: ref }, ORG_A)).data).toMatchObject({ reason: "organiser" });
    expect((await rpc("promote_record_visit", { p_campaign_id: POOL_A, p_channel_ref: ref }, null)).data).toMatchObject({ recorded: true });

    store.rows("campaign_members").push({ campaign_id: POOL_A, user_id: VISITOR, joined_at: new Date(Date.now() + 1000).toISOString() });
    const attribution = (await rpc("promote_campaign_attribution", { p_campaign_id: POOL_A }, ORG_A)).data;
    expect(attribution).toMatchObject({ visits: 2, joins: 1 });
    const board = (await rpc("promote_board", { p_campaign_id: POOL_A }, ORG_A)).data;
    expect((board?.channels as Record<string, unknown>[])[0]).toMatchObject({ visits: 2, joins: 1 });
    expect(store.rows("promotion_visits").every((v) => Object.keys(v).sort().join(",") === "campaign_id,channel_ref,id,visited_at,visitor_id")).toBe(true);
  });
});
