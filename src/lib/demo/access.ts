/**
 * Short-lived HMAC token used to open the isolated stakeholder demo worker.
 * The production app mints it only while enableStakeholderDemo resolves ON;
 * the demo deployment validates it before exposing the CSV-backed personas.
 * No production auth token or production user id crosses this boundary.
 */
export const DEMO_ACCESS_COOKIE = "mp_demo_access";
export const DEMO_ACCESS_TTL_SECONDS = 15 * 60;

type DemoPayload = { iat: number; exp: number; nonce: string; purpose: "stakeholder_demo" };

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function textToBase64Url(value: string): string {
  return bytesToBase64Url(new TextEncoder().encode(value));
}

function base64UrlToText(value: string): string {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((value.length + 3) % 4);
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

async function hmac(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return bytesToBase64Url(new Uint8Array(signature));
}

function timingSafeTextEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i += 1) mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return mismatch === 0;
}

export async function createDemoAccessToken(secret: string, ttlSeconds = DEMO_ACCESS_TTL_SECONDS): Promise<string> {
  if (secret.length < 32) throw new Error("STAKEHOLDER_DEMO_SIGNING_SECRET must be at least 32 characters.");
  const now = Math.floor(Date.now() / 1000);
  const payload: DemoPayload = {
    iat: now,
    exp: now + Math.max(60, Math.min(ttlSeconds, 60 * 60)),
    nonce: crypto.randomUUID(),
    purpose: "stakeholder_demo",
  };
  const encoded = textToBase64Url(JSON.stringify(payload));
  return `${encoded}.${await hmac(secret, encoded)}`;
}

export async function verifyDemoAccessToken(token: string | null | undefined, secret: string): Promise<boolean> {
  if (!token || secret.length < 32) return false;
  const [encoded, supplied, extra] = token.split(".");
  if (!encoded || !supplied || extra) return false;
  const expected = await hmac(secret, encoded);
  if (!timingSafeTextEqual(supplied, expected)) return false;
  try {
    const payload = JSON.parse(base64UrlToText(encoded)) as Partial<DemoPayload>;
    const now = Math.floor(Date.now() / 1000);
    return payload.purpose === "stakeholder_demo" && typeof payload.exp === "number" && payload.exp > now && payload.exp <= now + 60 * 60;
  } catch {
    return false;
  }
}
