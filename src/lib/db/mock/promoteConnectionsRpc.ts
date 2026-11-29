/**
 * ═══════════════════════════════════════════════════════════════════════
 *  Mock mirrors of migration 237 — Promote connections.
 * ═══════════════════════════════════════════════════════════════════════
 *  Kept out of `rpc.ts` like 228's twin (`./promoteRpc.ts`): that file gains
 *  one import and one group of `case` labels.
 *
 *  ⚠️  SAME REFUSALS, SAME ORDER, SAME SHAPE as the SQL. The PGlite test
 *      (`promoteConnections.test.ts`) drives one sequence through both.
 *
 *  ⚠️  THE MOCK HAS NO VAULT, exactly like PGlite. The `secret_vault_*`
 *      functions answer CONFIGURATION_MISSING, and a connection takes only
 *      an `aesgcm:` reference from the server's encrypted file store.
 */
import { randomUUID } from "crypto";
import type { MockStore, Row } from "./store";
import { PROMOTE_FLAG } from "@/lib/promote/vocabulary";
import { HTTPS_URL_PATTERN } from "@/lib/promote/urls";
import {
  CONNECTION_LIMITS,
  CONNECTION_PLATFORMS,
  CREDENTIAL_SHAPE,
  PROMOTE_CONNECTIONS_FLAG,
  SECRET_REF_PATTERN,
  TELEGRAM_TARGET_PATTERN,
} from "@/lib/promote/connections/vocabulary";

type RpcResult = { data: unknown; error: { message: string } | null };

export type PromoteConnectionsMockHelpers = {
  /** `rpc.ts`'s flag resolver, for any person — the twin of `feature_flag_for_user`. */
  flagFor: (key: string, userId: string | null) => boolean;
  hasScope: (scope: string) => boolean;
  isService: boolean;
  /** `promote_campaign_language` — the 228 twin, passed in rather than duplicated. */
  languageOf: (campaignId: string) => string;
};

export const PROMOTE_CONNECTIONS_RPC_NAMES = [
  "promote_connections_board",
  "promote_connect_channel",
  "promote_disconnect_channel",
  "promote_share_begin",
  "promote_share_secret_ref",
  "promote_share_finish",
  "secret_vault_put",
  "secret_vault_reveal",
  "secret_vault_destroy",
  "promote_admin_connection_platforms",
  "promote_admin_save_connection_platform",
] as const;

const ok = (data: unknown): RpcResult => ({ data, error: null });
const fail = (message: string): RpcResult => ({ data: null, error: { message } });

class Raise extends Error {}
const raise = (message: string): never => {
  throw new Raise(message);
};

const nowIso = (): string => new Date().toISOString();
const HOUR_MS = 60 * 60 * 1000;
const PLATFORMS = CONNECTION_PLATFORMS as readonly string[];
const VAULT_REF = /^vault:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function nz(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value);
  return text === "" ? null : text;
}

function templatesOf(value: unknown): Record<string, string> {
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
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) if (typeof v === "string") out[k] = v;
  return out;
}

/** Twin of 228's `promote_templates_ok`. */
function templatesShapeOk(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > 12) return false;
  return entries.every(
    ([key, text]) => /^[a-z]{2}$/.test(key) && typeof text === "string" && text.trim().length >= 1 && text.trim().length <= 2000,
  );
}

function bothFlagsFor(h: PromoteConnectionsMockHelpers, userId: string | null): boolean {
  return Boolean(userId) && h.flagFor(PROMOTE_FLAG, userId) && h.flagFor(PROMOTE_CONNECTIONS_FLAG, userId);
}

function requireService(h: PromoteConnectionsMockHelpers, message: string): void {
  if (!h.isService) raise(`FORBIDDEN: ${message}`);
}

function actorRole(store: MockStore, userId: string): string {
  const role = nz(store.rows("profiles").find((p) => p.id === userId)?.active_role) ?? "learner";
  return ["learner", "mentor", "admin"].includes(role) ? role : "learner";
}

function writeAudit(store: MockStore, entry: Row): void {
  store.rows("audit_log").push({ id: store.autoId(), reason: null, metadata: {}, created_at: nowIso(), ...entry });
  store.persist("audit_log");
}

function isOrganizer(store: MockStore, campaignId: string, uid: string | null): boolean {
  if (!uid) return false;
  const c = store.rows("campaigns").find((r) => r.id === campaignId);
  if (!c) return false;
  return c.originator_id === uid || (c.mentor_id === uid && c.status === "mentor_accepted");
}

function sharesOf(store: MockStore): Row[] {
  return store.rows("promotion_connection_shares");
}

function connectionsOf(store: MockStore): Row[] {
  return store.rows("promotion_channel_connections");
}

function withinHour(at: unknown, now = Date.now()): boolean {
  const t = Date.parse(String(at ?? ""));
  return !Number.isNaN(t) && t > now - HOUR_MS;
}

/** Twin of `promote_connection_json`. No secret_ref, by construction. */
function connectionJson(store: MockStore, id: string, campaignId: string | null) {
  const c = connectionsOf(store).find((r) => r.id === id);
  if (!c) return null;
  const shares = sharesOf(store).filter((s) => s.connection_id === id);
  const sentHere = campaignId
    ? shares
        .filter((s) => s.campaign_id === campaignId && s.status === "sent")
        .map((s) => String(s.finished_at ?? ""))
        .sort()
        .pop() ?? null
    : null;
  return {
    id: c.id,
    platform: c.platform,
    label: c.label,
    target: c.target,
    target_title: nz(c.target_title),
    account_name: nz(c.account_name),
    my_channel_id: nz(c.my_channel_id),
    my_channel_ref: nz(c.my_channel_id) ? `my_${String(c.my_channel_id)}` : null,
    status: c.status,
    last_error_code: nz(c.last_error_code),
    connected_at: c.connected_at,
    disconnected_at: nz(c.disconnected_at),
    last_shared_at: nz(c.last_shared_at),
    shared_here_at: nz(sentHere),
    shares_last_hour: shares.filter((s) => withinHour(s.created_at)).length,
  };
}

function platformsJson(store: MockStore) {
  return store
    .rows("promotion_connection_platforms")
    .slice()
    .sort((a, b) => {
      const rank = (r: Row) => (r.platform === "telegram" ? 0 : 1);
      return rank(a) - rank(b) || String(a.platform).localeCompare(String(b.platform));
    })
    .map((p) => ({
      platform: p.platform,
      label: p.label,
      description: p.description,
      credential_label: p.credential_label,
      target_label: p.target_label,
      help_text: p.help_text ?? "",
      share_languages: Object.keys(templatesOf(p.share_templates)).sort(),
    }));
}

/** Twin of `promote_share_json`. */
function shareJson(store: MockStore, shareId: string, created: boolean, h: PromoteConnectionsMockHelpers) {
  const s = sharesOf(store).find((r) => r.id === shareId);
  if (!s) return null;
  const c = connectionsOf(store).find((r) => r.id === s.connection_id) as Row;
  const cp = store.rows("campaigns").find((r) => r.id === s.campaign_id) as Row;
  const platform = store.rows("promotion_connection_platforms").find((p) => p.platform === c.platform);
  return {
    share_id: s.id,
    created,
    status: s.status,
    dry_run: s.dry_run ?? null,
    message_ref: nz(s.message_ref),
    error_code: nz(s.error_code),
    created_at: s.created_at,
    finished_at: nz(s.finished_at),
    connection: {
      id: c.id,
      platform: c.platform,
      label: c.label,
      target: c.target,
      my_channel_ref: nz(c.my_channel_id) ? `my_${String(c.my_channel_id)}` : null,
    },
    campaign: {
      id: cp.id,
      title: cp.title,
      per_learner_paise: Number(cp.per_learner_paise ?? 0),
      vertical_key: cp.vertical_key,
      status: cp.status,
    },
    language: h.languageOf(String(cp.id)),
    templates: templatesOf(platform?.share_templates),
    shares_last_hour: sharesOf(store).filter((x) => x.connection_id === c.id && withinHour(x.created_at)).length,
  };
}

/* ═══════════════════════════════════════════════════════════════════════
 *  THE FUNCTIONS
 * ═══════════════════════════════════════════════════════════════════════ */

function board(store: MockStore, params: Record<string, unknown>, uid: string | null, h: PromoteConnectionsMockHelpers) {
  if (!uid) raise("UNAUTHENTICATED");
  if (!bothFlagsFor(h, uid)) raise("FEATURE_DISABLED");
  const campaignId = nz(params.p_campaign_id);
  const connections = connectionsOf(store)
    .filter((c) => c.owner_id === uid && c.status !== "disconnected")
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)) || String(a.id).localeCompare(String(b.id)))
    .map((c) => connectionJson(store, String(c.id), campaignId));
  return {
    connections,
    platforms: platformsJson(store),
    shares_last_hour: sharesOf(store).filter((s) => s.owner_id === uid && withinHour(s.created_at)).length,
    limits: {
      max_connections: CONNECTION_LIMITS.maxConnections,
      shares_per_connection_per_hour: CONNECTION_LIMITS.sharesPerConnectionPerHour,
      shares_per_owner_per_hour: CONNECTION_LIMITS.sharesPerOwnerPerHour,
    },
  };
}

function connect(store: MockStore, params: Record<string, unknown>, h: PromoteConnectionsMockHelpers) {
  requireService(h, "a channel is connected by the server once it has checked the credential");
  const ownerId = nz(params.p_owner_id);
  if (!ownerId || !store.rows("profiles").some((p) => p.id === ownerId)) {
    raise("VALIDATION_FAILED: a connection belongs to somebody");
  }
  const owner = ownerId as string;
  if (!bothFlagsFor(h, owner)) raise("FEATURE_DISABLED");

  const platform = String(params.p_platform ?? "").trim().toLowerCase();
  const label = String(params.p_label ?? "").trim();
  const target = String(params.p_target ?? "").trim();
  const title = nz(String(params.p_target_title ?? "").trim());
  const account = nz(String(params.p_account_name ?? "").trim());
  const link = nz(String(params.p_link_url ?? "").trim());
  const ref = String(params.p_secret_ref ?? "").trim().toLowerCase();

  if (!PLATFORMS.includes(platform)) raise("VALIDATION_FAILED: unknown platform");
  if (platform !== "telegram") raise(`VALIDATION_FAILED: connecting ${platform} is not available yet`);
  if (label.length < CONNECTION_LIMITS.labelMin || label.length > CONNECTION_LIMITS.labelMax) {
    raise("VALIDATION_FAILED: a name is between 2 and 120 characters");
  }
  if (!TELEGRAM_TARGET_PATTERN.test(target)) raise("VALIDATION_FAILED: a Telegram channel is its @name or its numeric id");
  if ((title && title.length > 255) || (account && account.length > 120)) {
    raise("VALIDATION_FAILED: the channel title or bot name is too long");
  }
  if ([label, target, title ?? "", account ?? ""].some((t) => CREDENTIAL_SHAPE.test(t))) {
    raise("VALIDATION_FAILED: a credential cannot be stored as text");
  }
  if (link && !(link.length <= 500 && HTTPS_URL_PATTERN.test(link))) {
    raise("VALIDATION_FAILED: the channel link is not a complete https address");
  }
  if (!SECRET_REF_PATTERN.test(ref)) raise("VALIDATION_FAILED: that is not a credential reference");
  // No Vault here, as in PGlite.
  if (!ref.startsWith("aesgcm:")) {
    raise("VALIDATION_FAILED: this database has no Vault, so the server's encrypted store holds credentials");
  }
  const rows = connectionsOf(store);
  if (rows.some((c) => c.secret_ref === ref)) raise("CONFLICT: that credential is already attached to a connection");
  if (
    rows.some(
      (c) =>
        c.owner_id === owner && c.platform === platform && c.status === "active" &&
        String(c.target).toLowerCase() === target.toLowerCase(),
    )
  ) {
    raise("CONFLICT: that channel is already connected");
  }

  // The cap trigger. Checked before anything is written: in Postgres a
  // refusal here rolls back the "Your own channels" twin as well.
  if (rows.filter((c) => c.owner_id === owner && c.status === "active").length >= CONNECTION_LIMITS.maxConnections) {
    raise("CAPACITY_REACHED: you can connect up to 10 channels");
  }

  let mine: string | null = null;
  if (link) {
    const mineRows = store.rows("promotion_my_channels");
    const existing = mineRows.find((mc) => mc.owner_id === owner && String(mc.url).toLowerCase() === link.toLowerCase());
    if (existing) {
      mine = String(existing.id);
    } else if (mineRows.filter((mc) => mc.owner_id === owner).length < 50) {
      const now = nowIso();
      const id = randomUUID();
      mineRows.push({
        id, owner_id: owner, label, url: link, kind: "telegram", vertical_tags: [], languages: [],
        created_at: now, updated_at: now,
      });
      store.persist("promotion_my_channels");
      mine = id;
    }
  }

  const now = nowIso();
  const id = randomUUID();
  rows.push({
    id, owner_id: owner, platform, label, target, target_title: title, account_name: account,
    my_channel_id: mine, secret_ref: ref, status: "active", last_error_code: null,
    connected_at: now, disconnected_at: null, last_shared_at: null, created_at: now, updated_at: now,
  });
  store.persist("promotion_channel_connections");

  writeAudit(store, {
    actor_id: owner,
    actor_role: actorRole(store, owner),
    action: "promotion.connection_created",
    entity_type: "promotion_connection",
    entity_id: id,
    metadata: { platform, target, label, account_name: account, my_channel_id: mine, secret_store: "server_encrypted" },
  });
  return connectionJson(store, id, null);
}

function disconnect(store: MockStore, params: Record<string, unknown>, uid: string | null) {
  if (!uid) raise("UNAUTHENTICATED");
  const id = String(params.p_id ?? "");
  const row = connectionsOf(store).find((c) => c.id === id && c.owner_id === uid);
  if (!row) raise("NOT_FOUND: that is not one of your connections");
  const c = row as Row;
  if (c.status === "disconnected") {
    return { id: c.id, status: "disconnected", changed: false, secret_cleared: true, previous_secret_ref: null };
  }
  const previous = nz(c.secret_ref);
  const before = c.status;
  c.status = "disconnected";
  c.secret_ref = null;
  c.disconnected_at = nowIso();
  c.updated_at = nowIso();
  store.persist("promotion_channel_connections");
  writeAudit(store, {
    actor_id: uid,
    actor_role: actorRole(store, uid as string),
    action: "promotion.connection_removed",
    entity_type: "promotion_connection",
    entity_id: c.id,
    metadata: { platform: c.platform, target: c.target, previous_status: before, secret_cleared: true, erased_in_vault: false },
  });
  return { id: c.id, status: "disconnected", changed: true, secret_cleared: true, previous_secret_ref: previous };
}

function shareBegin(store: MockStore, params: Record<string, unknown>, uid: string | null, h: PromoteConnectionsMockHelpers) {
  if (!uid) raise("UNAUTHENTICATED");
  if (!bothFlagsFor(h, uid)) raise("FEATURE_DISABLED");
  const key = nz(params.p_idempotency_key);
  if (!key || !UUID.test(key)) raise("VALIDATION_FAILED: a share needs an idempotency key");
  const connId = String(params.p_connection_id ?? "");
  const campaignId = String(params.p_campaign_id ?? "");

  const conn = connectionsOf(store).find((c) => c.id === connId && c.owner_id === uid);
  if (!conn) raise("NOT_FOUND: that is not one of your connections");
  const campaign = store.rows("campaigns").find((c) => c.id === campaignId);
  if (!campaign) raise("NOT_FOUND: no such pool");
  if (!isOrganizer(store, campaignId, uid)) raise("FORBIDDEN: only this pool's organiser shares it");
  const c = conn as Row;

  const shares = sharesOf(store);
  const replay = shares.find((s) => s.owner_id === uid && s.idempotency_key === key);
  if (replay) {
    if (replay.connection_id !== c.id || replay.campaign_id !== campaignId) {
      raise("CONFLICT: that key was already used for a different share");
    }
    return shareJson(store, String(replay.id), false, h);
  }
  if (c.status !== "active") raise("CONFLICT: that channel is not connected; connect it again first");
  if (["expired", "cancelled"].includes(String((campaign as Row).status))) {
    raise("CONFLICT: this pool is closed, so there is nothing to share");
  }
  const now = Date.now();
  const inFlight = shares
    .filter(
      (s) =>
        s.connection_id === c.id && s.campaign_id === campaignId && s.status === "pending" &&
        Date.parse(String(s.created_at)) > now - CONNECTION_LIMITS.inFlightSeconds * 1000,
    )
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
  if (inFlight) return shareJson(store, String(inFlight.id), false, h);

  if (shares.filter((s) => s.connection_id === c.id && withinHour(s.created_at, now)).length >= CONNECTION_LIMITS.sharesPerConnectionPerHour) {
    raise("RATE_LIMITED: at most 5 posts an hour to one channel");
  }
  if (shares.filter((s) => s.owner_id === uid && withinHour(s.created_at, now)).length >= CONNECTION_LIMITS.sharesPerOwnerPerHour) {
    raise("RATE_LIMITED: at most 30 posts an hour across your channels");
  }

  const id = randomUUID();
  shares.push({
    id, connection_id: c.id, campaign_id: campaignId, owner_id: uid, idempotency_key: key,
    status: "pending", dry_run: null, message_ref: null, error_code: null,
    created_at: nowIso(), finished_at: null,
  });
  store.persist("promotion_connection_shares");
  return shareJson(store, id, true, h);
}

function shareSecretRef(store: MockStore, params: Record<string, unknown>, h: PromoteConnectionsMockHelpers) {
  requireService(h, "only the server reads a credential reference");
  const share = sharesOf(store).find((s) => s.id === params.p_share_id);
  if (!share) raise("NOT_FOUND: no such share");
  const s = share as Row;
  const c = connectionsOf(store).find((r) => r.id === s.connection_id) as Row;
  if (s.status !== "pending" || c.status !== "active" || !nz(c.secret_ref)) {
    raise("CONFLICT: that share is not waiting to be sent");
  }
  return {
    secret_ref: c.secret_ref,
    owner_id: c.owner_id,
    platform: c.platform,
    target: c.target,
    purpose: `promote.${String(c.platform)}`,
  };
}

function shareFinish(store: MockStore, params: Record<string, unknown>, h: PromoteConnectionsMockHelpers) {
  requireService(h, "only the server records what was posted");
  if (params.p_ok !== true && params.p_ok !== false) raise("VALIDATION_FAILED: say whether the post went out");
  const okFlag = params.p_ok === true;
  const msg = nz(String(params.p_message_ref ?? "").trim());
  const err = nz(String(params.p_error_code ?? "").trim().toUpperCase());
  if (msg && !/^[A-Za-z0-9_.:-]{1,64}$/.test(msg)) raise("VALIDATION_FAILED: unexpected message reference");
  if (err && !/^[A-Z][A-Z0-9_]{2,40}$/.test(err)) raise("VALIDATION_FAILED: unexpected error code");
  if (okFlag && err) raise("VALIDATION_FAILED: a post that went out has no error");

  const share = sharesOf(store).find((s) => s.id === params.p_share_id);
  if (!share) raise("NOT_FOUND: no such share");
  const s = share as Row;
  if (s.status !== "pending") return { share: shareJson(store, String(s.id), false, h), previous_secret_ref: null };

  const now = nowIso();
  s.status = okFlag ? "sent" : "failed";
  s.message_ref = okFlag ? msg : null;
  s.error_code = okFlag ? null : err ?? "SEND_FAILED";
  s.dry_run = params.p_dry_run === true ? true : params.p_dry_run === false ? false : null;
  s.finished_at = now;
  store.persist("promotion_connection_shares");

  const c = connectionsOf(store).find((r) => r.id === s.connection_id) as Row;
  let previous: string | null = null;
  if (okFlag) {
    c.last_shared_at = now;
    c.last_error_code = null;
  } else if (err === "TOKEN_REJECTED" && c.status === "active") {
    previous = nz(c.secret_ref);
    c.status = "needs_reconnect";
    c.secret_ref = null;
    c.last_error_code = err;
  } else {
    c.last_error_code = err ?? "SEND_FAILED";
  }
  c.updated_at = now;
  store.persist("promotion_channel_connections");

  writeAudit(store, {
    actor_id: s.owner_id,
    actor_role: actorRole(store, String(s.owner_id)),
    action: okFlag ? "promotion.connection_shared" : "promotion.connection_share_failed",
    entity_type: "promotion_connection",
    entity_id: c.id,
    metadata: {
      share_id: s.id, campaign_id: s.campaign_id, platform: c.platform, target: c.target,
      dry_run: s.dry_run, message_ref: okFlag ? msg : null, error_code: okFlag ? null : err ?? "SEND_FAILED",
      credential_cleared: previous !== null,
    },
  });
  return { share: shareJson(store, String(s.id), false, h), previous_secret_ref: previous };
}

function vaultPut(params: Record<string, unknown>, h: PromoteConnectionsMockHelpers) {
  requireService(h, "only the server stores a credential");
  if (!nz(params.p_owner_id)) raise("VALIDATION_FAILED: a credential belongs to somebody");
  if (!/^[a-z][a-z0-9_.]{2,60}$/.test(String(params.p_purpose ?? "").trim().toLowerCase())) {
    raise("VALIDATION_FAILED: say what the credential is for");
  }
  const value = params.p_value;
  if (typeof value !== "string" || value.length < 1 || value.length > CONNECTION_LIMITS.credentialMax) {
    raise("VALIDATION_FAILED: a credential is between 1 and 4096 characters");
  }
  return raise("CONFIGURATION_MISSING: Supabase Vault is not installed on this database");
}

function vaultReveal(params: Record<string, unknown>, h: PromoteConnectionsMockHelpers) {
  requireService(h, "only the server reads a credential");
  if (!VAULT_REF.test(String(params.p_ref ?? "").trim().toLowerCase())) raise("VALIDATION_FAILED: that is not a Vault reference");
  if (!nz(params.p_owner_id) || !/^[a-z][a-z0-9_.]{2,60}$/.test(String(params.p_purpose ?? "").trim().toLowerCase())) {
    raise("VALIDATION_FAILED: say whose credential it is and what it is for");
  }
  return raise("CONFIGURATION_MISSING: Supabase Vault is not installed on this database");
}

function vaultDestroy(params: Record<string, unknown>, h: PromoteConnectionsMockHelpers): boolean {
  requireService(h, "only the server deletes a credential");
  if (!VAULT_REF.test(String(params.p_ref ?? "").trim().toLowerCase())) raise("VALIDATION_FAILED: that is not a Vault reference");
  return false;
}

function isAdminUser(store: MockStore, uid: string | null): boolean {
  return Boolean(uid) && store.rows("role_memberships").some((r) => r.user_id === uid && r.role === "admin" && r.status === "active");
}

function scopeRefusal(store: MockStore, uid: string | null): string {
  return isAdminUser(store, uid) ? "SCOPE_REQUIRED: this action needs the platform scope" : "FORBIDDEN";
}

function adminPlatformJson(store: MockStore, p: Row) {
  const who = store.rows("profiles").find((r) => r.id === p.updated_by);
  return {
    platform: p.platform,
    label: p.label,
    description: p.description,
    credential_label: p.credential_label,
    target_label: p.target_label,
    help_text: p.help_text ?? "",
    share_templates: templatesOf(p.share_templates),
    updated_at: nz(p.updated_at),
    updated_by_name: nz(who?.full_name),
  };
}

function adminPlatforms(store: MockStore, uid: string | null, h: PromoteConnectionsMockHelpers) {
  if (!h.hasScope("platform")) raise(scopeRefusal(store, uid));
  const rows = store
    .rows("promotion_connection_platforms")
    .slice()
    .sort((a, b) => (a.platform === "telegram" ? 0 : 1) - (b.platform === "telegram" ? 0 : 1) || String(a.platform).localeCompare(String(b.platform)));
  return { platforms: rows.map((p) => adminPlatformJson(store, p)) };
}

function adminSavePlatform(store: MockStore, params: Record<string, unknown>, uid: string | null, h: PromoteConnectionsMockHelpers) {
  const allowed = h.hasScope("platform");
  const platform = String(params.p_platform ?? "").trim().toLowerCase();
  const label = String(params.p_label ?? "").trim();
  const description = String(params.p_description ?? "").trim();
  const credential = String(params.p_credential_label ?? "").trim();
  const targetLabel = String(params.p_target_label ?? "").trim();
  const help = String(params.p_help_text ?? "");
  const templates = params.p_share_templates ?? {};
  const reason = nz(String(params.p_reason ?? "").trim());
  const L = CONNECTION_LIMITS;

  if (!PLATFORMS.includes(platform)) raise("VALIDATION_FAILED: unknown platform");
  if ([label, credential, targetLabel].some((t) => t.length < 2 || t.length > L.copyLabelMax)) {
    raise("VALIDATION_FAILED: names are between 2 and 60 characters");
  }
  if (description.length < 2 || description.length > L.copyDescriptionMax) {
    raise("VALIDATION_FAILED: a description is between 2 and 600 characters");
  }
  if (help.length > L.copyHelpMax) raise("VALIDATION_FAILED: help text is at most 2000 characters");
  if (!templatesShapeOk(templates)) {
    raise('VALIDATION_FAILED: posts are {"<language>": "<text>"} with at most 2000 characters each');
  }
  if (Object.values(templates as Record<string, string>).some((t) => !/\{\{\s*url\s*\}\}/.test(t))) {
    raise("VALIDATION_FAILED: every post version needs {{url}}");
  }
  if (!reason || reason.length < L.reasonMin) raise("REASON_REQUIRED: say why the copy is changing");
  if (reason && reason.length > L.reasonMax) raise("VALIDATION_FAILED: a reason is at most 300 characters");
  if (!allowed) raise(scopeRefusal(store, uid));

  const row = store.rows("promotion_connection_platforms").find((p) => p.platform === platform);
  if (!row) raise("NOT_FOUND: no such platform");
  const p = row as Row;
  const before = { label: p.label, description: p.description, share_templates: templatesOf(p.share_templates) };
  const changed = [
    p.label !== label ? "label" : null,
    p.description !== description ? "description" : null,
    p.credential_label !== credential ? "credential_label" : null,
    p.target_label !== targetLabel ? "target_label" : null,
    (p.help_text ?? "") !== help ? "help_text" : null,
    JSON.stringify(templatesOf(p.share_templates)) !== JSON.stringify(templates) ? "share_templates" : null,
  ].filter(Boolean);
  Object.assign(p, {
    label, description, credential_label: credential, target_label: targetLabel, help_text: help,
    share_templates: templates, updated_by: uid, updated_at: nowIso(),
  });
  store.persist("promotion_connection_platforms");
  writeAudit(store, {
    actor_id: uid,
    actor_role: "admin",
    action: "promotion.connection_copy_updated",
    entity_type: "promotion_connection_platform",
    entity_id: platform,
    reason,
    metadata: { changed, before, after: { label, description, share_templates: templates } },
  });
  const out = adminPlatformJson(store, p);
  return {
    platform: out.platform, label: out.label, description: out.description,
    credential_label: out.credential_label, target_label: out.target_label,
    help_text: out.help_text, share_templates: out.share_templates, updated_at: out.updated_at,
  };
}

/* ═══════════════════════════════════════════════════════════════════════
 *  DISPATCH
 * ═══════════════════════════════════════════════════════════════════════ */

export function promoteConnectionsRpcMock(
  store: MockStore,
  name: string,
  params: Record<string, unknown>,
  uid: string | null,
  helpers: PromoteConnectionsMockHelpers,
): RpcResult {
  try {
    switch (name) {
      case "promote_connections_board": return ok(board(store, params, uid, helpers));
      case "promote_connect_channel": return ok(connect(store, params, helpers));
      case "promote_disconnect_channel": return ok(disconnect(store, params, uid));
      case "promote_share_begin": return ok(shareBegin(store, params, uid, helpers));
      case "promote_share_secret_ref": return ok(shareSecretRef(store, params, helpers));
      case "promote_share_finish": return ok(shareFinish(store, params, helpers));
      case "secret_vault_put": return ok(vaultPut(params, helpers));
      case "secret_vault_reveal": return ok(vaultReveal(params, helpers));
      case "secret_vault_destroy": return ok(vaultDestroy(params, helpers));
      case "promote_admin_connection_platforms": return ok(adminPlatforms(store, uid, helpers));
      case "promote_admin_save_connection_platform": return ok(adminSavePlatform(store, params, uid, helpers));
      default: return fail(`Mock RPC "${name}" is not implemented — extend src/lib/db/mock/promoteConnectionsRpc.ts.`);
    }
  } catch (error) {
    if (error instanceof Raise) return fail(error.message);
    throw error;
  }
}
