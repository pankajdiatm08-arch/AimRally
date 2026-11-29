/**
 * ═══════════════════════════════════════════════════════════════════════
 *  IDLE SESSION TIMEOUT — THE ENFORCEMENT HALF
 * ═══════════════════════════════════════════════════════════════════════
 *  Twenty minutes without interaction raises a warning; five more without an
 *  answer ends the session. Both durations are runtime settings (migration
 *  147), and `enableIdleSessionTimeout` gates the whole behaviour.
 *
 *  ⚠️  THE MODAL IS THE COURTESY. THIS IS THE CONTROL.
 *
 *      A countdown in React is bypassed by closing the tab's devtools, or by
 *      never loading a page and calling the API directly. A timeout that
 *      lived only in the browser would protect nobody while letting an
 *      operator believe the shared library terminal signs people out — the
 *      appearance of a security control, which is worse than none.
 *
 *      So the deadline lives in an HMAC-signed cookie the server checks on
 *      every request, and an expired session is refused ON the request that
 *      discovers it, not the next one.
 *
 *  ⚠️  THE COOKIE CARRIES THE DEADLINE, NOT THE LAST-SEEN TIME.
 *
 *      Middleware is the only place that can both read request cookies and
 *      write them on every route, so it has to be where expiry is enforced —
 *      but it runs on the edge runtime with no database, so it cannot read
 *      `session_timeout_settings` to find out what the window even is.
 *
 *      Putting the computed `exp` in the cookie moves that arithmetic to the
 *      keep-alive route, which does have the settings, and leaves middleware
 *      with one comparison and no I/O. Changing the setting takes effect on
 *      each session's next keep-alive rather than instantly, which is the
 *      price and is worth stating.
 *
 *  ⚠️  WHAT COUNTS AS ACTIVITY IS DELIBERATELY NARROW.
 *
 *      Only an explicit keep-alive renews the deadline. Ordinary requests do
 *      not — if they did, the live room's 3-second chat poll and 30-second
 *      attendance heartbeat would hold a session open forever on an
 *      unattended laptop, which is the exact case this exists for.
 *
 *      The consequence, stated rather than hidden: somebody watching a class
 *      in the provider's video window with our tab untouched will see the
 *      warning. They get the full grace period to answer, and answering
 *      keeps whatever they had typed. Intended trade-off, not an oversight.
 *
 *  ⚠️  A MISSING COOKIE IS NOT AN EXPIRED SESSION.
 *
 *      It is minted on first sight. Treating absence as expiry would sign
 *      out everybody who was already logged in the moment this shipped, and
 *      would otherwise mean hooking all six sign-in paths (magic link,
 *      password, Google, Microsoft, phone OTP, mock) to avoid that.
 */
import type { NextRequest, NextResponse } from "next/server";

export const ACTIVITY_COOKIE = "mp_activity";

/**
 * Marks this browser as the INSTALLED app, which is exempt from the timeout.
 *
 * ⚠️  THE EXEMPTION IS CLIENT-ASSERTED, AND THAT IS A DELIBERATE LIMIT.
 *
 *     Only the browser knows whether it is running standalone
 *     (`display-mode: standalone`), so the client tells us and we sign what
 *     it says. Somebody could therefore claim to be installed and dodge
 *     their own timeout.
 *
 *     That is acceptable because of what the feature is FOR: a device left
 *     unattended, or lost. A person deliberately extending their own
 *     session is not attacking anybody else — and they could equally just
 *     keep clicking the warning. What the signature does buy is that the
 *     claim cannot be forged by an attacker who has the cookie jar but not
 *     the secret, and cannot be flipped on for somebody else.
 *
 *     If that ever stops being good enough, the honest fix is a per-device
 *     registration at install time, not a cleverer cookie.
 */
export const INSTALLED_COOKIE = "mp_idle_exempt";

/** Told to the login page, so a logout is explained rather than mysterious. */
export const IDLE_REASON = "idle";

export type IdleSettings = { idleMinutes: number; graceMinutes: number };

/**
 * Defaults matching migration 147's column defaults.
 *
 * Used for the first-sight mint in middleware, which has no database, and as
 * the fail-closed answer when the settings cannot be read. Fail closed here
 * means "the timeout still applies at its default", not "nobody is timed
 * out" — this is a safety control, so an unreadable config must not quietly
 * switch it off.
 */
export const IDLE_DEFAULTS: IdleSettings = { idleMinutes: 20, graceMinutes: 5 };

const SECRET = process.env.SESSION_ACTIVITY_SECRET ?? "";

/**
 * ⚠️  NO SECRET MEANS THE CONTROL IS UNAVAILABLE, AND SAYS SO.
 *
 *     The two alternatives are both worse. Signing with a fallback constant
 *     makes the cookie forgeable by anyone who can read this file — a
 *     control that reports success and enforces nothing. Treating a missing
 *     secret as "everyone is expired" takes the site down the first time an
 *     operator enables the flag before setting the variable.
 *
 *     So: unavailable, visibly. The admin console reads this and refuses to
 *     present the feature as working.
 */
export function idleEnforceable(): boolean {
  return SECRET.length >= 32;
}

// ── Signing ─────────────────────────────────────────────────────────────
// Web Crypto, not node:crypto: this runs in middleware on the edge runtime.
// Same construction as src/lib/demo/access.ts — one way of signing a cookie
// in this codebase, not two.

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function hmac(value: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return bytesToBase64Url(new Uint8Array(signature));
}

/** Constant-time compare, so a signature cannot be guessed a byte at a time. */
function timingSafeTextEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i += 1) mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return mismatch === 0;
}

/**
 * `<expiry seconds>.<hmac>`.
 *
 * The payload is a single integer, so there is no JSON to parse and no
 * parser to get wrong on a hostile input.
 */
export async function mintActivityToken(expiresAtMs: number): Promise<string> {
  const seconds = String(Math.floor(expiresAtMs / 1000));
  return `${seconds}.${await hmac(seconds)}`;
}

/**
 * The signed deadline, or null when the cookie is absent, malformed, forged,
 * or claims a deadline further out than any setting could justify.
 *
 * The upper bound is not redundant with the signature. Nobody can mint a
 * token without the secret, but a token minted legitimately while the window
 * was 24 hours keeps its deadline after somebody shortens the setting to
 * five minutes. Capping at the schema's own maximum (1440 + 60 minutes)
 * bounds how long any single token can outlive the policy that issued it.
 */
export async function readActivityToken(raw: string | null | undefined): Promise<number | null> {
  if (!raw || !idleEnforceable()) return null;
  const [seconds, supplied, extra] = raw.split(".");
  if (!seconds || !supplied || extra) return null;
  if (!/^\d{1,12}$/.test(seconds)) return null;
  if (!timingSafeTextEqual(supplied, await hmac(seconds))) return null;

  const expiresAtMs = Number(seconds) * 1000;
  const maxWindowMs = (1440 + 60) * 60_000;
  if (expiresAtMs > Date.now() + maxWindowMs) return null;
  return expiresAtMs;
}

// ── The decision ────────────────────────────────────────────────────────

export type IdleVerdict = "active" | "expired";

/**
 * Pure, so it is testable without a request, a cookie or a real clock.
 *
 * Expiry is inclusive: at exactly the deadline the session is over. The
 * warning boundary is the client's business — it knows when the person last
 * moved, and the server only knows when the deadline is.
 */
export function idleVerdict(input: { expiresAt: number; now: number }): IdleVerdict {
  return input.now >= input.expiresAt ? "expired" : "active";
}

/** When a fresh keep-alive should put the deadline, given the settings. */
export function deadlineFrom(settings: IdleSettings, now = Date.now()): number {
  return now + (settings.idleMinutes + settings.graceMinutes) * 60_000;
}

// ── Cookies ─────────────────────────────────────────────────────────────

/**
 * Everything that constitutes "signed in", on both drivers.
 *
 * `mock_uid` is here on purpose: the offline driver is how this gets
 * exercised before a real Supabase project exists, and a timeout nobody can
 * demonstrate is a timeout nobody will trust. `active_role` goes too — it is
 * only a hint, but a stale one means the next sign-in starts in a role the
 * person did not choose.
 */
function sessionCookieNames(req: NextRequest): string[] {
  const supabase = req.cookies
    .getAll()
    .map((c) => c.name)
    .filter((n) => n.startsWith("sb-") && n.includes("-auth-token"));
  // The installed marker goes too: it is per-browser, not per-person, and
  // leaving it behind would silently exempt whoever signs in next.
  return [...supabase, "mock_uid", "active_role", ACTIVITY_COOKIE, INSTALLED_COOKIE];
}

/** True when this request is carrying a session of either driver. */
export function hasAnySession(req: NextRequest): boolean {
  if (req.cookies.get("mock_uid")?.value) return true;
  return req.cookies
    .getAll()
    .some((c) => c.name.startsWith("sb-") && c.name.includes("-auth-token"));
}

/** The signed marker's only legitimate value. */
const INSTALLED_CLAIM = "installed";

export async function mintInstalledToken(): Promise<string> {
  return `${INSTALLED_CLAIM}.${await hmac(INSTALLED_CLAIM)}`;
}

/** Is this the installed app, per a marker we signed ourselves? */
export async function isInstalledSession(raw: string | null | undefined): Promise<boolean> {
  if (!raw || !idleEnforceable()) return false;
  const [claim, supplied, extra] = raw.split(".");
  if (claim !== INSTALLED_CLAIM || !supplied || extra) return false;
  return timingSafeTextEqual(supplied, await hmac(INSTALLED_CLAIM));
}

export async function setActivityCookie(res: NextResponse, expiresAtMs: number): Promise<void> {
  if (!idleEnforceable()) return;
  res.cookies.set({
    name: ACTIVITY_COOKIE,
    value: await mintActivityToken(expiresAtMs),
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
  });
}

export function clearSessionCookies(req: NextRequest, res: NextResponse): void {
  for (const name of sessionCookieNames(req)) {
    res.cookies.set({ name, value: "", path: "/", maxAge: 0 });
  }
}

/**
 * Paths that must keep working for somebody who has just been timed out, or
 * the logout is a dead end: they land on /login, /login needs its own
 * assets and its sign-in POSTs, and the watcher's keep-alive and sign-out
 * calls must not themselves be refused for being idle.
 */
const EXEMPT_PREFIXES = [
  "/login", "/auth", "/api/auth", "/demo-access", "/api/dev", "/_next", "/api/health",
];

export function idleExempt(path: string): boolean {
  return EXEMPT_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`));
}
