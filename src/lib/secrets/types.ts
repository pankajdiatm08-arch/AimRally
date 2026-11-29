/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE SECRETS SEAM — the one place a third-party credential is kept
 * ═══════════════════════════════════════════════════════════════════════
 *  A credential a person hands us (an organiser's Telegram bot token, 237)
 *  goes into a secret store and comes back out only on the server, only
 *  for the person it belongs to, and only for the purpose it was given for.
 *  The database keeps an opaque reference, never the value.
 *
 *    DB_DRIVER=supabase   Supabase Vault (`vault:<uuid>`), reached through
 *                         server-only RPCs in migration 237.
 *    local drivers        AES-256-GCM files run by this server
 *                         (`aesgcm:<uuid>`), keyed by CHANNEL_SECRETS_KEY.
 *
 *  ⚠️  SERVER ONLY. Nothing under src/lib/secrets may be imported by a
 *      client component, and no function here returns a value to a route
 *      that would send it to a browser.
 *
 *  ⚠️  NOTHING HERE LOGS A VALUE. Errors carry a code and a sentence that
 *      names no secret; the provider's own error is dropped, not wrapped,
 *      because a driver message is exactly where a value would leak.
 */

export type SecretProviderKind = "vault" | "aesgcm";

/** `vault:<uuid>` or `aesgcm:<uuid>` — what the database is allowed to hold. */
export type SecretRef = `${SecretProviderKind}:${string}`;

export type SecretsErrorCode =
  /** No store is configured, or it refused to work (missing key, missing Vault). */
  | "SECRETS_UNAVAILABLE"
  /** No such secret for this owner and purpose. */
  | "SECRET_NOT_FOUND"
  /** The secret exists but was written under a different key. */
  | "SECRET_KEY_MISMATCH"
  /** The store failed in a way that is not the caller's to fix. */
  | "SECRET_STORE_FAILED";

export class SecretsError extends Error {
  readonly code: SecretsErrorCode;
  constructor(code: SecretsErrorCode, message: string) {
    super(message);
    this.code = code;
    this.name = "SecretsError";
  }
}

export interface SecretsProvider {
  readonly kind: SecretProviderKind;
  /** Store a value for one person and one purpose. Returns the reference to keep. */
  put(input: { ownerId: string; purpose: string; value: string }): Promise<SecretRef>;
  /** The value, if `ref` is this person's secret for this purpose. Throws otherwise. */
  reveal(input: { ref: string; ownerId: string; purpose: string }): Promise<string>;
  /** Delete. Idempotent: an absent secret is `false`, not an error. */
  destroy(ref: string): Promise<boolean>;
}

const REF = /^(vault|aesgcm):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

export function parseSecretRef(ref: string): { kind: SecretProviderKind; id: string } | null {
  const m = REF.exec(String(ref).trim().toLowerCase());
  return m ? { kind: m[1] as SecretProviderKind, id: m[2]! } : null;
}

export const PURPOSE_PATTERN = /^[a-z][a-z0-9_.]{2,60}$/;
