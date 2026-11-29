import { NextResponse } from "next/server";
import { fail } from "@/lib/api/response";
import { readJsonObject } from "@/lib/api/body";
import { IS_PRODUCTION } from "@/lib/config/env";
import { MOCK_DB, PGLITE_DB } from "@/lib/db/client";
import {
  DEMO_OWNER_COOKIE,
  DEMO_OWNER_TTL_SECONDS,
  demoOwnerConfigured,
  mintDemoOwnerToken,
  verifyDemoOwner,
} from "@/lib/demo/owner";

/**
 * The owner login that gates the persona picker.
 *
 * ⚠️  STRUCTURALLY UNREACHABLE IN PRODUCTION, like `/api/dev/arrange`. It is
 *     a door onto a dev tool, so it is gated on the same two facts rather
 *     than on a flag somebody could switch on by accident.
 */

/**
 * In-memory lockout. Deliberately simple and deliberately explained:
 *
 *   · It resets when the server restarts. Acceptable — scrypt at N=16384
 *     already makes each guess cost ~100ms, so this is defence in depth, not
 *     the only defence.
 *   · It is per-process, so it does not survive a scale-out. Also acceptable:
 *     this route does not exist in production, which is the only place that
 *     runs more than one instance.
 *
 * Stating both beats a comment claiming it is a rate limiter.
 */
const attempts = new Map<string, { count: number; until: number }>();
const MAX_ATTEMPTS = 8;
const LOCKOUT_MS = 10 * 60 * 1000;

function locked(ip: string): boolean {
  const rec = attempts.get(ip);
  if (!rec) return false;
  if (Date.now() > rec.until) {
    attempts.delete(ip);
    return false;
  }
  return rec.count >= MAX_ATTEMPTS;
}

function recordFailure(ip: string): void {
  const rec = attempts.get(ip) ?? { count: 0, until: Date.now() + LOCKOUT_MS };
  rec.count += 1;
  rec.until = Date.now() + LOCKOUT_MS;
  attempts.set(ip, rec);
}

export async function POST(req: Request) {
  if (IS_PRODUCTION || !(MOCK_DB || PGLITE_DB)) {
    return fail("NOT_FOUND", "No such endpoint.", 404);
  }
  if (!demoOwnerConfigured()) {
    return fail(
      "FEATURE_DISABLED",
      "The demo owner login is not configured. Run: node scripts/set-demo-owner.mjs <username> <password>",
      409,
    );
  }

  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  if (locked(ip)) {
    return fail("RATE_LIMITED", "Too many attempts. Try again in a few minutes.", 429);
  }

  const body = await readJsonObject(req);
  const username = typeof body.username === "string" ? body.username : "";
  const password = typeof body.password === "string" ? body.password : "";

  if (!(await verifyDemoOwner(username, password))) {
    recordFailure(ip);
    // One message for both fields: saying which half was wrong turns this
    // into a username oracle.
    return fail("UNAUTHENTICATED", "That username and password do not match.", 401);
  }

  attempts.delete(ip);

  // Built directly rather than through `ok()` because a cookie has to be
  // attached to the response object.
  const res = NextResponse.json({ ok: true, data: { signedIn: true } });
  res.cookies.set({
    name: DEMO_OWNER_COOKIE,
    value: mintDemoOwnerToken(),
    httpOnly: true,
    sameSite: "lax",
    secure: new URL(req.url).protocol === "https:",
    path: "/",
    maxAge: DEMO_OWNER_TTL_SECONDS,
  });
  res.headers.set("X-Robots-Tag", "noindex, nofollow");
  return res;
}

/** Sign the owner out. Leaves any chosen persona session alone. */
export async function DELETE(req: Request) {
  if (IS_PRODUCTION || !(MOCK_DB || PGLITE_DB)) {
    return fail("NOT_FOUND", "No such endpoint.", 404);
  }
  const res = NextResponse.json({ ok: true, data: { signedOut: true } });
  res.cookies.set({ name: DEMO_OWNER_COOKIE, value: "", path: "/", maxAge: 0 });
  return res;
}
