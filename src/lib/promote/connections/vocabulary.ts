/**
 * ═══════════════════════════════════════════════════════════════════════
 *  237 — PROMOTE CONNECTIONS. THE CLOSED SETS AND THE NUMBERS.
 * ═══════════════════════════════════════════════════════════════════════
 *  Shared by the boundary (Zod), the mock driver and the panel, so the
 *  three cannot drift from migration 237, which carries the same lists as
 *  CHECK constraints and the same numbers in its function bodies.
 *
 *  ⚠️  NO USER-FACING WORDS IN HERE (owner directive, 4 Oct 2026). What a
 *      platform is CALLED, how it is described, its help text and the post
 *      it shares in each language are DATA — `promotion_connection_platforms`,
 *      edited by platform staff through an audited function. This file keeps
 *      only keys, shapes and limits.
 *
 *  ⚠️  CLIENT-SAFE. The panel imports this; no server import may be added.
 */

/** The flag. A child of `enablePromoteChannels`; ships `rollout='none'`. */
export const PROMOTE_CONNECTIONS_FLAG = "enablePromoteChannelConnections";

/** Every platform the screen lists. Whether one can be CONNECTED is the registry's answer, not this list's. */
export const CONNECTION_PLATFORMS = [
  "telegram",
  "whatsapp_business",
  "facebook_page",
  "instagram",
  "x",
  "linkedin",
] as const;
export type ConnectionPlatform = (typeof CONNECTION_PLATFORMS)[number];

export const CONNECTION_STATUSES = ["active", "needs_reconnect", "disconnected"] as const;
export type ConnectionStatus = (typeof CONNECTION_STATUSES)[number];

export const SHARE_STATUSES = ["pending", "sent", "failed"] as const;
export type ShareStatus = (typeof SHARE_STATUSES)[number];

/** Each also written into migration 237; `connections.test.ts` pins the pairs. */
export const CONNECTION_LIMITS = {
  maxConnections: 10,
  sharesPerConnectionPerHour: 5,
  sharesPerOwnerPerHour: 30,
  inFlightSeconds: 120,
  labelMin: 2,
  labelMax: 120,
  credentialMax: 4096,
  /** In-process, per signed-in person: checking a credential calls the platform. */
  connectAttemptsPerWindow: 10,
  connectWindowSeconds: 600,
  copyLabelMax: 60,
  copyDescriptionMax: 600,
  copyHelpMax: 2000,
  reasonMin: 3,
  reasonMax: 300,
} as const;

/** A Telegram channel: its public @name, or the numeric id of a private one. Mirrors 237. */
export const TELEGRAM_TARGET_PATTERN = /^(@[A-Za-z][A-Za-z0-9_]{3,31}|-?[0-9]{5,20})$/;

/** A Telegram bot token as @BotFather issues it: the bot's id, a colon, the secret part. */
export const TELEGRAM_TOKEN_PATTERN = /^[0-9]{5,16}:[A-Za-z0-9_-]{30,80}$/;

/**
 * The shape migration 237 refuses in every text column, so a token pasted
 * into the name box is caught here first with a sentence, not a 500.
 */
export const CREDENTIAL_SHAPE = /[0-9]{5,16}:[A-Za-z0-9_-]{30,}/;

/** What the database keeps instead of a credential. */
export const SECRET_REF_PATTERN =
  /^(vault|aesgcm):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The purpose a credential is stored under: `promote.<platform>`. */
export function secretPurposeFor(platform: ConnectionPlatform): string {
  return `promote.${platform}`;
}

/** The link-only twin in "Your own channels", built from the channel the platform confirmed. */
export function telegramChannelLink(target: string, username: string | null): string | null {
  const name = username ?? (target.startsWith("@") ? target.slice(1) : null);
  if (name && /^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(name)) return `https://t.me/${name}`;
  const id = /^-100([0-9]{5,20})$/.exec(target);
  return id ? `https://t.me/c/${id[1]}` : null;
}
