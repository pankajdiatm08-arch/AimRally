import { createHmac, timingSafeEqual } from "crypto";

const DEFAULT_TOLERANCE_SECONDS = 5 * 60;

export type SvixVerificationResult =
  | { ok: true; timestamp: number }
  | { ok: false; reason: "missing_header" | "bad_timestamp" | "timestamp_outside_tolerance" | "bad_secret" | "bad_signature" };

/**
 * Verify a Svix-signed webhook against the EXACT raw request body.
 *
 * The signature covers `${svix-id}.${svix-timestamp}.${rawBody}`. Parsing and
 * re-serialising JSON before verification changes the bytes and invalidates
 * the proof, so callers must pass `await request.text()` directly.
 */
export function verifySvixSignature(input: {
  rawBody: string;
  svixId: string | null;
  svixTimestamp: string | null;
  svixSignature: string | null;
  secret: string;
  nowSeconds?: number;
  toleranceSeconds?: number;
}): SvixVerificationResult {
  const id = input.svixId?.trim() ?? "";
  const rawTimestamp = input.svixTimestamp?.trim() ?? "";
  const header = input.svixSignature?.trim() ?? "";
  if (!id || !rawTimestamp || !header) return { ok: false, reason: "missing_header" };

  const timestamp = Number(rawTimestamp);
  if (!Number.isInteger(timestamp) || timestamp <= 0) {
    return { ok: false, reason: "bad_timestamp" };
  }

  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  const tolerance = Math.max(1, input.toleranceSeconds ?? DEFAULT_TOLERANCE_SECONDS);
  if (Math.abs(now - timestamp) > tolerance) {
    return { ok: false, reason: "timestamp_outside_tolerance" };
  }

  const encodedSecret = input.secret.startsWith("whsec_")
    ? input.secret.slice("whsec_".length)
    : input.secret;

  let key: Buffer;
  try {
    key = Buffer.from(encodedSecret, "base64");
  } catch {
    return { ok: false, reason: "bad_secret" };
  }
  if (key.length === 0) return { ok: false, reason: "bad_secret" };

  const signedContent = `${id}.${rawTimestamp}.${input.rawBody}`;
  const expected = createHmac("sha256", key).update(signedContent).digest();

  const candidates = header
    .split(/\s+/)
    .map((part) => part.trim())
    .filter(Boolean)
    .flatMap((part) => {
      const comma = part.indexOf(",");
      if (comma <= 0 || part.slice(0, comma) !== "v1") return [];
      return [part.slice(comma + 1)];
    });

  for (const candidate of candidates) {
    let actual: Buffer;
    try {
      actual = Buffer.from(candidate, "base64");
    } catch {
      continue;
    }
    if (actual.length === expected.length && timingSafeEqual(actual, expected)) {
      return { ok: true, timestamp };
    }
  }

  return { ok: false, reason: "bad_signature" };
}
