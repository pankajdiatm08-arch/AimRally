/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE LOCAL SECRET STORE — AES-256-GCM files, for the mock and PGlite
 * ═══════════════════════════════════════════════════════════════════════
 *  The database (CSV mock or in-process Postgres) keeps `aesgcm:<uuid>`.
 *  The value lives here, one file per secret, encrypted with a 256-bit key
 *  from CHANNEL_SECRETS_KEY that never touches the database at all.
 *
 *  ⚠️  ONLY FOR LOCAL DRIVERS. Production runs on Supabase and keeps
 *      secrets in Vault; `selectSecretsProvider` never picks this there.
 *
 *  ⚠️  THE OWNER AND PURPOSE ARE AUTHENTICATED, NOT JUST STORED. They are
 *      the GCM additional data, together with the id, so a file copied over
 *      another person's secret — or renamed to another reference — fails to
 *      decrypt rather than handing one person's token to another.
 *
 *  ⚠️  NO KEY, NO STORE. An unset or malformed key is SECRETS_UNAVAILABLE on
 *      every call (fail closed), never a default key a reviewer would have
 *      to notice.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { PURPOSE_PATTERN, SecretsError, parseSecretRef, type SecretRef, type SecretsProvider } from "./types";

type Envelope = {
  v: 1;
  alg: "A256GCM";
  /** First 16 hex of sha256(key): says which key wrote this, never the key. */
  kid: string;
  iv: string;
  tag: string;
  ct: string;
  owner: string;
  purpose: string;
  createdAt: string;
};

/** 32 bytes, as base64 (44 chars with padding, or 43 without) or as 64 hex characters. */
export function parseSecretsKey(raw: string | undefined | null): Buffer | null {
  const value = String(raw ?? "").trim();
  if (!value) return null;
  if (/^[0-9a-fA-F]{64}$/.test(value)) return Buffer.from(value, "hex");
  if (/^[A-Za-z0-9+/_-]{43}=?$/.test(value)) {
    const key = Buffer.from(value.replace(/-/g, "+").replace(/_/g, "/"), "base64");
    return key.length === 32 ? key : null;
  }
  return null;
}

function keyId(key: Buffer): string {
  return createHash("sha256").update(key).digest("hex").slice(0, 16);
}

function aad(id: string, owner: string, purpose: string): Buffer {
  return Buffer.from(`secret:v1|${id}|${owner}|${purpose}`, "utf8");
}

const OWNER = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function aesGcmFileProvider(options: { key: Buffer | null; dir: string }): SecretsProvider {
  const dir = resolve(options.dir);
  const key = options.key;

  function requireKey(): Buffer {
    if (!key || key.length !== 32) {
      throw new SecretsError(
        "SECRETS_UNAVAILABLE",
        "Credential storage is not configured on this server.",
      );
    }
    return key;
  }

  const fileOf = (id: string) => join(dir, `${id}.json`);

  return {
    kind: "aesgcm",

    async put({ ownerId, purpose, value }) {
      const k = requireKey();
      if (!OWNER.test(ownerId) || !PURPOSE_PATTERN.test(purpose) || !value || value.length > 4096) {
        throw new SecretsError("SECRET_STORE_FAILED", "That credential could not be stored.");
      }
      const id = randomUUID();
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", k, iv);
      cipher.setAAD(aad(id, ownerId.toLowerCase(), purpose));
      const ct = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
      const envelope: Envelope = {
        v: 1,
        alg: "A256GCM",
        kid: keyId(k),
        iv: iv.toString("base64"),
        tag: cipher.getAuthTag().toString("base64"),
        ct: ct.toString("base64"),
        owner: ownerId.toLowerCase(),
        purpose,
        createdAt: new Date().toISOString(),
      };
      try {
        await mkdir(dir, { recursive: true, mode: 0o700 });
        // Write-then-rename, so a crash never leaves a half-written file
        // that a later read would mistake for a corrupt secret.
        const tmp = join(dir, `${id}.json.${randomBytes(6).toString("hex")}.tmp`);
        await writeFile(tmp, JSON.stringify(envelope), { encoding: "utf8", mode: 0o600 });
        await rename(tmp, fileOf(id));
      } catch {
        throw new SecretsError("SECRET_STORE_FAILED", "That credential could not be stored.");
      }
      return `aesgcm:${id}` as SecretRef;
    },

    async reveal({ ref, ownerId, purpose }) {
      const k = requireKey();
      const parsed = parseSecretRef(ref);
      if (!parsed || parsed.kind !== "aesgcm") throw new SecretsError("SECRET_NOT_FOUND", "No such credential.");
      let envelope: Envelope;
      try {
        envelope = JSON.parse(await readFile(fileOf(parsed.id), "utf8")) as Envelope;
      } catch {
        throw new SecretsError("SECRET_NOT_FOUND", "No such credential.");
      }
      const owner = ownerId.toLowerCase();
      if (envelope.owner !== owner || envelope.purpose !== purpose) {
        throw new SecretsError("SECRET_NOT_FOUND", "No such credential.");
      }
      if (envelope.kid !== keyId(k)) {
        throw new SecretsError("SECRET_KEY_MISMATCH", "This credential was stored under a different key.");
      }
      try {
        const decipher = createDecipheriv("aes-256-gcm", k, Buffer.from(envelope.iv, "base64"));
        decipher.setAAD(aad(parsed.id, owner, purpose));
        decipher.setAuthTag(Buffer.from(envelope.tag, "base64"));
        return Buffer.concat([decipher.update(Buffer.from(envelope.ct, "base64")), decipher.final()]).toString("utf8");
      } catch {
        // A tampered or swapped file. Same answer as absent: nothing to use.
        throw new SecretsError("SECRET_NOT_FOUND", "No such credential.");
      }
    },

    async destroy(ref) {
      const parsed = parseSecretRef(ref);
      if (!parsed || parsed.kind !== "aesgcm") return false;
      try {
        await readFile(fileOf(parsed.id));
      } catch {
        return false;
      }
      await rm(fileOf(parsed.id), { force: true });
      return true;
    },
  };
}
