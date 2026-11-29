import { randomBytes, scrypt as scryptCallback, timingSafeEqual, type ScryptOptions } from "crypto";

// `util.promisify(scryptCallback)` resolves, in this project's @types/node,
// to the 3-argument overload with no options — a known ambiguity across
// scrypt's multiple callback signatures. Wrapping by hand sidesteps it
// rather than fighting the overload set.
function scrypt(password: string, salt: Buffer, keylen: number, options: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(password, salt, keylen, options, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey);
    });
  });
}

const DEFAULT_N = 32_768;
const DEFAULT_R = 8;
const DEFAULT_P = 1;
const KEY_BYTES = 32;

export type ScryptCredential = {
  n: number;
  r: number;
  p: number;
  salt: Buffer;
  expected: Buffer;
};

export function parseTestLoginCredential(value: string): ScryptCredential | null {
  const [kind, nRaw, rRaw, pRaw, saltRaw, hashRaw, ...rest] = value.split("$");
  if (kind !== "scrypt" || rest.length > 0) return null;
  const n = Number(nRaw);
  const r = Number(rRaw);
  const p = Number(pRaw);
  if (!Number.isSafeInteger(n) || n < 16_384 || n > 1_048_576 || (n & (n - 1)) !== 0) return null;
  if (!Number.isSafeInteger(r) || r < 1 || r > 32) return null;
  if (!Number.isSafeInteger(p) || p < 1 || p > 16) return null;
  try {
    const salt = Buffer.from(saltRaw ?? "", "base64url");
    const expected = Buffer.from(hashRaw ?? "", "base64url");
    if (salt.length < 16 || expected.length !== KEY_BYTES) return null;
    return { n, r, p, salt, expected };
  } catch {
    return null;
  }
}

export async function verifyTestLoginPassword(password: string, encoded: string): Promise<boolean> {
  const parsed = parseTestLoginCredential(encoded);
  if (!parsed) return false;
  const actual = await scrypt(password, parsed.salt, parsed.expected.length, {
    N: parsed.n,
    r: parsed.r,
    p: parsed.p,
    maxmem: Math.max(64 * 1024 * 1024, 256 * parsed.n * parsed.r),
  });
  return actual.length === parsed.expected.length && timingSafeEqual(actual, parsed.expected);
}

export async function createTestLoginCredential(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, KEY_BYTES, {
    N: DEFAULT_N,
    r: DEFAULT_R,
    p: DEFAULT_P,
    maxmem: 128 * 1024 * 1024,
  });
  return [
    "scrypt",
    String(DEFAULT_N),
    String(DEFAULT_R),
    String(DEFAULT_P),
    salt.toString("base64url"),
    hash.toString("base64url"),
  ].join("$");
}
