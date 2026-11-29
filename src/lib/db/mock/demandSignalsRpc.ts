/**
 * ═══════════════════════════════════════════════════════════════════════
 *  Mock mirrors of migration 235 — campaign demand signals.
 * ═══════════════════════════════════════════════════════════════════════
 *  Kept out of `rpc.ts`, which gains one import and one group of `case`
 *  labels. Same refusals, same order (flag → caller → pool → authority →
 *  validation → write → audit), same snake_case JSON as the SQL, which
 *  `pglite/demandSignals.test.ts` compares on one sequence.
 *
 *  The mock cannot enforce RLS: these tables are reached only through these
 *  functions, never `.from()`, which is the shape the migration gives Postgres.
 */
import { createHash, randomUUID } from "crypto";
import type { MockStore, Row } from "./store";
import { DEMAND_SIGNALS_FLAG } from "@/lib/demandSignals/vocabulary";
import {
  DETECTED_CODES, REQUESTED_CODES, SCRIPT_CODES, VOCAB_LANGUAGE_CODES, excerptClean, hostOf, isPlatform,
  matchedTermsOk, platformOfUrl, signalUrlOk, vocabKeysOk, vocabTermOk,
} from "@/lib/demandSignals/dbRules";
import { CONCEPT_KINDS, LEXICON_KINDS } from "@/lib/demandSignals/vocabularyModel";

type RpcResult = { data: unknown; error: { message: string } | null };

export type DemandSignalsMockHelpers = {
  flagOn: (key: string) => boolean;
  hasScope: (scope: string) => boolean;
  isService: boolean;
  isAdmin: boolean;
};

export const DEMAND_SIGNALS_RPC_NAMES = [
  "demand_vocab_snapshot",
  "demand_vocab_admin_list",
  "demand_vocab_save_concept",
  "demand_vocab_save_term",
  "demand_vocab_save_lexicon",
  "demand_signals_board",
  "demand_signal_add",
  "demand_signal_import",
  "demand_signal_set_status",
  "demand_signal_set_source_status",
  "demand_signals_admin_list",
  "demand_signals_purge_expired",
] as const;

class Raise extends Error {}
const raise = (message: string): never => {
  throw new Raise(message);
};
const ok = (data: unknown): RpcResult => ({ data, error: null });
const fail = (message: string): RpcResult => ({ data: null, error: { message } });
const nowIso = () => new Date().toISOString();
const DAY = 86_400_000;

function nz(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v);
  return s === "" ? null : s;
}
function json<T>(v: unknown, fallback: T): T {
  if (typeof v === "string") {
    try {
      return JSON.parse(v) as T;
    } catch {
      return fallback;
    }
  }
  return (v ?? fallback) as T;
}
function arr(v: unknown): string[] {
  const parsed = json<unknown>(v, []);
  if (Array.isArray(parsed)) return parsed.map(String);
  if (typeof v === "string" && v.startsWith("{") && v.endsWith("}")) {
    return v.slice(1, -1).split(",").map((s) => s.trim()).filter(Boolean);
  }
  return [];
}
const bool = (v: unknown) => v === true || v === "true";
const num = (v: unknown, d = 0) => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? d : Number(v));
const expired = (r: Row) => Date.parse(String(r.expires_at ?? "")) <= Date.now();

function audit(store: MockStore, entry: Row): void {
  store.rows("audit_log").push({ id: store.autoId(), reason: null, metadata: {}, created_at: nowIso(), ...entry });
  store.persist("audit_log");
}

function campaign(store: MockStore, id: unknown): Row | null {
  return store.rows("campaigns").find((c) => c.id === id) ?? null;
}

/** Twin of `demand_signal_is_organizer`. */
function isOrganizer(store: MockStore, campaignId: unknown, uid: string | null): boolean {
  const c = campaign(store, campaignId);
  if (!c || !uid) return false;
  return c.originator_id === uid || (c.mentor_id === uid && c.status === "mentor_accepted");
}

function actorRole(store: MockStore, campaignId: unknown, uid: string | null, h: DemandSignalsMockHelpers): string {
  if (campaignId && isOrganizer(store, campaignId, uid)) {
    const role = store.rows("profiles").find((p) => p.id === uid)?.active_role;
    return role === "learner" || role === "mentor" ? String(role) : "learner";
  }
  return h.hasScope("platform") ? "admin" : "learner";
}

const scopeRefusal = (h: DemandSignalsMockHelpers) =>
  h.isAdmin ? "SCOPE_REQUIRED: this action needs the platform scope" : "FORBIDDEN";

/* ── the signal as every reader sees it (twin of demand_signal_row_json) ── */
function rowJson(r: Row, uid: string | null) {
  return {
    id: r.id, campaign_id: r.campaign_id, platform: r.platform, source_url: nz(r.source_url),
    source_host: nz(r.source_host), source_external_id: nz(r.source_external_id), excerpt: r.excerpt,
    language: r.language, language_confidence: r.language_confidence, script: r.script,
    requested_language: nz(r.requested_language), intent: r.intent, matched_terms: json(r.matched_terms, []),
    score: num(r.score), score_parts: json(r.score_parts, {}), opt_out: bool(r.opt_out), posted_at: nz(r.posted_at),
    entry_method: r.entry_method, connector: nz(r.connector), import_id: nz(r.import_id), status: r.status,
    status_changed_at: nz(r.status_changed_at), source_status: r.source_status, source_status_at: nz(r.source_status_at),
    seen_count: num(r.seen_count, 1), last_seen_at: r.last_seen_at, created_at: r.created_at, expires_at: r.expires_at,
    added_by_me: Boolean(uid && r.added_by === uid),
  };
}

function purgeCampaign(store: MockStore, campaignId: string): number {
  const rows = store.rows("campaign_demand_signals");
  const before = rows.length;
  for (let i = rows.length - 1; i >= 0; i--) if (rows[i]!.campaign_id === campaignId && expired(rows[i]!)) rows.splice(i, 1);
  const purged = before - rows.length;
  if (purged > 0) {
    store.persist("campaign_demand_signals");
    audit(store, {
      actor_id: null, actor_role: "system", action: "demand_signal.retention_purged", entity_type: "campaign",
      entity_id: campaignId, metadata: { purged, retention_days: 90 },
    });
  }
  return purged;
}

/* ── twin of demand_signal_insert ──────────────────────────────────── */
function insertSignal(
  store: MockStore, campaignId: string, s: Record<string, unknown>, method: string, connector: string | null,
  importId: string | null, actor: string | null,
): { id: string; created: boolean; seen_count: number } {
  if (!s || typeof s !== "object" || Array.isArray(s)) raise("VALIDATION_FAILED: a signal is an object");
  const platform = String(s.platform ?? "").trim().toLowerCase();
  const url = nz(String(s.source_url ?? "").trim());
  const excerpt = String(s.excerpt ?? "").trim();
  const language = String(s.language ?? "");
  const conf = String(s.language_confidence ?? "");
  const script = String(s.script ?? "");
  const requested = nz(s.requested_language);
  const intent = String(s.intent ?? "");
  const terms = s.matched_terms;
  const parts = s.score_parts ?? {};
  const external = nz(s.source_external_id);

  if (!isPlatform(platform)) raise("VALIDATION_FAILED: unknown platform");
  if (!url && platform !== "whatsapp") raise("VALIDATION_FAILED: a post needs its link; only a WhatsApp message may be added without one");
  if (url) {
    if (!signalUrlOk(url)) raise("VALIDATION_FAILED: that is not a link to a public post (profiles, shorteners and handles are refused)");
    if (platformOfUrl(url) !== platform) raise("VALIDATION_FAILED: the platform does not match the link");
  }
  if (excerpt.length < 8 || excerpt.length > 500) raise("VALIDATION_FAILED: an excerpt is between 8 and 500 characters");
  if (!excerptClean(excerpt)) {
    raise("CONTACT_DETAILS_NOT_ALLOWED: the excerpt still contains a link, a handle, an email address or a phone number");
  }
  if (!(DETECTED_CODES as readonly string[]).includes(language) || !["high", "low"].includes(conf) ||
      !(SCRIPT_CODES as readonly string[]).includes(script)) {
    raise("VALIDATION_FAILED: unknown language, confidence or script");
  }
  if (requested && !(REQUESTED_CODES as readonly string[]).includes(requested)) raise("VALIDATION_FAILED: unknown requested language");
  if (!["seeking", "offering", "unclear"].includes(intent)) raise("VALIDATION_FAILED: unknown intent");
  if (!matchedTermsOk(terms)) raise("VALIDATION_FAILED: a signal needs between one and twenty matched terms");
  if (!parts || typeof parts !== "object" || Array.isArray(parts) || JSON.stringify(parts).length > 8000) {
    raise("VALIDATION_FAILED: score parts are a small object");
  }
  if (external && !/^[A-Za-z0-9:_./-]{1,120}$/.test(external)) raise("VALIDATION_FAILED: unreadable external id");
  if (typeof s.score !== "number") raise("VALIDATION_FAILED: a score is a whole number from 1 to 100");
  const score = Math.round(Number(s.score));
  if (score < 1 || score > 100) raise("VALIDATION_FAILED: a score is a whole number from 1 to 100");
  if ("opt_out" in s && typeof s.opt_out !== "boolean") raise("VALIDATION_FAILED: opt_out is true or false");
  let posted: string | null = null;
  if (nz(s.posted_at)) {
    const t = Date.parse(String(s.posted_at));
    if (Number.isNaN(t)) raise("VALIDATION_FAILED: the posted date could not be read");
    if (t > Date.now() + DAY || t < Date.now() - 3650 * DAY) raise("VALIDATION_FAILED: the posted date is not plausible");
    posted = new Date(t).toISOString();
  }

  const textKey = createHash("md5").update(excerpt.replace(/\s+/g, " ").toLowerCase()).digest("hex");
  const rows = store.rows("campaign_demand_signals");
  const existing = rows.find((r) =>
    r.campaign_id === campaignId &&
    (url ? r.source_url === url : !nz(r.source_url) && r.platform === platform && r.text_key === textKey));
  if (existing) {
    existing.seen_count = Math.min(num(existing.seen_count, 1) + 1, 100000);
    existing.last_seen_at = nowIso();
    store.persist("campaign_demand_signals");
    return { id: String(existing.id), created: false, seen_count: num(existing.seen_count, 1) };
  }
  const now = new Date();
  const row: Row = {
    id: randomUUID(), campaign_id: campaignId, platform, source_url: url, source_host: hostOf(url),
    source_external_id: external, text_key: textKey, excerpt, language, language_confidence: conf, script,
    requested_language: requested, intent, matched_terms: terms, score, score_parts: parts,
    opt_out: s.opt_out === true, posted_at: posted, entry_method: method, connector, import_id: importId,
    status: "new", status_changed_at: null, status_changed_by: null, source_status: "unverified",
    source_status_at: null, added_by: actor, seen_count: 1, last_seen_at: now.toISOString(),
    created_at: now.toISOString(), expires_at: new Date(now.getTime() + 90 * DAY).toISOString(),
  };
  rows.push(row);
  store.persist("campaign_demand_signals");
  return { id: String(row.id), created: true, seen_count: 1 };
}

function calibration(rows: Row[]) {
  const bands: Array<{ band: string; ord: number; test: (s: number) => boolean }> = [
    { band: "strong", ord: 1, test: (s) => s >= 65 },
    { band: "good", ord: 2, test: (s) => s >= 40 && s < 65 },
    { band: "weak", ord: 3, test: (s) => s < 40 },
  ];
  return bands
    .map((b) => {
      const inBand = rows.filter((r) => b.test(num(r.score)));
      return {
        band: b.band, total: inBand.length,
        contacted: inBand.filter((r) => r.status === "contacted").length,
        joined: inBand.filter((r) => r.status === "joined").length,
        dismissed: inBand.filter((r) => r.status === "dismissed").length,
      };
    })
    .filter((b) => b.total > 0);
}

function importJson(i: Row, title?: string) {
  return {
    id: i.id, ...(title !== undefined ? { campaign_id: i.campaign_id, campaign_title: title } : {}), method: i.method,
    connector: nz(i.connector), status: i.status, received: num(i.received), added: num(i.added),
    duplicates: num(i.duplicates), not_relevant: num(i.not_relevant), refused: num(i.refused),
    source_results: json(i.source_results, []), created_at: i.created_at,
  };
}

/* ── the functions ─────────────────────────────────────────────────── */

function board(store: MockStore, p: Record<string, unknown>, uid: string | null, h: DemandSignalsMockHelpers) {
  if (!h.flagOn(DEMAND_SIGNALS_FLAG)) raise("FEATURE_DISABLED");
  if (!uid) raise("UNAUTHENTICATED");
  const c = campaign(store, p.p_campaign_id);
  if (!c) raise("NOT_FOUND: no such pool");
  const pool = c as Row;
  const organiser = isOrganizer(store, pool.id, uid);
  if (!organiser && !h.hasScope("platform")) raise("FORBIDDEN: only this pool's organiser sees who is asking for it");
  const live = store.rows("campaign_demand_signals").filter((r) => r.campaign_id === pool.id && !expired(r));
  const ordered = [...live].sort((a, b) =>
    Number(a.status === "dismissed") - Number(b.status === "dismissed") ||
    num(b.score) - num(a.score) ||
    String(b.posted_at ?? b.created_at).localeCompare(String(a.posted_at ?? a.created_at)) ||
    String(a.id).localeCompare(String(b.id)));
  const imports = store.rows("campaign_demand_imports").filter((i) => i.campaign_id === pool.id)
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, 5);
  return {
    campaign: {
      id: pool.id, title: pool.title, description: nz(pool.description), mentor_outline: nz(pool.mentor_outline),
      vertical_key: pool.vertical_key, status: pool.status, has_partner: Boolean(nz(pool.mentor_id)),
    },
    can_manage: organiser,
    read_only: !organiser,
    role: pool.originator_id === uid ? "originator" : organiser ? "partner" : "staff",
    signals: ordered.map((r) => rowJson(r, uid)),
    counts: {
      total: live.length,
      new: live.filter((r) => r.status === "new").length,
      contacted: live.filter((r) => r.status === "contacted").length,
      joined: live.filter((r) => r.status === "joined").length,
      dismissed: live.filter((r) => r.status === "dismissed").length,
    },
    imports: imports.map((i) => importJson(i)),
    calibration: calibration(live),
    retention_days: 90,
  };
}

function guardPool(store: MockStore, campaignId: unknown, uid: string | null, h: DemandSignalsMockHelpers, verb: string) {
  if (!h.flagOn(DEMAND_SIGNALS_FLAG)) raise("FEATURE_DISABLED");
  if (!uid) raise("UNAUTHENTICATED");
  const c = campaign(store, campaignId);
  if (!c) raise("NOT_FOUND: no such pool");
  const organiser = isOrganizer(store, (c as Row).id, uid);
  const staff = h.hasScope("platform");
  return { c: c as Row, organiser, staff, verb };
}

function add(store: MockStore, p: Record<string, unknown>, uid: string | null, h: DemandSignalsMockHelpers) {
  const { c, organiser, staff } = guardPool(store, p.p_campaign_id, uid, h, "add");
  if (!organiser && !staff) raise("FORBIDDEN: only this pool's organiser records who is asking for it");
  if (["expired", "cancelled"].includes(String(c.status))) raise("CAMPAIGN_CLOSED: this pool is over");
  const recent = store.rows("campaign_demand_signals").filter((r) =>
    r.added_by === uid && r.entry_method === "manual" && Date.parse(String(r.created_at)) > Date.now() - DAY).length;
  if (recent >= 100) raise("RATE_LIMITED: at most one hundred posts a day");
  purgeCampaign(store, String(c.id));
  const signal = json<Record<string, unknown>>(p.p_signal, {});
  const result = insertSignal(store, String(c.id), signal, "manual", null, null, uid);
  audit(store, {
    actor_id: uid, actor_role: actorRole(store, c.id, uid, h),
    action: result.created ? "demand_signal.added" : "demand_signal.seen_again",
    entity_type: "campaign_demand_signal", entity_id: result.id,
    metadata: { campaign_id: c.id, platform: signal.platform, language: signal.language, score: signal.score, seen_count: result.seen_count },
  });
  const row = store.rows("campaign_demand_signals").find((r) => r.id === result.id)!;
  return { created: result.created, signal: rowJson(row, uid) };
}

function importSignals(store: MockStore, p: Record<string, unknown>, uid: string | null, h: DemandSignalsMockHelpers) {
  if (!h.flagOn(DEMAND_SIGNALS_FLAG)) raise("FEATURE_DISABLED");
  if (!uid) raise("UNAUTHENTICATED");
  const method = String(p.p_method ?? "").trim().toLowerCase();
  const connector = nz(String(p.p_connector ?? "").trim().toLowerCase());
  if (!["import", "connector"].includes(method)) raise("VALIDATION_FAILED: an import is a staff import or a connector run");
  const c = campaign(store, p.p_campaign_id);
  if (!c) raise("NOT_FOUND: no such pool");
  const pool = c as Row;
  const organiser = isOrganizer(store, pool.id, uid);
  const staff = h.hasScope("platform");
  if (method === "import" && !staff) raise("FORBIDDEN: imports are made by platform staff");
  if (method === "connector" && !organiser && !staff) raise("FORBIDDEN: only this pool's organiser brings in posts for it");
  if (["expired", "cancelled"].includes(String(pool.status))) raise("CAMPAIGN_CLOSED: this pool is over");
  if ((method === "connector") !== (connector !== null)) raise("VALIDATION_FAILED: a connector run names its connector, and an import does not");
  if (connector && !/^[a-z0-9_]{2,40}$/.test(connector)) raise("VALIDATION_FAILED: unknown connector");
  const signals = json<unknown>(p.p_signals, null);
  if (!Array.isArray(signals) || signals.length > 200) raise("VALIDATION_FAILED: at most two hundred posts at a time");
  const summary = json<Record<string, unknown>>(p.p_summary, {});
  const sources = Array.isArray(summary.source_results) ? (summary.source_results as Record<string, unknown>[]) : null;
  if (!summary || typeof summary !== "object" || !sources || sources.length > 20) raise("VALIDATION_FAILED: unreadable run summary");
  const received = summary.received === undefined ? (signals as unknown[]).length : num(summary.received, -1);
  const notRelevant = num(summary.not_relevant, 0);
  const refused = num(summary.refused, 0);
  if (received < 0 || notRelevant < 0 || refused < 0 || received > 100000) raise("VALIDATION_FAILED: unreadable run summary");
  const recent = store.rows("campaign_demand_imports").filter((i) =>
    i.campaign_id === pool.id && Date.parse(String(i.created_at)) > Date.now() - DAY).length;
  if (recent >= 20) raise("RATE_LIMITED: at most twenty imports a day for one pool");

  const list = sources as Record<string, unknown>[];
  const status = !list.some((s) => s.ok === false) ? "succeeded" : list.some((s) => s.ok === true) ? "partial" : "failed";
  purgeCampaign(store, String(pool.id));
  const importRow: Row = {
    id: randomUUID(), campaign_id: pool.id, method, connector, status, received, added: 0, duplicates: 0,
    not_relevant: notRelevant, refused, source_results: list, run_by: uid, created_at: nowIso(),
  };
  store.rows("campaign_demand_imports").push(importRow);
  let added = 0;
  let dupes = 0;
  for (const s of signals as Record<string, unknown>[]) {
    const r = insertSignal(store, String(pool.id), s, method, connector, String(importRow.id), uid);
    if (r.created) added += 1; else dupes += 1;
  }
  importRow.added = added;
  importRow.duplicates = dupes;
  store.persist("campaign_demand_imports");
  audit(store, {
    actor_id: uid, actor_role: actorRole(store, pool.id, uid, h), action: "demand_signal.imported",
    entity_type: "campaign_demand_import", entity_id: importRow.id,
    metadata: { campaign_id: pool.id, method, connector, status, received, added, duplicates: dupes, not_relevant: notRelevant, refused },
  });
  return { import_id: importRow.id, status, received, added, duplicates: dupes, not_relevant: notRelevant, refused, source_results: list };
}

function liveSignal(store: MockStore, id: unknown): Row {
  const row = store.rows("campaign_demand_signals").find((r) => r.id === id && !expired(r));
  if (!row) raise("NOT_FOUND: no such signal");
  return row as Row;
}

function setStatus(store: MockStore, p: Record<string, unknown>, uid: string | null, h: DemandSignalsMockHelpers) {
  if (!h.flagOn(DEMAND_SIGNALS_FLAG)) raise("FEATURE_DISABLED");
  if (!uid) raise("UNAUTHENTICATED");
  const status = String(p.p_status ?? "").trim().toLowerCase();
  const reason = nz(String(p.p_reason ?? "").trim());
  if (!["new", "contacted", "joined", "dismissed"].includes(status)) raise("VALIDATION_FAILED: a status is new, contacted, joined or dismissed");
  if (reason && reason.length > 300) raise("VALIDATION_FAILED: a reason is at most 300 characters");
  const row = liveSignal(store, p.p_signal_id);
  const organiser = isOrganizer(store, row.campaign_id, uid);
  if (!organiser && !h.hasScope("platform")) raise("FORBIDDEN: only this pool's organiser records what happened");
  if (!organiser) {
    if (status !== "dismissed") raise("FORBIDDEN: staff may only dismiss a signal");
    if (!reason || reason.length < 3) raise("REASON_REQUIRED: say why this is being dismissed");
  }
  if (status === "contacted" && bool(row.opt_out)) raise("CONFLICT: the poster asked not to be contacted");
  if (row.status === status) return rowJson(row, uid);
  const from = row.status;
  row.status = status;
  row.status_changed_at = nowIso();
  row.status_changed_by = uid;
  store.persist("campaign_demand_signals");
  audit(store, {
    actor_id: uid, actor_role: actorRole(store, row.campaign_id, uid, h), action: "demand_signal.status_changed",
    entity_type: "campaign_demand_signal", entity_id: row.id, reason,
    metadata: { campaign_id: row.campaign_id, from, to: status },
  });
  return rowJson(row, uid);
}

function setSourceStatus(store: MockStore, p: Record<string, unknown>, uid: string | null, h: DemandSignalsMockHelpers) {
  if (!h.flagOn(DEMAND_SIGNALS_FLAG)) raise("FEATURE_DISABLED");
  if (!uid) raise("UNAUTHENTICATED");
  const status = String(p.p_source_status ?? "").trim().toLowerCase();
  if (!["unverified", "removed"].includes(status)) raise("VALIDATION_FAILED: the original is either there or removed");
  const row = liveSignal(store, p.p_signal_id);
  if (!isOrganizer(store, row.campaign_id, uid) && !h.hasScope("platform")) raise("FORBIDDEN: only this pool's organiser records that");
  if (!nz(row.source_url)) raise("VALIDATION_FAILED: this message never had a public link");
  if (row.source_status === status) return rowJson(row, uid);
  const from = row.source_status;
  row.source_status = status;
  row.source_status_at = nowIso();
  store.persist("campaign_demand_signals");
  audit(store, {
    actor_id: uid, actor_role: actorRole(store, row.campaign_id, uid, h), action: "demand_signal.source_status_changed",
    entity_type: "campaign_demand_signal", entity_id: row.id, metadata: { campaign_id: row.campaign_id, from, to: status },
  });
  return rowJson(row, uid);
}

function adminList(store: MockStore, p: Record<string, unknown>, uid: string | null, h: DemandSignalsMockHelpers) {
  if (!h.flagOn(DEMAND_SIGNALS_FLAG)) raise("FEATURE_DISABLED");
  const statusFilter = nz(String(p.p_status ?? "").trim().toLowerCase());
  if (statusFilter && !["new", "contacted", "joined", "dismissed"].includes(statusFilter)) raise("VALIDATION_FAILED: unknown status filter");
  if (!h.hasScope("platform")) raise(scopeRefusal(h));
  const campaignId = nz(p.p_campaign_id);
  const platform = nz(String(p.p_platform ?? "").trim().toLowerCase());
  const language = nz(String(p.p_language ?? "").trim());
  const campaigns = store.rows("campaigns");
  const live = store.rows("campaign_demand_signals").filter((r) => !expired(r) && (!campaignId || r.campaign_id === campaignId));
  const signals = live
    .filter((r) => (!platform || r.platform === platform) && (!language || r.language === language) && (!statusFilter || r.status === statusFilter))
    .sort((a, b) => num(b.score) - num(a.score) || String(b.created_at).localeCompare(String(a.created_at)))
    .slice(0, 200)
    .map((r) => ({ ...rowJson(r, uid), campaign_title: campaigns.find((c) => c.id === r.campaign_id)?.title ?? null }));
  const pools = campaigns
    .filter((c) => ["gathering_learners", "open_to_mentors", "mentor_accepted"].includes(String(c.status)))
    .map((c) => ({ id: c.id, title: c.title, vertical_key: c.vertical_key, status: c.status, created_at: c.created_at,
      signals: store.rows("campaign_demand_signals").filter((r) => r.campaign_id === c.id && !expired(r)).length }))
    .sort((a, b) => b.signals - a.signals || String(b.created_at).localeCompare(String(a.created_at)))
    .slice(0, 100)
    .map(({ created_at: _created, ...rest }) => rest);
  const imports = store.rows("campaign_demand_imports")
    .filter((i) => !campaignId || i.campaign_id === campaignId)
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
    .slice(0, 20)
    .map((i) => importJson(i, String(campaigns.find((c) => c.id === i.campaign_id)?.title ?? "")));
  return { signals, pools, imports, calibration: calibration(live), retention_days: 90 };
}

function purgeExpired(store: MockStore, uid: string | null, h: DemandSignalsMockHelpers) {
  const staff = h.hasScope("platform");
  if (!h.isService && !staff) raise("FORBIDDEN: retention runs as the platform");
  const rows = store.rows("campaign_demand_signals");
  const before = rows.length;
  for (let i = rows.length - 1; i >= 0; i--) if (expired(rows[i]!)) rows.splice(i, 1);
  const purged = before - rows.length;
  if (purged > 0) {
    store.persist("campaign_demand_signals");
    audit(store, {
      actor_id: uid, actor_role: staff ? "admin" : "system", action: "demand_signal.retention_purged",
      entity_type: "campaign_demand_signal", entity_id: null, metadata: { purged, retention_days: 90 },
    });
  }
  return { purged, retention_days: 90 };
}

/* ── the vocabulary ────────────────────────────────────────────────── */

function snapshot(store: MockStore) {
  const concepts = store.rows("demand_topic_concepts").filter((c) => bool(c.active ?? true));
  const activeKeys = new Set(concepts.map((c) => c.key));
  return {
    concepts: concepts
      .map((c) => ({ key: c.key, label: c.label, kind: c.kind, families: arr(c.families), implies: arr(c.implies), verticals: arr(c.verticals) }))
      .sort((a, b) => String(a.key).localeCompare(String(b.key))),
    terms: store.rows("demand_topic_terms")
      .filter((t) => bool(t.active ?? true) && activeKeys.has(t.concept_key))
      .map((t) => ({ concept_key: t.concept_key, term: t.term, language_code: t.language_code })),
    lexicon: store.rows("demand_lexicon_terms")
      .filter((l) => bool(l.active ?? true))
      .map((l) => ({ kind: l.kind, term: l.term, value: nz(l.value), weight: num(l.weight, 1), language_code: l.language_code })),
    loaded_at: nowIso(),
  };
}

function vocabAdminList(store: MockStore, h: DemandSignalsMockHelpers) {
  if (!h.hasScope("platform")) raise(scopeRefusal(h));
  const names = new Map(store.rows("profiles").map((p) => [p.id, p.full_name ?? null]));
  return {
    concepts: store.rows("demand_topic_concepts").map((c) => ({
      key: c.key, label: c.label, kind: c.kind, families: arr(c.families), implies: arr(c.implies), verticals: arr(c.verticals),
      active: bool(c.active ?? true), updated_at: c.updated_at, updated_by_name: names.get(c.updated_by) ?? null,
    })),
    terms: store.rows("demand_topic_terms").map((t) => ({
      id: t.id, concept_key: t.concept_key, term: t.term, language_code: t.language_code, active: bool(t.active ?? true),
      updated_at: t.updated_at, updated_by_name: names.get(t.updated_by) ?? null,
    })),
    lexicon: store.rows("demand_lexicon_terms").map((l) => ({
      id: l.id, kind: l.kind, term: l.term, value: nz(l.value), weight: num(l.weight, 1), language_code: l.language_code,
      active: bool(l.active ?? true), updated_at: l.updated_at, updated_by_name: names.get(l.updated_by) ?? null,
    })),
  };
}

function reasonOf(p: Record<string, unknown>): string {
  const reason = String(p.p_reason ?? "").trim();
  if (reason.length < 3) raise("REASON_REQUIRED: say why the vocabulary is changing");
  if (reason.length > 300) raise("VALIDATION_FAILED: a reason is at most 300 characters");
  return reason;
}

function saveConcept(store: MockStore, p: Record<string, unknown>, uid: string | null, h: DemandSignalsMockHelpers) {
  const reason = reasonOf(p);
  const key = String(p.p_key ?? "").trim().toLowerCase();
  const label = String(p.p_label ?? "").trim();
  const kind = String(p.p_kind ?? "").trim().toLowerCase();
  const families = arr(p.p_families ?? []);
  const implies = arr(p.p_implies ?? []);
  const verticals = arr(p.p_verticals ?? []);
  const active = p.p_active === undefined || p.p_active === null ? true : p.p_active === true;
  if (!/^[a-z][a-z0-9_]{1,59}$/.test(key)) raise("VALIDATION_FAILED: a concept key is lower-case letters, digits and underscores");
  if (label.length < 2 || label.length > 80) raise("VALIDATION_FAILED: a label is 2 to 80 characters");
  if (!(CONCEPT_KINDS as readonly string[]).includes(kind)) raise("VALIDATION_FAILED: unknown kind of concept");
  if (!vocabKeysOk(families) || !vocabKeysOk(implies) || !vocabKeysOk(verticals)) {
    raise("VALIDATION_FAILED: families, implications and tracks are short lower-case keys");
  }
  if (implies.includes(key)) raise("VALIDATION_FAILED: a concept cannot imply itself");
  const concepts = store.rows("demand_topic_concepts");
  if (implies.some((k) => !concepts.some((c) => c.key === k))) raise("VALIDATION_FAILED: it implies a concept that does not exist");
  if (verticals.some((k) => !store.rows("verticals").some((v) => v.key === k))) raise("VALIDATION_FAILED: that is not a track on this platform");
  if (!h.hasScope("platform")) raise(scopeRefusal(h));
  const before = concepts.find((c) => c.key === key);
  const now = nowIso();
  if (before) Object.assign(before, { label, kind, families, implies, verticals, active, updated_by: uid, updated_at: now });
  else concepts.push({ key, label, kind, families, implies, verticals, active, created_by: uid, updated_by: uid, created_at: now, updated_at: now });
  store.persist("demand_topic_concepts");
  audit(store, {
    actor_id: uid, actor_role: "admin", action: "demand_vocab.concept_saved", entity_type: "demand_topic_concept", entity_id: key, reason,
    metadata: { created: !before, after: { label, kind, families, implies, verticals, active } },
  });
  return { key, created: !before };
}

function saveTerm(store: MockStore, p: Record<string, unknown>, uid: string | null, h: DemandSignalsMockHelpers) {
  const reason = reasonOf(p);
  const id = nz(p.p_id);
  const concept = String(p.p_concept_key ?? "").trim().toLowerCase();
  const term = String(p.p_term ?? "").trim();
  const lang = String(p.p_language_code ?? "").trim();
  const active = p.p_active === undefined || p.p_active === null ? true : p.p_active === true;
  if (!vocabTermOk(term)) raise("VALIDATION_FAILED: a term is 1 to 80 characters");
  if (!(VOCAB_LANGUAGE_CODES as readonly string[]).includes(lang)) raise("VALIDATION_FAILED: unknown language");
  if (!store.rows("demand_topic_concepts").some((c) => c.key === concept)) raise("NOT_FOUND: no such concept");
  const terms = store.rows("demand_topic_terms");
  if (terms.some((t) => t.concept_key === concept && String(t.term).toLowerCase() === term.toLowerCase() && t.id !== id)) {
    raise("CONFLICT: that term is already listed for this concept");
  }
  if (!h.hasScope("platform")) raise(scopeRefusal(h));
  const now = nowIso();
  let row = id ? terms.find((t) => t.id === id) : undefined;
  if (id && !row) raise("NOT_FOUND: no such term");
  const before = row ? { ...row } : null;
  if (row) Object.assign(row, { concept_key: concept, term, language_code: lang, active, updated_by: uid, updated_at: now });
  else {
    row = { id: randomUUID(), concept_key: concept, term, language_code: lang, active, created_by: uid, updated_by: uid, created_at: now, updated_at: now };
    terms.push(row);
  }
  store.persist("demand_topic_terms");
  audit(store, {
    actor_id: uid, actor_role: "admin", action: "demand_vocab.term_saved", entity_type: "demand_topic_term", entity_id: row.id, reason,
    metadata: { created: !before, before: before ? { concept_key: before.concept_key, term: before.term, active: bool(before.active) } : null,
      after: { concept_key: concept, term, language_code: lang, active } },
  });
  return { id: row.id, concept_key: concept, term, language_code: lang, active };
}

function saveLexicon(store: MockStore, p: Record<string, unknown>, uid: string | null, h: DemandSignalsMockHelpers) {
  const reason = reasonOf(p);
  const id = nz(p.p_id);
  const kind = String(p.p_kind ?? "").trim().toLowerCase();
  const term = String(p.p_term ?? "").trim();
  const value = nz(String(p.p_value ?? "").trim().toLowerCase());
  const weight = num(p.p_weight, 1);
  const lang = String(p.p_language_code ?? "").trim();
  const active = p.p_active === undefined || p.p_active === null ? true : p.p_active === true;
  if (!(LEXICON_KINDS as readonly string[]).includes(kind)) raise("VALIDATION_FAILED: unknown kind of word list");
  if (!vocabTermOk(term)) raise("VALIDATION_FAILED: a term is 1 to 80 characters");
  if (value && !/^[a-z0-9_-]{1,60}$/.test(value)) raise("VALIDATION_FAILED: a value is a short lower-case key");
  if (weight < 0 || weight > 5) raise("VALIDATION_FAILED: a weight is between 0 and 5");
  if (!(VOCAB_LANGUAGE_CODES as readonly string[]).includes(lang)) raise("VALIDATION_FAILED: unknown language");
  if (kind.startsWith("ambiguous") && !store.rows("demand_topic_concepts").some((c) => c.key === value)) {
    raise("VALIDATION_FAILED: an ambiguous word names the concept it may mean");
  }
  const rows = store.rows("demand_lexicon_terms");
  if (rows.some((l) => l.kind === kind && String(l.term).toLowerCase() === term.toLowerCase() && (nz(l.value) ?? "") === (value ?? "") && l.id !== id)) {
    raise("CONFLICT: that word is already in this list");
  }
  if (!h.hasScope("platform")) raise(scopeRefusal(h));
  const now = nowIso();
  let row = id ? rows.find((l) => l.id === id) : undefined;
  if (id && !row) raise("NOT_FOUND: no such word");
  const created = !row;
  if (row) Object.assign(row, { kind, term, value, weight, language_code: lang, active, updated_by: uid, updated_at: now });
  else {
    row = { id: randomUUID(), kind, term, value, weight, language_code: lang, active, created_by: uid, updated_by: uid, created_at: now, updated_at: now };
    rows.push(row);
  }
  store.persist("demand_lexicon_terms");
  audit(store, {
    actor_id: uid, actor_role: "admin", action: "demand_vocab.lexicon_saved", entity_type: "demand_lexicon_term", entity_id: row.id, reason,
    metadata: { created, after: { kind, term, value, weight, language_code: lang, active } },
  });
  return { id: row.id, kind, term, value, weight, language_code: lang, active };
}

/* ═══════════════════════════════════════════════════════════════════════ */

export function demandSignalsRpcMock(
  store: MockStore,
  name: string,
  params: Record<string, unknown>,
  uid: string | null,
  helpers: DemandSignalsMockHelpers,
): RpcResult {
  try {
    switch (name) {
      case "demand_vocab_snapshot": return ok(snapshot(store));
      case "demand_vocab_admin_list": return ok(vocabAdminList(store, helpers));
      case "demand_vocab_save_concept": return ok(saveConcept(store, params, uid, helpers));
      case "demand_vocab_save_term": return ok(saveTerm(store, params, uid, helpers));
      case "demand_vocab_save_lexicon": return ok(saveLexicon(store, params, uid, helpers));
      case "demand_signals_board": return ok(board(store, params, uid, helpers));
      case "demand_signal_add": return ok(add(store, params, uid, helpers));
      case "demand_signal_import": return ok(importSignals(store, params, uid, helpers));
      case "demand_signal_set_status": return ok(setStatus(store, params, uid, helpers));
      case "demand_signal_set_source_status": return ok(setSourceStatus(store, params, uid, helpers));
      case "demand_signals_admin_list": return ok(adminList(store, params, uid, helpers));
      case "demand_signals_purge_expired": return ok(purgeExpired(store, uid, helpers));
      default: return fail(`Mock RPC "${name}" is not implemented — extend src/lib/db/mock/demandSignalsRpc.ts.`);
    }
  } catch (error) {
    if (error instanceof Raise) return fail(error.message);
    throw error;
  }
}
