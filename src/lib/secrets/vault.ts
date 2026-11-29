/**
 * 237 — the Supabase Vault provider for the secrets seam.
 *
 * Every call goes through `serviceStore()` to the server-only functions in
 * migration 237 (`secret_vault_put` / `_reveal` / `_destroy`), which wrap
 * `vault.create_secret` and `vault.decrypted_secrets` and check WHOSE secret
 * it is and WHAT it is for from its name.
 *
 * ⚠️  THE DRIVER'S ERROR IS DROPPED, NOT WRAPPED. A DataError carries the
 *     raw driver message, and an error path is exactly where a value would
 *     leak into a log. Only the code survives.
 */
import { serviceStore } from "@/lib/db";
import type { SecretsRepo } from "@/lib/db/repositories/secrets";
import { PURPOSE_PATTERN, SecretsError, parseSecretRef, type SecretRef, type SecretsProvider } from "./types";

function codeOf(error: unknown): string {
  return typeof error === "object" && error !== null && "code" in error ? String((error as { code: unknown }).code) : "";
}

function translate(error: unknown, fallback: "SECRET_NOT_FOUND" | "SECRET_STORE_FAILED"): SecretsError {
  const code = codeOf(error);
  if (code === "CONFIGURATION_MISSING") {
    return new SecretsError("SECRETS_UNAVAILABLE", "Credential storage is not available on this server.");
  }
  if (code === "NOT_FOUND") return new SecretsError("SECRET_NOT_FOUND", "No such credential.");
  return fallback === "SECRET_NOT_FOUND"
    ? new SecretsError("SECRET_NOT_FOUND", "No such credential.")
    : new SecretsError("SECRET_STORE_FAILED", "The credential store did not answer.");
}

export function vaultProvider(repo: () => SecretsRepo = () => serviceStore().secrets): SecretsProvider {
  return {
    kind: "vault",

    async put({ ownerId, purpose, value }) {
      if (!PURPOSE_PATTERN.test(purpose) || !value) {
        throw new SecretsError("SECRET_STORE_FAILED", "That credential could not be stored.");
      }
      let ref: string;
      try {
        ref = await repo().vaultPut(ownerId, purpose, value);
      } catch (error) {
        throw translate(error, "SECRET_STORE_FAILED");
      }
      const parsed = parseSecretRef(ref);
      if (!parsed || parsed.kind !== "vault") {
        throw new SecretsError("SECRET_STORE_FAILED", "The credential store answered with something unexpected.");
      }
      return `vault:${parsed.id}` as SecretRef;
    },

    async reveal({ ref, ownerId, purpose }) {
      const parsed = parseSecretRef(ref);
      if (!parsed || parsed.kind !== "vault") throw new SecretsError("SECRET_NOT_FOUND", "No such credential.");
      try {
        return await repo().vaultReveal(`vault:${parsed.id}`, ownerId, purpose);
      } catch (error) {
        throw translate(error, "SECRET_NOT_FOUND");
      }
    },

    async destroy(ref) {
      const parsed = parseSecretRef(ref);
      if (!parsed || parsed.kind !== "vault") return false;
      try {
        return await repo().vaultDestroy(`vault:${parsed.id}`);
      } catch (error) {
        throw translate(error, "SECRET_STORE_FAILED");
      }
    },
  };
}
