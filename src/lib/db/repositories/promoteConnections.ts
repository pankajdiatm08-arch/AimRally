/**
 * 237 — Promote connections: an organiser's own channel, connected with
 * their own credential, and the posts shared through it.
 *
 * ⚠️  RPC-ONLY, LIKE 228. The three tables have `for select` policies and
 *     no write privilege for any session; every write is a definer function.
 *
 * ⚠️  TWO CALLERS, TWO STORES. `board`, `disconnect` and `shareBegin` run as
 *     the signed-in person (`store()`). `connect`, `shareSecretRef` and
 *     `shareFinish` are server-only in Postgres and are called through
 *     `serviceStore()` by `src/lib/promote/connections/service.ts`, after it
 *     has authenticated the person and checked the credential with the
 *     platform. Called through `store()` they answer FORBIDDEN.
 *
 * ⚠️  EVERY CALL NAMES ITS FUNCTION AS A LITERAL `.rpc("…")`, so
 *     `contract.test.ts` can find each one in the migrations and the mock.
 */
import type {
  AdminPlatformCopy,
  AdminPlatformCopyInput,
  Connection,
  ConnectInput,
  ConnectionsBoard,
  DisconnectResult,
  PlatformCopy,
  ShareRecord,
  ShareSecretRef,
} from "@/lib/promote/connections/types";
import {
  CONNECTION_PLATFORMS,
  CONNECTION_STATUSES,
  SHARE_STATUSES,
  type ConnectionPlatform,
  type ConnectionStatus,
  type ShareStatus,
} from "@/lib/promote/connections/vocabulary";
import { assertOk, type Client } from "./support";

type ClientGetter = () => Promise<Client>;
type Raw = Record<string, unknown>;

const str = (v: unknown): string => (v == null ? "" : String(v));
const nullableStr = (v: unknown): string | null => (v == null || v === "" ? null : String(v));
const num = (v: unknown): number => (v == null || v === "" || Number.isNaN(Number(v)) ? 0 : Number(v));
const obj = (v: unknown): Raw => (v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : {});
const list = (v: unknown): Raw[] => (Array.isArray(v) ? (v as Raw[]) : []);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);

function templates(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [code, text] of Object.entries(obj(v))) if (typeof text === "string") out[code] = text;
  return out;
}

const platformOf = (v: unknown): ConnectionPlatform =>
  (CONNECTION_PLATFORMS as readonly string[]).includes(str(v)) ? (str(v) as ConnectionPlatform) : "telegram";
const statusOf = (v: unknown): ConnectionStatus =>
  (CONNECTION_STATUSES as readonly string[]).includes(str(v)) ? (str(v) as ConnectionStatus) : "disconnected";
const shareStatusOf = (v: unknown): ShareStatus =>
  (SHARE_STATUSES as readonly string[]).includes(str(v)) ? (str(v) as ShareStatus) : "failed";

function toConnection(r: Raw): Connection {
  return {
    id: str(r.id),
    platform: platformOf(r.platform),
    label: str(r.label),
    target: str(r.target),
    targetTitle: nullableStr(r.target_title),
    accountName: nullableStr(r.account_name),
    myChannelId: nullableStr(r.my_channel_id),
    myChannelRef: nullableStr(r.my_channel_ref),
    status: statusOf(r.status),
    lastErrorCode: nullableStr(r.last_error_code),
    connectedAt: str(r.connected_at),
    disconnectedAt: nullableStr(r.disconnected_at),
    lastSharedAt: nullableStr(r.last_shared_at),
    sharedHereAt: nullableStr(r.shared_here_at),
    sharesLastHour: num(r.shares_last_hour),
  };
}

function toPlatformCopy(r: Raw): PlatformCopy {
  return {
    platform: platformOf(r.platform),
    label: str(r.label),
    description: str(r.description),
    credentialLabel: str(r.credential_label),
    targetLabel: str(r.target_label),
    helpText: str(r.help_text),
    shareLanguages: strings(r.share_languages),
  };
}

function toShare(raw: unknown): ShareRecord {
  const r = obj(raw);
  const c = obj(r.connection);
  const cp = obj(r.campaign);
  return {
    shareId: str(r.share_id),
    created: r.created === true,
    status: shareStatusOf(r.status),
    dryRun: typeof r.dry_run === "boolean" ? r.dry_run : null,
    messageRef: nullableStr(r.message_ref),
    errorCode: nullableStr(r.error_code),
    createdAt: str(r.created_at),
    finishedAt: nullableStr(r.finished_at),
    connection: {
      id: str(c.id),
      platform: platformOf(c.platform),
      label: str(c.label),
      target: str(c.target),
      myChannelRef: nullableStr(c.my_channel_ref),
    },
    campaign: {
      id: str(cp.id),
      title: str(cp.title),
      perLearnerPaise: num(cp.per_learner_paise),
      verticalKey: str(cp.vertical_key),
      status: str(cp.status),
    },
    language: str(r.language) || "en",
    templates: templates(r.templates),
    sharesLastHour: num(r.shares_last_hour),
  };
}

function toAdminCopy(r: Raw): AdminPlatformCopy {
  const shareTemplates = templates(r.share_templates);
  return {
    ...toPlatformCopy({ ...r, share_languages: Object.keys(shareTemplates).sort() }),
    shareTemplates,
    updatedAt: nullableStr(r.updated_at),
    updatedByName: nullableStr(r.updated_by_name),
  };
}

export function promoteConnectionsRepo(client: ClientGetter) {
  return {
    /** The signed-in organiser's connections, the platform copy and the hourly counts. */
    async board(campaignId: string | null = null): Promise<ConnectionsBoard> {
      const sb = await client();
      const { data, error } = await sb.rpc("promote_connections_board", { p_campaign_id: campaignId });
      assertOk(error);
      const r = obj(data);
      const limits = obj(r.limits);
      return {
        connections: list(r.connections).map(toConnection),
        platforms: list(r.platforms).map(toPlatformCopy),
        sharesLastHour: num(r.shares_last_hour),
        limits: {
          maxConnections: num(limits.max_connections),
          sharesPerConnectionPerHour: num(limits.shares_per_connection_per_hour),
          sharesPerOwnerPerHour: num(limits.shares_per_owner_per_hour),
        },
      };
    },

    /** SERVER ONLY (serviceStore). After the platform has accepted the credential. */
    async connect(input: ConnectInput): Promise<Connection> {
      const sb = await client();
      const { data, error } = await sb.rpc("promote_connect_channel", {
        p_owner_id: input.ownerId,
        p_platform: input.platform,
        p_label: input.label,
        p_target: input.target,
        p_target_title: input.targetTitle,
        p_account_name: input.accountName,
        p_link_url: input.linkUrl,
        p_secret_ref: input.secretRef,
      });
      assertOk(error);
      return toConnection(obj(data));
    },

    /** The owner removes a connection. Works with the feature switched off. */
    async disconnect(id: string): Promise<DisconnectResult> {
      const sb = await client();
      const { data, error } = await sb.rpc("promote_disconnect_channel", { p_id: id });
      assertOk(error);
      const r = obj(data);
      return {
        id: str(r.id),
        status: "disconnected",
        changed: r.changed === true,
        previousSecretRef: nullableStr(r.previous_secret_ref),
      };
    },

    /** Authorises a share as the organiser; idempotent per key. */
    async shareBegin(connectionId: string, campaignId: string, idempotencyKey: string): Promise<ShareRecord> {
      const sb = await client();
      const { data, error } = await sb.rpc("promote_share_begin", {
        p_connection_id: connectionId,
        p_campaign_id: campaignId,
        p_idempotency_key: idempotencyKey,
      });
      assertOk(error);
      return toShare(data);
    },

    /** SERVER ONLY (serviceStore). The pointer to a pending share's credential. */
    async shareSecretRef(shareId: string): Promise<ShareSecretRef> {
      const sb = await client();
      const { data, error } = await sb.rpc("promote_share_secret_ref", { p_share_id: shareId });
      assertOk(error);
      const r = obj(data);
      return {
        secretRef: str(r.secret_ref),
        ownerId: str(r.owner_id),
        platform: platformOf(r.platform),
        target: str(r.target),
        purpose: str(r.purpose),
      };
    },

    /** SERVER ONLY (serviceStore). What the platform answered. Idempotent. */
    async shareFinish(
      shareId: string,
      outcome: { ok: boolean; messageRef: string | null; errorCode: string | null; dryRun: boolean },
    ): Promise<{ share: ShareRecord; previousSecretRef: string | null }> {
      const sb = await client();
      const { data, error } = await sb.rpc("promote_share_finish", {
        p_share_id: shareId,
        p_ok: outcome.ok,
        p_message_ref: outcome.messageRef,
        p_error_code: outcome.errorCode,
        p_dry_run: outcome.dryRun,
      });
      assertOk(error);
      const r = obj(data);
      return { share: toShare(r.share), previousSecretRef: nullableStr(r.previous_secret_ref) };
    },

    /** `platform` scope. Not gated on the flag — the words come first. */
    async adminPlatforms(): Promise<AdminPlatformCopy[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("promote_admin_connection_platforms");
      assertOk(error);
      return list(obj(data).platforms).map(toAdminCopy);
    },

    /** `platform` scope; audited with what changed. */
    async adminSavePlatform(platform: ConnectionPlatform, input: AdminPlatformCopyInput, reason: string): Promise<AdminPlatformCopy> {
      const sb = await client();
      const { data, error } = await sb.rpc("promote_admin_save_connection_platform", {
        p_platform: platform,
        p_label: input.label,
        p_description: input.description,
        p_credential_label: input.credentialLabel,
        p_target_label: input.targetLabel,
        p_help_text: input.helpText,
        p_share_templates: input.shareTemplates,
        p_reason: reason,
      });
      assertOk(error);
      return toAdminCopy(obj(data));
    },
  };
}

export type PromoteConnectionsRepo = ReturnType<typeof promoteConnectionsRepo>;
