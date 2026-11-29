/**
 * ═══════════════════════════════════════════════════════════════════════
 *  NARROWING THIRD-PARTY JSON WITHOUT `any`
 * ═══════════════════════════════════════════════════════════════════════
 *  A connector reads somebody else's API, so its response is `unknown`.
 *  The reference implementation cast everything to `any` and walked it
 *  with optional chaining, which typechecks and then puts whatever the
 *  remote sent into our database — including a number where a string was
 *  expected, or a nested object where a handle was.
 *
 *  Rule 5 forbids `any` in identity code, and a lead's handle and profile
 *  URL are identity. These readers are the alternative: five functions,
 *  no casts, and a missing field reads as absent rather than as
 *  `undefined` flowing three layers down.
 * ═══════════════════════════════════════════════════════════════════════
 */

export type Json =
  | string
  | number
  | boolean
  | null
  | Json[]
  | { [key: string]: Json };

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** A nested field, by path. Returns `undefined` for any wrong turn. */
export function at(v: unknown, ...path: string[]): unknown {
  let cur: unknown = v;
  for (const key of path) {
    if (!isRecord(cur)) return undefined;
    cur = cur[key];
  }
  return cur;
}

/** A non-empty string, or undefined. Never `"undefined"`, never a number. */
export function str(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  return t === "" ? undefined : t;
}

export function num(v: unknown): number | undefined {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
}

export function arr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

/**
 * A unix timestamp (seconds) as an ISO string.
 *
 * ⚠️  REFUSES A FUTURE DATE BEYOND A DAY'S CLOCK SKEW, because 215
 *     refuses one too and a connector that cheerfully forwards
 *     `observedAt: 2087` would fail at the boundary with a message about
 *     validation rather than about the remote's bad data.
 */
export function isoFromUnixSeconds(v: unknown, fallback: string): string {
  const n = num(v);
  if (n === undefined) return fallback;
  const ms = n * 1000;
  if (ms > Date.now() + 86_400_000 || ms < 0) return fallback;
  return new Date(ms).toISOString();
}

/** An ISO string from the remote, sanity-checked the same way. */
export function isoFromString(v: unknown, fallback: string): string {
  const s = str(v);
  if (!s) return fallback;
  const t = Date.parse(s);
  if (!Number.isFinite(t) || t > Date.now() + 86_400_000) return fallback;
  return new Date(t).toISOString();
}

/**
 * Only the scalar parts of a metadata object are kept.
 *
 * A connector's `metadata` ends up in a jsonb column that a human reads
 * in the console. Letting a nested object through means an arbitrary
 * slice of a third-party payload is retained, which is the opposite of
 * "keep only what the query needed".
 */
export function scalarMetadata(
  input: Record<string, unknown>
): Record<string, string | number | boolean | null> {
  const out: Record<string, string | number | boolean | null> = {};
  for (const [k, v] of Object.entries(input)) {
    if (v === null) { out[k] = null; continue; }
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
      out[k] = v;
    }
  }
  return out;
}
