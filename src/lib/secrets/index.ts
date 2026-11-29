/**
 * ═══════════════════════════════════════════════════════════════════════
 *  secrets() — which store holds a credential on THIS server
 * ═══════════════════════════════════════════════════════════════════════
 *  One decision, made by the database driver — the same switch that
 *  decides everything else (`DB_DRIVER`):
 *
 *    supabase        Supabase Vault (`./vault.ts`)
 *    mock, pglite    AES-256-GCM files (`./aesGcmFile.ts`), keyed by
 *                    CHANNEL_SECRETS_KEY, kept in CHANNEL_SECRETS_DIR
 *                    (default `.channel-secrets/`, git- and docker-ignored)
 *
 *  ⚠️  A REFERENCE ALWAYS GOES BACK TO THE STORE THAT MADE IT. `vault:` refs
 *      are only ever read by the Vault provider and `aesgcm:` refs by the
 *      file provider; `providerFor(ref)` refuses a ref this server cannot
 *      read instead of guessing.
 *
 *  ⚠️  SERVER ONLY. See ./types.ts.
 */
import { join } from "node:path";
import { DB_DRIVER } from "@/lib/db";
import { aesGcmFileProvider, parseSecretsKey } from "./aesGcmFile";
import { SecretsError, parseSecretRef, type SecretsProvider } from "./types";
import { vaultProvider } from "./vault";

export { SecretsError, parseSecretRef } from "./types";
export type { SecretRef, SecretsProvider, SecretProviderKind, SecretsErrorCode } from "./types";

let override: SecretsProvider | null = null;

function localProvider(): SecretsProvider {
  return aesGcmFileProvider({
    key: parseSecretsKey(process.env.CHANNEL_SECRETS_KEY),
    dir: process.env.CHANNEL_SECRETS_DIR?.trim() || join(process.cwd(), ".channel-secrets"),
  });
}

/** The store new credentials go into on this server. */
export function secrets(): SecretsProvider {
  if (override) return override;
  return DB_DRIVER === "supabase" ? vaultProvider() : localProvider();
}

/** The store that can read `ref` — the one that wrote it — or a refusal. */
export function providerFor(ref: string): SecretsProvider {
  const current = secrets();
  const parsed = parseSecretRef(ref);
  if (!parsed) throw new SecretsError("SECRET_NOT_FOUND", "No such credential.");
  if (parsed.kind !== current.kind) {
    throw new SecretsError("SECRETS_UNAVAILABLE", "That credential is held by a store this server does not use.");
  }
  return current;
}

/** Tests only. */
export function setSecretsProviderForTests(provider: SecretsProvider | null): void {
  override = provider;
}

/**
 * Replace anything credential-shaped, and any value given, with a marker.
 * For log lines and error text that might have passed near a credential —
 * a platform's error body can echo the request.
 */
export function redactCredentials(text: string, known: readonly string[] = []): string {
  let out = String(text ?? "");
  for (const value of known) {
    if (value && value.length >= 6) out = out.split(value).join("[redacted]");
  }
  return out
    .replace(/bot[0-9]{5,16}:[A-Za-z0-9_-]{20,}/g, "bot[redacted]")
    .replace(/[0-9]{5,16}:[A-Za-z0-9_-]{30,}/g, "[redacted]");
}
