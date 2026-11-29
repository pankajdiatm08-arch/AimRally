/**
 * 237 — Promote connections. The camelCase domain types the repository maps
 * rows into. Client-safe: types only.
 *
 * ⚠️  NONE OF THESE CARRIES A CREDENTIAL, AND ONLY `ShareSecretRef` CARRIES
 *     THE REFERENCE TO ONE. That type is produced by a server-only function
 *     and never leaves `src/lib/promote/connections/service.ts`.
 */
import type { ConnectionPlatform, ConnectionStatus, ShareStatus } from "./vocabulary";

/** What the panel says about one platform. Data, edited by platform staff. */
export type PlatformCopy = {
  platform: ConnectionPlatform;
  label: string;
  description: string;
  credentialLabel: string;
  targetLabel: string;
  helpText: string;
  /** Languages the platform has a post written in. */
  shareLanguages: string[];
};

export type Connection = {
  id: string;
  platform: ConnectionPlatform;
  label: string;
  /** `@name` or a numeric id. */
  target: string;
  targetTitle: string | null;
  /** The bot's public username, as the platform reported it. */
  accountName: string | null;
  myChannelId: string | null;
  /** `my_<id>` — what a shared post's link carries in `?src=`. */
  myChannelRef: string | null;
  status: ConnectionStatus;
  lastErrorCode: string | null;
  connectedAt: string;
  disconnectedAt: string | null;
  lastSharedAt: string | null;
  /** The last time THIS pool went out through this connection. */
  sharedHereAt: string | null;
  sharesLastHour: number;
};

export type ConnectionsBoard = {
  connections: Connection[];
  platforms: PlatformCopy[];
  sharesLastHour: number;
  limits: { maxConnections: number; sharesPerConnectionPerHour: number; sharesPerOwnerPerHour: number };
};

/** One share, as `promote_share_begin` / `promote_share_finish` describe it. */
export type ShareRecord = {
  shareId: string;
  created: boolean;
  status: ShareStatus;
  dryRun: boolean | null;
  messageRef: string | null;
  errorCode: string | null;
  createdAt: string;
  finishedAt: string | null;
  connection: { id: string; platform: ConnectionPlatform; label: string; target: string; myChannelRef: string | null };
  campaign: { id: string; title: string; perLearnerPaise: number; verticalKey: string; status: string };
  language: string;
  /** The platform's post, per language — data, filled by the Promote template code. */
  templates: Record<string, string>;
  sharesLastHour: number;
};

/** SERVER ONLY. The pointer to a share's credential. */
export type ShareSecretRef = {
  secretRef: string;
  ownerId: string;
  platform: ConnectionPlatform;
  target: string;
  purpose: string;
};

export type DisconnectResult = {
  id: string;
  status: "disconnected";
  changed: boolean;
  /** SERVER ONLY — the reference that was cleared, so the store can delete it. */
  previousSecretRef: string | null;
};

export type ConnectInput = {
  ownerId: string;
  platform: ConnectionPlatform;
  label: string;
  target: string;
  targetTitle: string | null;
  accountName: string | null;
  linkUrl: string | null;
  secretRef: string;
};

export type AdminPlatformCopy = PlatformCopy & {
  shareTemplates: Record<string, string>;
  updatedAt: string | null;
  updatedByName: string | null;
};

export type AdminPlatformCopyInput = {
  label: string;
  description: string;
  credentialLabel: string;
  targetLabel: string;
  helpText: string;
  shareTemplates: Record<string, string>;
};
