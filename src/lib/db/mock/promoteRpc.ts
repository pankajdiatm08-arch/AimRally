/**
 * ═══════════════════════════════════════════════════════════════════════
 *  Mock mirrors of migration 228 — Promote.
 * ═══════════════════════════════════════════════════════════════════════
 *  Kept out of `rpc.ts` so that 17,000-line file gains one import and one
 *  group of `case` labels and nothing else. The two helpers this needs from
 *  it — the flag resolver and the scope check — are passed in rather than
 *  exported from it, so nothing in `rpc.ts` changes shape.
 *
 *  ⚠️  SAME REFUSALS, SAME ORDER, SAME SHAPE. Every function below raises
 *      the codes its SQL twin raises, in the order the SQL checks them, and
 *      returns the same snake_case JSON. `promoteChannels.test.ts` runs one
 *      sequence through this file and through real Postgres and compares.
 *
 *  ⚠️  THE MOCK CANNOT ENFORCE RLS. These tables are reached ONLY through
 *      these functions, never `.from()`, which is exactly the shape the
 *      migration gives Postgres — so the mock has nothing to simulate.
 */
import { randomUUID } from "crypto";
import type { MockStore, Row } from "./store";
import {
  JOIN_MODES,
  PROGRESS_STATUSES,
  PROMOTE_FLAG,
  PROMOTE_LIMITS,
  PROMOTION_KINDS,
  type LanguageSource,
} from "@/lib/promote/vocabulary";
import { HTTPS_URL_PATTERN, CHANNEL_REF_PATTERN } from "@/lib/promote/urls";
import { compareForBoard, isListed, languageMatchOf, matchesPool } from "@/lib/promote/matching";
import { INSIGHT_LIMITS, PROMOTE_INSIGHTS_FLAG } from "@/lib/promote/insights/vocabulary";

type RpcResult = { data: unknown; error: { message: string } | null };

export type PromoteMockHelpers = {
  /** The caller's resolved flag — `rpc.ts`'s `flagOnForMe`, the twin of SQL `flag_on_for_me`. */
  flagOn: (key: string) => boolean;
  /** `rpc.ts`'s `hasScope`, the twin of SQL `has_scope`. */
  hasScope: (scope: string) => boolean;
};

/** Every name routed here. `rpc.ts` lists the same names as `case` labels. */
export const PROMOTE_RPC_NAMES = [
  "promote_board",
  "promote_campaign_attribution",
  "promote_set_language",
  "promote_set_status",
  "promote_add_my_channel",
  "promote_remove_my_channel",
  "promote_suggest_channel",
  "promote_record_visit",
  "promote_admin_list_channels",
  "promote_admin_save_channel",
  "promote_admin_review_channel",
  "promote_admin_set_active",
  // 246
  "promote_insights",
  "promote_admin_place_facts",
  "promote_admin_save_place_facts",
] as const;

const ok = (data: unknown): RpcResult => ({ data, error: null });
const fail = (message: string): RpcResult => ({ data: null, error: { message } });

/** Raised inside a helper and turned into a result at the dispatcher, like `raise exception`. */
class Raise extends Error {}
const raise = (message: string): never => {
  throw new Raise(message);
};

const nowIso = (): string => new Date().toISOString();

/** A CSV round trip turns an empty cell into null; treat "" and undefined the same way. */
function nz(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value);
  return text === "" ? null : text;
}

function arr(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === "string") {
    const text = value.trim();
    if (text === "" || text === "{}" || text === "[]") return [];
    if (text.startsWith("[")) {
      try {
        const parsed: unknown = JSON.parse(text);
        if (Array.isArray(parsed)) return parsed.map(String);
      } catch {
        /* fall through */
      }
    }
    if (text.startsWith("{") && text.endsWith("}")) {
      return text.slice(1, -1).split(",").map((s) => s.trim().replace(/^"|"$/g, "")).filter(Boolean);
    }
    return [text];
  }
  return [];
}

function obj(value: unknown): Record<string, string> {
  let raw: unknown = value;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch {
      return {};
    }
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === "string") out[k] = v;
  }
  return out;
}

const bool = (value: unknown): boolean => value === true || value === "true";
const num = (value: unknown, fallback: number): number =>
  value === null || value === undefined || value === "" || Number.isNaN(Number(value)) ? fallback : Number(value);

/* ── the pure validators, twins of 228's ─────────────────────────────── */

function urlOk(url: string): boolean {
  return url.length >= 1 && url.length <= PROMOTE_LIMITS.urlMax && HTTPS_URL_PATTERN.test(url);
}

function codesOk(codes: string[]): boolean {
  return (
    codes.length <= PROMOTE_LIMITS.maxLanguages &&
    codes.every((c) => /^[a-z]{2}$/.test(c)) &&
    new Set(codes).size === codes.length
  );
}

function tagsShapeOk(tags: string[]): boolean {
  return (
    tags.length <= PROMOTE_LIMITS.maxTags &&
    tags.every((t) => /^[a-z0-9_]{1,40}$/.test(t)) &&
    new Set(tags).size === tags.length
  );
}

function templatesOk(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > PROMOTE_LIMITS.maxTemplates) return false;
  return entries.every(
    ([key, text]) =>
      /^[a-z]{2}$/.test(key) &&
      typeof text === "string" &&
      text.trim().length >= 1 &&
      text.trim().length <= PROMOTE_LIMITS.templateMax,
  );
}

const KINDS = PROMOTION_KINDS as readonly string[];
const MODES = JOIN_MODES as readonly string[];
const STATUSES = PROGRESS_STATUSES as readonly string[];

/* ── reads shared by several functions ───────────────────────────────── */

function campaignOf(store: MockStore, id: unknown): Row | null {
  return store.rows("campaigns").find((c) => c.id === id) ?? null;
}

/** Twin of `promote_is_organizer`. */
function isOrganizer(store: MockStore, campaignId: unknown, uid: string | null): boolean {
  if (!uid) return false;
  const c = campaignOf(store, campaignId);
  if (!c) return false;
  return c.originator_id === uid || (c.mentor_id === uid && c.status === "mentor_accepted");
}

/** Twin of `promote_campaign_language`. */
function campaignLanguage(store: MockStore, campaignId: string): { language: string; source: LanguageSource } {
  const chosen = nz(store.rows("promotion_campaign_settings").find((s) => s.campaign_id === campaignId)?.language);
  if (chosen) return { language: chosen, source: "chosen" };

  const sessions = store
    .rows("sessions")
    .filter((s) => s.campaign_id === campaignId)
    .sort((a, b) => String(a.scheduled_at ?? "").localeCompare(String(b.scheduled_at ?? "")));
  const classLanguage = nz(sessions[0]?.language);
  if (classLanguage) return { language: classLanguage, source: "class" };

  const campaign = campaignOf(store, campaignId);
  const profile = campaign ? store.rows("profiles").find((p) => p.id === campaign.originator_id) : undefined;
  const preferred = nz(profile?.preferred_language);
  if (preferred && /^[a-z]{2}$/.test(preferred)) return { language: preferred, source: "profile" };

  return { language: "en", source: "default" };
}

type Attribution = { visits: number; visitors: number; joins: number };

/** Twin of `promote_attribution_rows`: last place a member arrived through, within 30 days before joining. */
function attributionRows(store: MockStore, campaignId: string): Map<string, Attribution> {
  const out = new Map<string, Attribution>();
  const visits = store.rows("promotion_visits").filter((v) => v.campaign_id === campaignId);
  const visitorsByRef = new Map<string, Set<string>>();
  for (const v of visits) {
    const ref = String(v.channel_ref);
    const row = out.get(ref) ?? { visits: 0, visitors: 0, joins: 0 };
    row.visits += 1;
    out.set(ref, row);
    const who = nz(v.visitor_id);
    if (who) {
      const set = visitorsByRef.get(ref) ?? new Set<string>();
      set.add(who);
      visitorsByRef.set(ref, set);
    }
  }
  for (const [ref, set] of visitorsByRef) {
    const row = out.get(ref);
    if (row) row.visitors = set.size;
  }

  const campaign = campaignOf(store, campaignId);
  if (!campaign) return out;
  const windowMs = PROMOTE_LIMITS.attributionWindowDays * 24 * 60 * 60 * 1000;
  for (const m of store.rows("campaign_members").filter((r) => r.campaign_id === campaignId)) {
    const userId = nz(m.user_id);
    if (!userId || userId === campaign.originator_id || userId === nz(campaign.mentor_id)) continue;
    const joinedAt = Date.parse(String(m.joined_at ?? ""));
    if (Number.isNaN(joinedAt)) continue;
    const touches = visits
      .filter((v) => v.visitor_id === userId)
      .map((v) => ({ ref: String(v.channel_ref), at: Date.parse(String(v.visited_at ?? "")) }))
      .filter((v) => !Number.isNaN(v.at) && v.at <= joinedAt && v.at >= joinedAt - windowMs)
      .sort((a, b) => b.at - a.at);
    const last = touches[0];
    if (!last) continue;
    const row = out.get(last.ref) ?? { visits: 0, visitors: 0, joins: 0 };
    row.joins += 1;
    out.set(last.ref, row);
  }
  return out;
}

function progressFor(store: MockStore, campaignId: string, ref: string): Row | undefined {
  return store.rows("promotion_progress").find((p) => p.campaign_id === campaignId && p.channel_ref === ref);
}

function progressJson(p: Row | undefined) {
  return {
    status: nz(p?.status),
    discovered_at: nz(p?.discovered_at),
    requested_at: nz(p?.requested_at),
    joined_at: nz(p?.joined_at),
    posted_at: nz(p?.posted_at),
    declined_at: nz(p?.declined_at),
  };
}

function channelState(c: Row): "pending" | "approved" | "rejected" {
  if (nz(c.rejected_at)) return "rejected";
  if (nz(c.approved_at)) return "approved";
  return "pending";
}

function listedRow(c: Row): boolean {
  return isListed({ isActive: bool(c.is_active), approvedAt: nz(c.approved_at), rejectedAt: nz(c.rejected_at) });
}

function writeAudit(store: MockStore, entry: Row): void {
  store.rows("audit_log").push({ id: store.autoId(), reason: null, metadata: {}, created_at: nowIso(), ...entry });
  store.persist("audit_log");
}

/** Twin of `promote_admin_channel_json`. */
function adminChannelJson(store: MockStore, c: Row) {
  const profiles = store.rows("profiles");
  const creator = profiles.find((p) => p.id === c.created_by);
  const approver = profiles.find((p) => p.id === c.approved_by);
  return {
    id: c.id,
    name: c.name,
    kind: c.kind,
    url: c.url,
    vertical_tags: arr(c.vertical_tags),
    languages: arr(c.languages),
    join_mode: c.join_mode ?? "open",
    join_instructions: nz(c.join_instructions),
    posting_notes: nz(c.posting_notes),
    post_templates: obj(c.post_templates),
    suggestion_note: nz(c.suggestion_note),
    origin: c.origin ?? "staff",
    is_active: bool(c.is_active),
    sort_weight: num(c.sort_weight, 100),
    state: channelState(c),
    created_by: nz(c.created_by),
    created_by_name: nz(creator?.full_name),
    created_by_username: nz(creator?.username),
    approved_at: nz(c.approved_at),
    approved_by_name: nz(approver?.full_name),
    rejected_at: nz(c.rejected_at),
    rejected_reason: nz(c.rejected_reason),
    created_at: c.created_at,
    updated_at: c.updated_at,
  };
}

/** Twin of the trigger `promote_check_tags`. */
function assertTracks(store: MockStore, tags: string[]): void {
  const known = new Set(store.rows("verticals").map((v) => String(v.key)));
  const bad = tags.find((t) => !known.has(t));
  if (bad !== undefined) raise(`VALIDATION_FAILED: ${bad} is not a track on this platform`);
}

function assertUrl(url: string): void {
  if (!/^https:\/\//i.test(url)) raise("INSECURE_URL: only https addresses are accepted");
  if (!urlOk(url)) raise("VALIDATION_FAILED: that is not a complete https address");
}

function refOk(ref: string): boolean {
  return CHANNEL_REF_PATTERN.test(ref);
}

/* ═══════════════════════════════════════════════════════════════════════
 *  THE FUNCTIONS
 * ═══════════════════════════════════════════════════════════════════════ */

function board(store: MockStore, params: Record<string, unknown>, uid: string | null, h: PromoteMockHelpers) {
  if (!uid) raise("UNAUTHENTICATED");
  const staff = h.hasScope("platform");
  if (!staff && !h.flagOn(PROMOTE_FLAG)) raise("FEATURE_DISABLED");

  const campaignId = String(params.p_campaign_id ?? "");
  const campaign = campaignOf(store, campaignId);
  if (!campaign) raise("NOT_FOUND: no such pool");
  const c = campaign as Row;

  const organiser = isOrganizer(store, campaignId, uid);
  if (!organiser && !staff) raise("FORBIDDEN: only this pool's organiser sees where it is promoted");
  const role = c.originator_id === uid ? "originator" : organiser ? "partner" : "staff";

  const all = params.p_all_languages === true;
  const { language, source } = campaignLanguage(store, campaignId);
  const verticalKey = String(c.vertical_key);
  const attribution = attributionRows(store, campaignId);

  const channels = store
    .rows("promotion_channels")
    .map((pc) => {
      const ref = `ch_${String(pc.id)}`;
      const progress = progressFor(store, campaignId, ref);
      const tags = arr(pc.vertical_tags);
      const langs = arr(pc.languages);
      const listed = listedRow(pc);
      // The shared rule, so the mock cannot drift from it; the parity test
      // then holds this rule against Postgres's own copy in 228.
      const matched = matchesPool(
        { verticalTags: tags, languages: langs, isActive: bool(pc.is_active), approvedAt: nz(pc.approved_at), rejectedAt: nz(pc.rejected_at) },
        { verticalKey, language },
        { allLanguages: all },
      );
      return { pc, ref, progress, tags, langs, listed, matched };
    })
    .filter((x) => x.matched || x.progress !== undefined)
    .sort((a, b) =>
      compareForBoard(
        { languages: a.langs, sortWeight: num(a.pc.sort_weight, 100), name: String(a.pc.name), id: String(a.pc.id) },
        { languages: b.langs, sortWeight: num(b.pc.sort_weight, 100), name: String(b.pc.name), id: String(b.pc.id) },
        language,
      ),
    )
    .map((x) => ({
      id: x.pc.id,
      ref: x.ref,
      name: x.pc.name,
      kind: x.pc.kind,
      url: x.pc.url,
      vertical_tags: x.tags,
      languages: x.langs,
      join_mode: x.pc.join_mode ?? "open",
      join_instructions: nz(x.pc.join_instructions),
      posting_notes: nz(x.pc.posting_notes),
      post_templates: obj(x.pc.post_templates),
      sort_weight: num(x.pc.sort_weight, 100),
      available: x.listed,
      matched: x.matched,
      language_match: languageMatchOf(x.langs, language),
      ...progressJson(x.progress),
      visits: attribution.get(x.ref)?.visits ?? 0,
      joins: attribution.get(x.ref)?.joins ?? 0,
    }));

  const mine = store
    .rows("promotion_my_channels")
    .filter((mc) => mc.owner_id === uid)
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)) || String(a.id).localeCompare(String(b.id)))
    .map((mc) => {
      const ref = `my_${String(mc.id)}`;
      return {
        id: mc.id,
        ref,
        label: mc.label,
        url: mc.url,
        kind: mc.kind,
        vertical_tags: arr(mc.vertical_tags),
        languages: arr(mc.languages),
        created_at: mc.created_at,
        ...progressJson(progressFor(store, campaignId, ref)),
        visits: attribution.get(ref)?.visits ?? 0,
        joins: attribution.get(ref)?.joins ?? 0,
      };
    });

  const suggestions = store
    .rows("promotion_channels")
    .filter((pc) => pc.created_by === uid && pc.origin === "suggestion")
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)) || String(a.id).localeCompare(String(b.id)))
    .slice(0, 20)
    .map((pc) => ({
      id: pc.id,
      name: pc.name,
      url: pc.url,
      kind: pc.kind,
      state: channelState(pc),
      rejected_reason: nz(pc.rejected_reason),
      created_at: pc.created_at,
    }));

  let totalVisits = 0;
  let totalJoins = 0;
  for (const a of attribution.values()) {
    totalVisits += a.visits;
    totalJoins += a.joins;
  }

  return {
    campaign: {
      id: c.id,
      title: c.title,
      vertical_key: c.vertical_key,
      per_learner_paise: num(c.per_learner_paise, 0),
      status: c.status,
    },
    can_manage: organiser,
    read_only: !organiser,
    role,
    language,
    language_source: source,
    all_languages: all,
    channels,
    my_channels: mine,
    suggestions,
    totals: { visits: totalVisits, joins: totalJoins },
  };
}

function campaignAttribution(store: MockStore, params: Record<string, unknown>, uid: string | null, h: PromoteMockHelpers) {
  if (!uid) raise("UNAUTHENTICATED");
  const staff = h.hasScope("platform");
  if (!staff && !h.flagOn(PROMOTE_FLAG)) raise("FEATURE_DISABLED");
  const campaignId = String(params.p_campaign_id ?? "");
  if (!campaignOf(store, campaignId)) raise("NOT_FOUND: no such pool");
  if (!staff && !isOrganizer(store, campaignId, uid)) {
    raise("FORBIDDEN: only this pool's organiser sees where its people came from");
  }
  const rows = [...attributionRows(store, campaignId).entries()]
    .map(([ref, a]) => ({ ref, visits: a.visits, visitors: a.visitors, joins: a.joins }))
    .sort((a, b) => b.joins - a.joins || b.visits - a.visits || (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0));
  return {
    campaign_id: campaignId,
    rows,
    visits: rows.reduce((n, r) => n + r.visits, 0),
    joins: rows.reduce((n, r) => n + r.joins, 0),
  };
}

function setLanguage(store: MockStore, params: Record<string, unknown>, uid: string | null, h: PromoteMockHelpers) {
  if (!uid) raise("UNAUTHENTICATED");
  if (!h.flagOn(PROMOTE_FLAG)) raise("FEATURE_DISABLED");
  const language = String(params.p_language ?? "").trim().toLowerCase();
  if (!/^[a-z]{2}$/.test(language)) raise("VALIDATION_FAILED: a language is a two-letter code such as en or hi");
  const campaignId = String(params.p_campaign_id ?? "");
  if (!campaignOf(store, campaignId)) raise("NOT_FOUND: no such pool");
  if (!isOrganizer(store, campaignId, uid)) raise("FORBIDDEN: only this pool's organiser sets its language");

  const rows = store.rows("promotion_campaign_settings");
  const existing = rows.find((s) => s.campaign_id === campaignId);
  if (existing) {
    existing.language = language;
    existing.updated_by = uid;
    existing.updated_at = nowIso();
  } else {
    rows.push({ campaign_id: campaignId, language, updated_by: uid, updated_at: nowIso() });
  }
  store.persist("promotion_campaign_settings");
  return { campaign_id: campaignId, language };
}

function setStatus(store: MockStore, params: Record<string, unknown>, uid: string | null, h: PromoteMockHelpers) {
  if (!uid) raise("UNAUTHENTICATED");
  if (!h.flagOn(PROMOTE_FLAG)) raise("FEATURE_DISABLED");
  const ref = String(params.p_channel_ref ?? "").trim().toLowerCase();
  const status = String(params.p_status ?? "").trim().toLowerCase();
  if (!STATUSES.includes(status)) {
    raise("VALIDATION_FAILED: a status is discovered, requested, joined, posted or declined");
  }
  if (!refOk(ref)) raise("VALIDATION_FAILED: that is not a place reference");
  const campaignId = String(params.p_campaign_id ?? "");
  if (!campaignOf(store, campaignId)) raise("NOT_FOUND: no such pool");
  if (!isOrganizer(store, campaignId, uid)) raise("FORBIDDEN: only this pool's organiser records where it was shared");

  let channelId: string | null = null;
  let myChannelId: string | null = null;
  if (ref.startsWith("ch_")) {
    channelId = ref.slice(3);
    const listed = store.rows("promotion_channels").some((pc) => pc.id === channelId && listedRow(pc));
    const tracked = store
      .rows("promotion_progress")
      .some((p) => p.campaign_id === campaignId && p.channel_id === channelId);
    if (!listed && !tracked) raise("NOT_FOUND: that place is not listed");
  } else {
    myChannelId = ref.slice(3);
    const mine = store.rows("promotion_my_channels").some((mc) => mc.id === myChannelId && mc.owner_id === uid);
    if (!mine) raise("NOT_FOUND: that is not one of your channels");
  }

  const rows = store.rows("promotion_progress");
  const now = nowIso();
  const column = `${status}_at`;
  let row = rows.find((p) => p.campaign_id === campaignId && p.channel_ref === ref);
  const existed = row !== undefined;
  if (!row) {
    row = {
      id: randomUUID(),
      campaign_id: campaignId,
      channel_id: channelId,
      my_channel_id: myChannelId,
      channel_ref: ref,
      status,
      discovered_at: null,
      requested_at: null,
      joined_at: null,
      posted_at: null,
      declined_at: null,
      updated_by: uid,
      created_at: now,
      updated_at: now,
    };
    row[column] = now;
    rows.push(row);
  } else if (status === "discovered") {
    // Never overwrites a later status; only fills its own first moment.
    if (!nz(row.discovered_at)) row.discovered_at = now;
  } else {
    row.status = status;
    if (!nz(row[column])) row[column] = now;
    row.updated_by = uid;
    row.updated_at = now;
  }
  store.persist("promotion_progress");

  return {
    ref,
    status: row.status,
    discovered_at: nz(row.discovered_at),
    requested_at: nz(row.requested_at),
    joined_at: nz(row.joined_at),
    posted_at: nz(row.posted_at),
    declined_at: nz(row.declined_at),
    created: !existed,
  };
}

function addMyChannel(store: MockStore, params: Record<string, unknown>, uid: string | null, h: PromoteMockHelpers) {
  if (!uid) raise("UNAUTHENTICATED");
  if (!h.flagOn(PROMOTE_FLAG)) raise("FEATURE_DISABLED");
  const label = String(params.p_label ?? "").trim();
  const url = String(params.p_url ?? "").trim();
  const kind = String(params.p_kind ?? "").trim().toLowerCase();
  const tags = arr(params.p_vertical_tags ?? []);
  const langs = arr(params.p_languages ?? []);

  if (label.length < PROMOTE_LIMITS.labelMin || label.length > PROMOTE_LIMITS.labelMax) {
    raise("VALIDATION_FAILED: a name is between 2 and 120 characters");
  }
  assertUrl(url);
  if (!KINDS.includes(kind)) raise("VALIDATION_FAILED: unknown kind of place");
  if (!tagsShapeOk(tags)) raise("VALIDATION_FAILED: at most twelve distinct tracks");
  if (!codesOk(langs)) raise("VALIDATION_FAILED: languages are distinct two-letter codes");
  const rows = store.rows("promotion_my_channels");
  if (rows.some((mc) => mc.owner_id === uid && String(mc.url).toLowerCase() === url.toLowerCase())) {
    raise("CONFLICT: you already keep that address");
  }
  // The two BEFORE INSERT triggers, in the order Postgres fires them —
  // alphabetical by trigger name: `..._cap` before `..._tags`.
  if (rows.filter((mc) => mc.owner_id === uid).length >= PROMOTE_LIMITS.maxMyChannels) {
    raise("CAPACITY_REACHED: you can keep up to 50 of your own channels");
  }
  assertTracks(store, tags);

  const now = nowIso();
  const row: Row = {
    id: randomUUID(),
    owner_id: uid,
    label,
    url,
    kind,
    vertical_tags: tags,
    languages: langs,
    created_at: now,
    updated_at: now,
  };
  rows.push(row);
  store.persist("promotion_my_channels");
  return {
    id: row.id,
    ref: `my_${String(row.id)}`,
    label,
    url,
    kind,
    vertical_tags: tags,
    languages: langs,
    created_at: now,
  };
}

function removeMyChannel(store: MockStore, params: Record<string, unknown>, uid: string | null, h: PromoteMockHelpers) {
  if (!uid) raise("UNAUTHENTICATED");
  if (!h.flagOn(PROMOTE_FLAG)) raise("FEATURE_DISABLED");
  const id = String(params.p_id ?? "");
  const rows = store.rows("promotion_my_channels");
  const index = rows.findIndex((mc) => mc.id === id && mc.owner_id === uid);
  if (index < 0) raise("NOT_FOUND: that is not one of your channels");
  rows.splice(index, 1);
  store.persist("promotion_my_channels");

  // on delete cascade
  const progress = store.rows("promotion_progress");
  const before = progress.length;
  for (let i = progress.length - 1; i >= 0; i--) {
    if (progress[i]?.my_channel_id === id) progress.splice(i, 1);
  }
  if (progress.length !== before) store.persist("promotion_progress");
  return { id, removed: true };
}

function suggestChannel(store: MockStore, params: Record<string, unknown>, uid: string | null, h: PromoteMockHelpers) {
  if (!uid) raise("UNAUTHENTICATED");
  if (!h.flagOn(PROMOTE_FLAG)) raise("FEATURE_DISABLED");
  const name = String(params.p_name ?? "").trim();
  const kind = String(params.p_kind ?? "").trim().toLowerCase();
  const url = String(params.p_url ?? "").trim();
  const tags = arr(params.p_vertical_tags ?? []);
  const langs = arr(params.p_languages ?? []);
  const mode = String(params.p_join_mode ?? "open").trim().toLowerCase() || "open";
  const note = nz(String(params.p_note ?? "").trim());

  if (name.length < PROMOTE_LIMITS.nameMin || name.length > PROMOTE_LIMITS.nameMax) {
    raise("VALIDATION_FAILED: a name is between 3 and 120 characters");
  }
  if (!KINDS.includes(kind)) raise("VALIDATION_FAILED: unknown kind of place");
  assertUrl(url);
  if (!tagsShapeOk(tags) || tags.length < 1) raise("VALIDATION_FAILED: choose between one and twelve tracks");
  if (!codesOk(langs)) raise("VALIDATION_FAILED: languages are distinct two-letter codes");
  if (!MODES.includes(mode)) raise("VALIDATION_FAILED: a place is open, by request or invite only");
  if (note !== null && note.length > PROMOTE_LIMITS.suggestionNoteMax) {
    raise("VALIDATION_FAILED: a note is at most 500 characters");
  }

  const rows = store.rows("promotion_channels");
  const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
  const recent = rows.filter(
    (pc) => pc.created_by === uid && pc.origin === "suggestion" && Date.parse(String(pc.created_at ?? "")) > dayAgo,
  ).length;
  if (recent >= PROMOTE_LIMITS.suggestionsPerDay) raise("RATE_LIMITED: at most ten suggestions a day");
  if (rows.some((pc) => String(pc.url).toLowerCase() === url.toLowerCase() && !nz(pc.rejected_at))) {
    raise("CONFLICT: that place is already listed or waiting for review");
  }
  assertTracks(store, tags);

  const now = nowIso();
  const id = randomUUID();
  rows.push({
    id,
    name,
    kind,
    url,
    vertical_tags: tags,
    languages: langs,
    join_mode: mode,
    join_instructions: null,
    posting_notes: null,
    post_templates: {},
    suggestion_note: note,
    origin: "suggestion",
    is_active: true,
    sort_weight: 100,
    created_by: uid,
    approved_at: null,
    approved_by: null,
    rejected_at: null,
    rejected_reason: null,
    created_at: now,
    updated_at: now,
  });
  store.persist("promotion_channels");

  const profile = store.rows("profiles").find((p) => p.id === uid);
  const activeRole = nz(profile?.active_role) ?? "learner";
  writeAudit(store, {
    actor_id: uid,
    actor_role: activeRole === "learner" || activeRole === "mentor" ? activeRole : "learner",
    action: "promotion.channel_suggested",
    entity_type: "promotion_channel",
    entity_id: id,
    metadata: { name, url, kind, vertical_tags: tags, languages: langs },
  });
  return { id, state: "pending" };
}

function recordVisit(store: MockStore, params: Record<string, unknown>, uid: string | null, h: PromoteMockHelpers) {
  if (!h.flagOn(PROMOTE_FLAG)) raise("FEATURE_DISABLED");
  const ref = String(params.p_channel_ref ?? "").trim().toLowerCase();
  if (!refOk(ref)) raise("VALIDATION_FAILED: that is not a place reference");
  const campaignId = String(params.p_campaign_id ?? "");
  const campaign = campaignOf(store, campaignId);
  if (!campaign) raise("NOT_FOUND: no such pool");
  const c = campaign as Row;

  const id = ref.slice(3);
  const known = ref.startsWith("ch_")
    ? store.rows("promotion_channels").some((pc) => pc.id === id)
    : store
        .rows("promotion_my_channels")
        .some((mc) => mc.id === id && (mc.owner_id === c.originator_id || mc.owner_id === nz(c.mentor_id)));
  if (!known) return { recorded: false, reason: "unknown_channel" };

  if (uid && (uid === c.originator_id || uid === nz(c.mentor_id))) return { recorded: false, reason: "organiser" };

  const visits = store.rows("promotion_visits");
  const now = Date.now();
  if (uid) {
    const windowStart = now - PROMOTE_LIMITS.visitDedupeMinutes * 60 * 1000;
    const recent = visits.filter(
      (v) =>
        v.campaign_id === campaignId &&
        v.channel_ref === ref &&
        v.visitor_id === uid &&
        Date.parse(String(v.visited_at ?? "")) > windowStart,
    ).length;
    if (recent > 0) return { recorded: false, reason: "duplicate" };
  } else {
    const windowStart = now - 60 * 60 * 1000;
    const recent = visits.filter(
      (v) =>
        v.campaign_id === campaignId &&
        v.channel_ref === ref &&
        !nz(v.visitor_id) &&
        Date.parse(String(v.visited_at ?? "")) > windowStart,
    ).length;
    if (recent >= PROMOTE_LIMITS.anonymousVisitsPerHour) return { recorded: false, reason: "rate_limited" };
  }

  visits.push({ id: store.autoId(), campaign_id: campaignId, channel_ref: ref, visitor_id: uid, visited_at: nowIso() });
  store.persist("promotion_visits");
  return { recorded: true, reason: null };
}

function adminList(store: MockStore, params: Record<string, unknown>, uid: string | null, h: PromoteMockHelpers) {
  const allowed = h.hasScope("platform");
  const norm = (v: unknown): string | null => nz(String(v ?? "").trim().toLowerCase());
  const kind = norm(params.p_kind);
  const vertical = norm(params.p_vertical);
  const language = norm(params.p_language);
  const state = norm(params.p_state) ?? "all";
  if (!["all", "pending", "approved", "rejected", "active", "inactive"].includes(state)) {
    raise("VALIDATION_FAILED: unknown state filter");
  }

  const pendingOf = (pc: Row) => !nz(pc.approved_at) && !nz(pc.rejected_at);
  const matches = (pc: Row): boolean => {
    if (kind && pc.kind !== kind) return false;
    if (vertical && !arr(pc.vertical_tags).includes(vertical)) return false;
    const langs = arr(pc.languages);
    if (language && !(langs.includes(language) || langs.length === 0)) return false;
    switch (state) {
      case "pending": return pendingOf(pc);
      case "approved": return Boolean(nz(pc.approved_at));
      case "rejected": return Boolean(nz(pc.rejected_at));
      case "active": return bool(pc.is_active) && Boolean(nz(pc.approved_at));
      case "inactive": return !bool(pc.is_active);
      default: return true;
    }
  };

  const rows = allowed
    ? store
        .rows("promotion_channels")
        .filter(matches)
        .sort((a, b) => {
          const pa = pendingOf(a) ? 0 : 1;
          const pb = pendingOf(b) ? 0 : 1;
          if (pa !== pb) return pa - pb;
          const wa = num(a.sort_weight, 100);
          const wb = num(b.sort_weight, 100);
          if (wa !== wb) return wb - wa;
          const na = String(a.name).toLowerCase();
          const nb = String(b.name).toLowerCase();
          if (na !== nb) return na < nb ? -1 : 1;
          return String(a.id) < String(b.id) ? -1 : 1;
        })
        .map((pc) => adminChannelJson(store, pc))
    : [];
  const pending = allowed ? store.rows("promotion_channels").filter(pendingOf).length : 0;

  if (!allowed) raise(scopeRefusal(store, uid));
  return { channels: rows, pending_count: pending };
}

function isAdminUser(store: MockStore, uid: string | null): boolean {
  return Boolean(uid) && store.rows("role_memberships").some((r) => r.user_id === uid && r.role === "admin" && r.status === "active");
}

function scopeRefusal(store: MockStore, uid: string | null): string {
  return isAdminUser(store, uid) ? "SCOPE_REQUIRED: this action needs the platform scope" : "FORBIDDEN";
}

function adminSave(store: MockStore, params: Record<string, unknown>, uid: string | null, h: PromoteMockHelpers) {
  const allowed = h.hasScope("platform");
  const id = nz(params.p_id);
  const name = String(params.p_name ?? "").trim();
  const kind = String(params.p_kind ?? "").trim().toLowerCase();
  const url = String(params.p_url ?? "").trim();
  const tags = arr(params.p_vertical_tags ?? []);
  const langs = arr(params.p_languages ?? []);
  const mode = String(params.p_join_mode ?? "open").trim().toLowerCase() || "open";
  const instructions = nz(String(params.p_join_instructions ?? "").trim());
  const notes = nz(String(params.p_posting_notes ?? "").trim());
  const templates = params.p_post_templates ?? {};
  const active = params.p_is_active === undefined || params.p_is_active === null ? true : params.p_is_active === true;
  const weight = num(params.p_sort_weight, 100);
  const reason = nz(String(params.p_reason ?? "").trim());

  if (name.length < PROMOTE_LIMITS.nameMin || name.length > PROMOTE_LIMITS.nameMax) {
    raise("VALIDATION_FAILED: a name is between 3 and 120 characters");
  }
  if (!KINDS.includes(kind)) raise("VALIDATION_FAILED: unknown kind of place");
  assertUrl(url);
  if (!tagsShapeOk(tags) || tags.length < 1) raise("VALIDATION_FAILED: tag between one and twelve tracks");
  if (!codesOk(langs)) raise("VALIDATION_FAILED: languages are distinct two-letter codes");
  if (!MODES.includes(mode)) raise("VALIDATION_FAILED: a place is open, by request or invite only");
  if ((instructions && instructions.length > PROMOTE_LIMITS.notesMax) || (notes && notes.length > PROMOTE_LIMITS.notesMax)) {
    raise("VALIDATION_FAILED: notes are at most 1000 characters");
  }
  if (!templatesOk(templates)) {
    raise('VALIDATION_FAILED: post versions are {"<language>": "<text>"} with at most 2000 characters each');
  }
  if (!Number.isInteger(weight) || weight < 0 || weight > PROMOTE_LIMITS.sortWeightMax) {
    raise("VALIDATION_FAILED: the order weight is between 0 and 1000");
  }
  if (reason && reason.length > PROMOTE_LIMITS.reasonMax) raise("VALIDATION_FAILED: a reason is at most 300 characters");

  const rows = store.rows("promotion_channels");
  if (rows.some((pc) => String(pc.url).toLowerCase() === url.toLowerCase() && !nz(pc.rejected_at) && pc.id !== id)) {
    raise("CONFLICT: that place is already listed or waiting for review");
  }

  if (!allowed) raise(scopeRefusal(store, uid));

  const now = nowIso();
  const cleanTemplates = obj(templates);
  if (id === null) {
    // Twin of the tags trigger, which fires on the INSERT itself.
    assertTracks(store, tags);
    const row: Row = {
      id: randomUUID(),
      name,
      kind,
      url,
      vertical_tags: tags,
      languages: langs,
      join_mode: mode,
      join_instructions: instructions,
      posting_notes: notes,
      post_templates: cleanTemplates,
      suggestion_note: null,
      origin: "staff",
      is_active: active,
      sort_weight: weight,
      created_by: uid,
      approved_at: now,
      approved_by: uid,
      rejected_at: null,
      rejected_reason: null,
      created_at: now,
      updated_at: now,
    };
    rows.push(row);
    store.persist("promotion_channels");
    writeAudit(store, {
      actor_id: uid,
      actor_role: "admin",
      action: "promotion.channel_created",
      entity_type: "promotion_channel",
      entity_id: row.id,
      reason,
      metadata: { name, url, kind, vertical_tags: tags, languages: langs, is_active: active },
    });
    return adminChannelJson(store, row);
  }

  const row = rows.find((pc) => pc.id === id);
  if (!row) raise("NOT_FOUND: no such place");
  const target = row as Row;
  // The trigger fires on the UPDATE, so only once a row was found to update.
  assertTracks(store, tags);
  const before = {
    name: target.name,
    url: target.url,
    vertical_tags: arr(target.vertical_tags),
    languages: arr(target.languages),
    join_mode: target.join_mode,
    is_active: bool(target.is_active),
  };
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const changed = [
    !same(target.name, name) && "name",
    !same(target.kind, kind) && "kind",
    !same(target.url, url) && "url",
    !same(arr(target.vertical_tags), tags) && "vertical_tags",
    !same(arr(target.languages), langs) && "languages",
    !same(target.join_mode, mode) && "join_mode",
    !same(nz(target.join_instructions), instructions) && "join_instructions",
    !same(nz(target.posting_notes), notes) && "posting_notes",
    !same(obj(target.post_templates), cleanTemplates) && "post_templates",
    !same(bool(target.is_active), active) && "is_active",
    !same(num(target.sort_weight, 100), weight) && "sort_weight",
  ].filter((v): v is string => typeof v === "string");

  Object.assign(target, {
    name,
    kind,
    url,
    vertical_tags: tags,
    languages: langs,
    join_mode: mode,
    join_instructions: instructions,
    posting_notes: notes,
    post_templates: cleanTemplates,
    is_active: active,
    sort_weight: weight,
    updated_at: now,
  });
  store.persist("promotion_channels");
  writeAudit(store, {
    actor_id: uid,
    actor_role: "admin",
    action: "promotion.channel_edited",
    entity_type: "promotion_channel",
    entity_id: id,
    reason,
    metadata: {
      changed,
      before,
      after: { name, url, vertical_tags: tags, languages: langs, join_mode: mode, is_active: active },
    },
  });
  return adminChannelJson(store, target);
}

function adminReview(store: MockStore, params: Record<string, unknown>, uid: string | null, h: PromoteMockHelpers) {
  const allowed = h.hasScope("platform");
  const decision = String(params.p_decision ?? "").trim().toLowerCase();
  const reason = nz(String(params.p_reason ?? "").trim());
  if (decision !== "approve" && decision !== "reject") raise("VALIDATION_FAILED: a review decision is approve or reject");
  if (decision === "reject" && (!reason || reason.length < PROMOTE_LIMITS.reasonMin)) {
    raise("REASON_REQUIRED: say why this place is not being listed");
  }
  if (reason && reason.length > PROMOTE_LIMITS.reasonMax) raise("VALIDATION_FAILED: a reason is at most 300 characters");
  if (!allowed) raise(scopeRefusal(store, uid));

  const id = String(params.p_id ?? "");
  const rows = store.rows("promotion_channels");
  const row = rows.find((pc) => pc.id === id);
  if (!row) raise("NOT_FOUND: no such place");
  const target = row as Row;
  if (
    decision === "approve" &&
    rows.some((pc) => pc.id !== id && !nz(pc.rejected_at) && String(pc.url).toLowerCase() === String(target.url).toLowerCase())
  ) {
    // The unique index on lower(url) where rejected_at is null, in Postgres.
    raise("CONFLICT: that place is already listed or waiting for review");
  }
  const now = nowIso();
  Object.assign(target, {
    approved_at: decision === "approve" ? now : null,
    approved_by: decision === "approve" ? uid : null,
    rejected_at: decision === "reject" ? now : null,
    rejected_reason: decision === "reject" ? reason : null,
    updated_at: now,
  });
  store.persist("promotion_channels");
  writeAudit(store, {
    actor_id: uid,
    actor_role: "admin",
    action: decision === "approve" ? "promotion.channel_approved" : "promotion.channel_rejected",
    entity_type: "promotion_channel",
    entity_id: id,
    reason,
    metadata: { decision },
  });
  return adminChannelJson(store, target);
}

function adminSetActive(store: MockStore, params: Record<string, unknown>, uid: string | null, h: PromoteMockHelpers) {
  const allowed = h.hasScope("platform");
  if (params.p_active !== true && params.p_active !== false) raise("VALIDATION_FAILED: say whether the place is active");
  const reason = nz(String(params.p_reason ?? "").trim());
  if (!reason || reason.length < PROMOTE_LIMITS.reasonMin) {
    raise("REASON_REQUIRED: say why this place is being switched on or off");
  }
  if (reason && reason.length > PROMOTE_LIMITS.reasonMax) raise("VALIDATION_FAILED: a reason is at most 300 characters");
  if (!allowed) raise(scopeRefusal(store, uid));

  const id = String(params.p_id ?? "");
  const row = store.rows("promotion_channels").find((pc) => pc.id === id);
  if (!row) raise("NOT_FOUND: no such place");
  const target = row as Row;
  const active = params.p_active === true;
  target.is_active = active;
  target.updated_at = nowIso();
  store.persist("promotion_channels");
  writeAudit(store, {
    actor_id: uid,
    actor_role: "admin",
    action: active ? "promotion.channel_enabled" : "promotion.channel_disabled",
    entity_type: "promotion_channel",
    entity_id: id,
    reason,
    metadata: { is_active: active },
  });
  return adminChannelJson(store, target);
}

/** The pool's Promote language, for 237's share twin (`./promoteConnectionsRpc.ts`). */
export function promoteLanguageOf(store: MockStore, campaignId: string): string {
  return campaignLanguage(store, campaignId).language;
}

/* ═══════════════════════════════════════════════════════════════════════
 *  246 — INSIGHTS. Twins of `promote_insights`, `promote_admin_place_facts`
 *  and `promote_admin_save_place_facts`: the same refusals in the same
 *  order, the same snake_case JSON. The fit arithmetic is not here either —
 *  it runs once, in TypeScript, on what these return.
 * ═══════════════════════════════════════════════════════════════════════ */

const DAY_MS = 86_400_000;
const PAID_STATUSES = new Set(["paid_held", "released", "refunded", "partially_refunded", "charged_back"]);
const KEPT_STATUSES = new Set(["paid_held", "released"]);

const at = (value: unknown): number => Date.parse(String(value ?? ""));
const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

type PoolOrder = { learnerId: string; amountPaise: number; refundedPaise: number; paid: boolean; healthy: boolean };

/** Twin of `promote_pool_orders`. */
function poolOrders(store: MockStore, campaignId: string): PoolOrder[] {
  const sessions = new Set(store.rows("sessions").filter((s) => s.campaign_id === campaignId).map((s) => String(s.id)));
  return store
    .rows("payment_orders")
    .filter((o) => o.campaign_id === campaignId || (nz(o.session_id) !== null && sessions.has(String(o.session_id))))
    .map((o) => {
      const status = String(o.status ?? "");
      const refunded = num(o.refunded_paise, 0);
      return {
        learnerId: String(o.learner_id),
        amountPaise: num(o.amount_paise, 0),
        refundedPaise: refunded,
        paid: PAID_STATUSES.has(status),
        healthy: KEPT_STATUSES.has(status) && refunded === 0,
      };
    });
}

type JoinerPath = { userId: string; joinedAt: number; credited: string; path: string[] };

/** Twin of `promote_joiner_paths`: 228's last-touch rule, with every touch kept. */
function joinerPaths(store: MockStore, campaignId: string): JoinerPath[] {
  const campaign = campaignOf(store, campaignId);
  if (!campaign) return [];
  const windowMs = PROMOTE_LIMITS.attributionWindowDays * DAY_MS;
  const visits = store.rows("promotion_visits").filter((v) => v.campaign_id === campaignId);
  const out: JoinerPath[] = [];
  for (const m of store.rows("campaign_members").filter((r) => r.campaign_id === campaignId)) {
    const userId = nz(m.user_id);
    if (!userId || userId === campaign.originator_id || userId === nz(campaign.mentor_id)) continue;
    const joinedAt = at(m.joined_at);
    if (Number.isNaN(joinedAt)) continue;
    const touches = visits
      .filter((v) => v.visitor_id === userId)
      .map((v) => ({ ref: String(v.channel_ref), at: at(v.visited_at), id: num(v.id, 0) }))
      .filter((v) => !Number.isNaN(v.at) && v.at <= joinedAt && v.at >= joinedAt - windowMs)
      .sort((a, b) => a.at - b.at || a.id - b.id);
    const last = touches[touches.length - 1];
    if (!last) continue;
    out.push({ userId, joinedAt, credited: last.ref, path: touches.map((t) => t.ref) });
  }
  return out;
}

function isHealthy(mine: readonly PoolOrder[]): boolean {
  return mine.some((o) => o.healthy) && !mine.some((o) => o.paid && !o.healthy);
}

/** Twin of `promote_healthy_joins`. */
function healthyJoins(store: MockStore, campaignId: string): Map<string, number> {
  const orders = poolOrders(store, campaignId);
  const out = new Map<string, number>();
  for (const j of joinerPaths(store, campaignId)) {
    if (isHealthy(orders.filter((o) => o.learnerId === j.userId))) out.set(j.credited, (out.get(j.credited) ?? 0) + 1);
  }
  return out;
}

function insightSettings(store: MockStore): Row {
  return store.rows("promotion_insight_settings")[0] ?? {};
}

function placeTopics(store: MockStore, channelId: unknown): string[] {
  return store
    .rows("promotion_place_topics")
    .filter((t) => t.channel_id === channelId)
    .map((t) => String(t.concept_key))
    .sort(byText);
}

function factsOf(store: MockStore, channelId: unknown): Row | undefined {
  return store.rows("promotion_place_facts").find((f) => f.channel_id === channelId);
}

const nullableBool = (value: unknown): boolean | null => (value === true || value === "true" ? true : value === false || value === "false" ? false : null);
const nullableNum = (value: unknown): number | null =>
  value === null || value === undefined || value === "" || Number.isNaN(Number(value)) ? null : Number(value);

function insights(store: MockStore, params: Record<string, unknown>, uid: string | null, h: PromoteMockHelpers) {
  if (!uid) raise("UNAUTHENTICATED");
  if (!h.flagOn(PROMOTE_FLAG) || !h.flagOn(PROMOTE_INSIGHTS_FLAG)) raise("FEATURE_DISABLED");
  const campaignId = String(params.p_campaign_id ?? "");
  const found = campaignOf(store, campaignId);
  if (!found) raise("NOT_FOUND: no such pool");
  const c = found as Row;
  const staff = h.hasScope("platform");
  if (!staff && !isOrganizer(store, campaignId, uid)) {
    raise("FORBIDDEN: only this pool's organiser sees how its places are doing");
  }

  const verticalKey = String(c.vertical_key);
  const { language, source } = campaignLanguage(store, campaignId);
  const set = insightSettings(store);
  const minPeople = num(set.repeat_value_min_people, 3);

  // History: the same place on OTHER pools of this track.
  const allVisits = store.rows("promotion_visits");
  const siblings = new Set(
    store
      .rows("campaigns")
      .filter((oc) => oc.id !== campaignId && oc.vertical_key === verticalKey && allVisits.some((v) => v.campaign_id === oc.id))
      .map((oc) => String(oc.id)),
  );
  const history = new Map<string, { pools: Set<string>; visits: number }>();
  for (const v of allVisits) {
    const pool = String(v.campaign_id);
    if (!siblings.has(pool)) continue;
    const entry = history.get(String(v.channel_ref)) ?? { pools: new Set<string>(), visits: 0 };
    entry.pools.add(pool);
    entry.visits += 1;
    history.set(String(v.channel_ref), entry);
  }
  const healthyHistory = new Map<string, number>();
  for (const pool of siblings) {
    for (const [ref, n] of healthyJoins(store, pool)) healthyHistory.set(ref, (healthyHistory.get(ref) ?? 0) + n);
  }

  const places = store
    .rows("promotion_channels")
    .filter((pc) => listedRow(pc) && arr(pc.vertical_tags).includes(verticalKey))
    .sort(
      (a, b) =>
        num(b.sort_weight, 100) - num(a.sort_weight, 100) ||
        byText(String(a.name).toLowerCase(), String(b.name).toLowerCase()) ||
        byText(String(a.id), String(b.id)),
    )
    .map((pc) => {
      const ref = `ch_${String(pc.id)}`;
      const f = factsOf(store, pc.id);
      const hist = history.get(ref);
      return {
        id: pc.id,
        ref,
        name: pc.name,
        kind: pc.kind,
        languages: arr(pc.languages),
        sort_weight: num(pc.sort_weight, 100),
        join_mode: pc.join_mode ?? "open",
        topics: placeTopics(store, pc.id),
        links_allowed: nullableBool(f?.links_allowed),
        member_count: nullableNum(f?.member_count),
        last_activity_at: nz(f?.last_activity_at),
        last_verified_at: nz(f?.last_verified_at),
        activity_note: nz(f?.activity_note),
        history: { pools: hist?.pools.size ?? 0, visits: hist?.visits ?? 0, healthy: healthyHistory.get(ref) ?? 0 },
      };
    });

  // This pool's funnel, per place.
  const visits = allVisits.filter((v) => v.campaign_id === campaignId);
  const refs = new Map<string, { visits: number; visitors: Set<string> }>();
  for (const v of visits) {
    const entry = refs.get(String(v.channel_ref)) ?? { visits: 0, visitors: new Set<string>() };
    entry.visits += 1;
    const who = nz(v.visitor_id);
    if (who) entry.visitors.add(who);
    refs.set(String(v.channel_ref), entry);
  }

  const orders = poolOrders(store, campaignId);
  const sessions = store.rows("sessions").filter((s) => s.campaign_id === campaignId).map((s) => String(s.id));
  const sessionSet = new Set(sessions);
  const joiners = joinerPaths(store, campaignId);

  type Place = {
    joins: number; multi: number; paid: number; captured: number; refunded: number; refundedPaise: number;
    healthy: number; healthyPaise: number; attended: number; completed: number; repeatBuyers: number; repeatValue: number;
  };
  const perPlace = new Map<string, Place>();
  const assists = new Map<string, Set<string>>();
  for (const j of joiners) {
    const mine = orders.filter((o) => o.learnerId === j.userId);
    const attended = sessions.some(
      (sid) =>
        store.rows("session_participants").some((sp) => sp.session_id === sid && sp.user_id === j.userId && bool(sp.attended)) ||
        store.rows("live_attendance").some((la) => la.session_id === sid && la.user_id === j.userId),
    );
    const completed = store.rows("certificates").some((ce) => sessionSet.has(String(ce.session_id)) && ce.learner_id === j.userId);
    const repeat = store
      .rows("payment_orders")
      .filter(
        (po) =>
          po.learner_id === j.userId &&
          KEPT_STATUSES.has(String(po.status ?? "")) &&
          num(po.refunded_paise, 0) === 0 &&
          at(po.paid_at) > j.joinedAt &&
          po.campaign_id !== campaignId &&
          !(nz(po.session_id) !== null && sessionSet.has(String(po.session_id))),
      )
      .reduce((n, po) => n + num(po.amount_paise, 0), 0);

    const p = perPlace.get(j.credited) ?? {
      joins: 0, multi: 0, paid: 0, captured: 0, refunded: 0, refundedPaise: 0,
      healthy: 0, healthyPaise: 0, attended: 0, completed: 0, repeatBuyers: 0, repeatValue: 0,
    };
    p.joins += 1;
    if (j.path.length > 1) p.multi += 1;
    if (mine.some((o) => o.paid)) p.paid += 1;
    p.captured += mine.filter((o) => o.paid).reduce((n, o) => n + o.amountPaise, 0);
    if (mine.some((o) => o.paid && !o.healthy)) p.refunded += 1;
    p.refundedPaise += mine.reduce((n, o) => n + o.refundedPaise, 0);
    if (isHealthy(mine)) p.healthy += 1;
    p.healthyPaise += mine.filter((o) => o.healthy).reduce((n, o) => n + o.amountPaise, 0);
    if (attended) p.attended += 1;
    if (completed) p.completed += 1;
    if (repeat > 0) p.repeatBuyers += 1;
    p.repeatValue += repeat;
    perPlace.set(j.credited, p);

    for (const ref of j.path) {
      if (ref === j.credited) continue;
      const who = assists.get(ref) ?? new Set<string>();
      who.add(j.userId);
      assists.set(ref, who);
    }
  }

  // #120: each applicant credited to the last place before their application.
  const windowMs = PROMOTE_LIMITS.attributionWindowDays * DAY_MS;
  const applicants = new Map<string, { ref: string; approved: boolean }>();
  const submissions = store
    .rows("verification_submissions")
    .filter((vs) => visits.some((v) => v.visitor_id === vs.user_id))
    .sort(
      (a, b) =>
        byText(String(a.user_id), String(b.user_id)) ||
        Number(b.status === "approved") - Number(a.status === "approved") ||
        at(a.created_at) - at(b.created_at),
    );
  for (const vs of submissions) {
    const userId = String(vs.user_id);
    if (applicants.has(userId)) continue;
    const created = at(vs.created_at);
    const touch = visits
      .filter((v) => v.visitor_id === userId)
      .map((v) => ({ ref: String(v.channel_ref), at: at(v.visited_at), id: num(v.id, 0) }))
      .filter((v) => !Number.isNaN(v.at) && v.at <= created && v.at >= created - windowMs)
      .sort((a, b) => b.at - a.at || b.id - a.id)[0];
    if (touch) applicants.set(userId, { ref: touch.ref, approved: vs.status === "approved" });
  }
  const supply = new Map<string, { applied: number; approved: number }>();
  for (const a of applicants.values()) {
    const s = supply.get(a.ref) ?? { applied: 0, approved: 0 };
    s.applied += 1;
    if (a.approved) s.approved += 1;
    supply.set(a.ref, s);
  }
  const mentorId = nz(c.mentor_id);
  const partnerRef =
    c.status === "mentor_accepted" && mentorId
      ? visits
          .filter((v) => v.visitor_id === mentorId)
          .map((v) => ({ ref: String(v.channel_ref), at: at(v.visited_at), id: num(v.id, 0) }))
          .sort((a, b) => b.at - a.at || b.id - a.id)[0]?.ref ?? null
      : null;

  const allRefs = new Set<string>([...refs.keys(), ...perPlace.keys(), ...assists.keys(), ...supply.keys()]);
  const nameOf = (ref: string): string | null => {
    if (ref.startsWith("ch_")) return nz(store.rows("promotion_channels").find((pc) => `ch_${String(pc.id)}` === ref)?.name);
    // An organiser's own place is named only to its owner (228).
    return nz(store.rows("promotion_my_channels").find((mc) => `my_${String(mc.id)}` === ref && mc.owner_id === uid)?.label);
  };
  const funnel = [...allRefs]
    .map((ref) => {
      const r = refs.get(ref);
      const p = perPlace.get(ref);
      const s = supply.get(ref);
      const buyers = p?.repeatBuyers ?? 0;
      const withheld = !staff && buyers >= 1 && buyers <= minPeople - 1;
      return {
        ref,
        name: nameOf(ref),
        own: ref.startsWith("my_"),
        visits: r?.visits ?? 0,
        visitors: r?.visitors.size ?? 0,
        joins: p?.joins ?? 0,
        assists: assists.get(ref)?.size ?? 0,
        multi_touch_joins: p?.multi ?? 0,
        paid: p?.paid ?? 0,
        captured_paise: p?.captured ?? 0,
        refunded: p?.refunded ?? 0,
        refunded_paise: p?.refundedPaise ?? 0,
        healthy: p?.healthy ?? 0,
        healthy_paise: p?.healthyPaise ?? 0,
        attended: p?.attended ?? 0,
        completed: p?.completed ?? 0,
        repeat_buyers: buyers,
        repeat_value_withheld: withheld,
        repeat_value_paise: withheld ? null : p?.repeatValue ?? 0,
        partners_applied: s?.applied ?? 0,
        partners_approved: s?.approved ?? 0,
        partner_accepted: partnerRef === ref,
      };
    })
    .sort((a, b) => b.healthy - a.healthy || b.joins - a.joins || b.visits - a.visits || byText(a.ref, b.ref));

  const grouped = new Map<string, { path: string[]; credited: string; joiners: number }>();
  for (const j of joiners) {
    const key = `${j.path.join(",")}|${j.credited}`;
    const g = grouped.get(key) ?? { path: j.path, credited: j.credited, joiners: 0 };
    g.joiners += 1;
    grouped.set(key, g);
  }
  const paths = [...grouped.values()].sort(
    (a, b) => b.joiners - a.joiners || byText(a.credited, b.credited) || byText(a.path.join(","), b.path.join(",")),
  );

  return {
    campaign: {
      id: c.id,
      title: c.title,
      description: nz(c.description),
      mentor_outline: nz(c.mentor_outline),
      vertical_key: c.vertical_key,
      vertical_label: nz(store.rows("verticals").find((v) => v.key === c.vertical_key)?.label),
      status: c.status,
      has_partner: mentorId !== null,
      per_learner_paise: num(c.per_learner_paise, 0),
    },
    language,
    language_source: source,
    settings: {
      stale_after_days: num(set.stale_after_days, 90),
      stale_penalty: num(set.stale_penalty, 25),
      unknown_activity_penalty: num(set.unknown_activity_penalty, 5),
      min_sample_visits: num(set.min_sample_visits, 20),
      prior_visits: num(set.prior_visits, 10),
      history_boost_cap: num(set.history_boost_cap, 10),
      full_boost_rate_bp: num(set.full_boost_rate_bp, 1000),
      size_points_max: num(set.size_points_max, 5),
      repeat_value_min_people: minPeople,
    },
    places,
    funnel,
    paths,
    attribution_window_days: PROMOTE_LIMITS.attributionWindowDays,
    can_edit_facts: staff,
    generated_at: nowIso(),
  };
}

function adminPlaceFacts(store: MockStore, _params: Record<string, unknown>, uid: string | null, h: PromoteMockHelpers) {
  if (!h.hasScope("platform")) raise(scopeRefusal(store, uid));
  const places = store
    .rows("promotion_channels")
    .filter((pc) => nz(pc.approved_at) !== null && nz(pc.rejected_at) === null)
    .sort((a, b) => byText(String(a.name).toLowerCase(), String(b.name).toLowerCase()) || byText(String(a.id), String(b.id)))
    .map((pc) => {
      const f = factsOf(store, pc.id);
      return {
        id: pc.id,
        name: pc.name,
        kind: pc.kind,
        url: pc.url,
        vertical_tags: arr(pc.vertical_tags),
        languages: arr(pc.languages),
        is_active: bool(pc.is_active),
        posting_notes: nz(pc.posting_notes),
        links_allowed: nullableBool(f?.links_allowed),
        member_count: nullableNum(f?.member_count),
        last_activity_at: nz(f?.last_activity_at),
        last_verified_at: nz(f?.last_verified_at),
        activity_note: nz(f?.activity_note),
        updated_at: nz(f?.updated_at),
        topics: placeTopics(store, pc.id),
      };
    });
  const concepts = store
    .rows("demand_topic_concepts")
    .filter((dc) => bool(dc.active) && dc.kind !== "generic")
    .sort((a, b) => byText(String(a.label), String(b.label)) || byText(String(a.key), String(b.key)))
    .map((dc) => ({ key: dc.key, label: dc.label, kind: dc.kind }));
  return { places, concepts };
}

/** Normalised so a stored instant and a typed one compare equal, as jsonb does in 246. */
function instantOrNull(value: unknown): string | null {
  const text = nz(value);
  if (text === null) return null;
  const ms = Date.parse(text);
  if (Number.isNaN(ms)) raise("VALIDATION_FAILED: that is not a date and time");
  return new Date(ms).toISOString();
}

function adminSavePlaceFacts(store: MockStore, params: Record<string, unknown>, uid: string | null, h: PromoteMockHelpers) {
  if (!h.hasScope("platform")) raise(scopeRefusal(store, uid));
  const channelId = String(params.p_channel_id ?? "");
  const channel = store
    .rows("promotion_channels")
    .find((pc) => pc.id === channelId && nz(pc.approved_at) !== null && nz(pc.rejected_at) === null);
  if (!channel) raise("NOT_FOUND: no such place");
  const reason = nz(String(params.p_reason ?? "").trim());
  if (reason === null || reason.length < INSIGHT_LIMITS.reasonMin) raise("REASON_REQUIRED: say why these facts changed");

  const linksAllowed = nullableBool(params.p_links_allowed);
  const memberCount = nullableNum(params.p_member_count);
  if (memberCount !== null && memberCount < 0) raise("VALIDATION_FAILED: a member count cannot be negative");
  const lastActivity = instantOrNull(params.p_last_activity_at);
  if (lastActivity !== null && Date.parse(lastActivity) > Date.now() + DAY_MS) {
    raise("VALIDATION_FAILED: last activity cannot be in the future");
  }
  const lastVerified = instantOrNull(params.p_last_verified_at);
  if (lastVerified !== null && Date.parse(lastVerified) > Date.now() + DAY_MS) {
    raise("VALIDATION_FAILED: a check cannot be in the future");
  }
  const note = nz(String(params.p_activity_note ?? "").trim());
  if (note !== null && note.length > INSIGHT_LIMITS.noteMax) raise("VALIDATION_FAILED: a note is at most 300 characters");

  const topics = [...new Set(arr(params.p_topics ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean))].sort(byText);
  if (topics.length > INSIGHT_LIMITS.maxTopics) raise("VALIDATION_FAILED: a place has at most 20 topics");
  const usable = new Set(
    store
      .rows("demand_topic_concepts")
      .filter((dc) => bool(dc.active) && dc.kind !== "generic")
      .map((dc) => String(dc.key)),
  );
  const bad = topics.find((t) => !usable.has(t));
  if (bad !== undefined) raise(`VALIDATION_FAILED: ${bad} is not a topic a place can be about`);

  const existing = factsOf(store, channelId);
  const before = {
    links_allowed: nullableBool(existing?.links_allowed),
    member_count: nullableNum(existing?.member_count),
    last_activity_at: existing ? instantOrNull(existing.last_activity_at) : null,
    last_verified_at: existing ? instantOrNull(existing.last_verified_at) : null,
    activity_note: nz(existing?.activity_note),
    topics: placeTopics(store, channelId),
  };
  const after = {
    links_allowed: linksAllowed,
    member_count: memberCount,
    last_activity_at: lastActivity,
    last_verified_at: lastVerified,
    activity_note: note,
    topics,
  };
  if (existing && JSON.stringify(before) === JSON.stringify(after)) {
    return { channel_id: channelId, saved: false, unchanged: true };
  }

  const now = nowIso();
  const row: Row = {
    channel_id: channelId,
    links_allowed: linksAllowed,
    member_count: memberCount,
    last_activity_at: lastActivity,
    last_verified_at: lastVerified,
    activity_note: note,
    updated_by: uid,
    updated_at: now,
  };
  if (existing) Object.assign(existing, row);
  else store.rows("promotion_place_facts").push(row);
  store.persist("promotion_place_facts");

  const kept = store.rows("promotion_place_topics").filter((t) => t.channel_id !== channelId);
  store.rows("promotion_place_topics").length = 0;
  store.rows("promotion_place_topics").push(...kept, ...topics.map((concept_key) => ({ channel_id: channelId, concept_key })));
  store.persist("promotion_place_topics");

  writeAudit(store, {
    actor_id: uid,
    actor_role: "admin",
    action: "promotion.place_facts_saved",
    entity_type: "promotion_channel",
    entity_id: channelId,
    reason,
    metadata: { before, after },
  });
  return { channel_id: channelId, saved: true, unchanged: false };
}

/* ═══════════════════════════════════════════════════════════════════════
 *  DISPATCH
 * ═══════════════════════════════════════════════════════════════════════ */

export function promoteRpcMock(
  store: MockStore,
  name: string,
  params: Record<string, unknown>,
  uid: string | null,
  helpers: PromoteMockHelpers,
): RpcResult {
  try {
    switch (name) {
      case "promote_board": return ok(board(store, params, uid, helpers));
      case "promote_campaign_attribution": return ok(campaignAttribution(store, params, uid, helpers));
      case "promote_set_language": return ok(setLanguage(store, params, uid, helpers));
      case "promote_set_status": return ok(setStatus(store, params, uid, helpers));
      case "promote_add_my_channel": return ok(addMyChannel(store, params, uid, helpers));
      case "promote_remove_my_channel": return ok(removeMyChannel(store, params, uid, helpers));
      case "promote_suggest_channel": return ok(suggestChannel(store, params, uid, helpers));
      case "promote_record_visit": return ok(recordVisit(store, params, uid, helpers));
      case "promote_admin_list_channels": return ok(adminList(store, params, uid, helpers));
      case "promote_admin_save_channel": return ok(adminSave(store, params, uid, helpers));
      case "promote_admin_review_channel": return ok(adminReview(store, params, uid, helpers));
      case "promote_admin_set_active": return ok(adminSetActive(store, params, uid, helpers));
      case "promote_insights": return ok(insights(store, params, uid, helpers));
      case "promote_admin_place_facts": return ok(adminPlaceFacts(store, params, uid, helpers));
      case "promote_admin_save_place_facts": return ok(adminSavePlaceFacts(store, params, uid, helpers));
      default: return fail(`Mock RPC "${name}" is not implemented — extend src/lib/db/mock/promoteRpc.ts.`);
    }
  } catch (error) {
    if (error instanceof Raise) return fail(error.message);
    throw error;
  }
}
