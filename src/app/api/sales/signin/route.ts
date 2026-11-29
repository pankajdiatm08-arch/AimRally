import { NextResponse } from "next/server";
import { fail } from "@/lib/api/response";
import { readJsonObject } from "@/lib/api/body";
import {
  SALES_COOKIE,
  SALES_TTL_SECONDS,
  authenticateSalesOperator,
  mintSalesToken,
  salesLoginConfigured,
} from "@/lib/sales/auth";

export const dynamic = "force-dynamic";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE /sales SIGN-IN
 * ═══════════════════════════════════════════════════════════════════════
 *  ⚠️  UNLIKE `/api/demo/owner-signin`, THIS IS NOT GATED ON A LOCAL
 *      DRIVER.
 *
 *      That route refuses unless `MOCK_DB || PGLITE_DB`, because its
 *      whole purpose is handing out a mock persona session, which is
 *      meaningless against a real database. `/sales` is the opposite: it
 *      is for reading REAL leads, so gating it on a local driver would
 *      make the feature unusable in the only environment where it
 *      matters.
 *
 *      What it IS gated on is `salesLoginConfigured()` — unset means the
 *      door does not exist, and a production deployment that has not
 *      deliberately set `SALES_LOGIN_*` gets a 404.
 *
 *  ⚠️  THE VERIFIED USERNAME IS SIGNED INTO THE COOKIE (218).
 *
 *      `authenticateSalesOperator` returns the CANONICAL name — the one
 *      this server matched, lower-cased and trimmed — not the string the
 *      browser sent, and `mintSalesToken` refuses to sign anything else.
 *      From here on that name is inside an HMAC-signed payload, so the
 *      gate can hand it to every LeadOps write and migration 218 can put
 *      it in `audit_log.actor_label` as evidence rather than as a claim.
 *
 *      What is left of the original caveat is in the footer of
 *      `src/lib/sales/auth.ts`: this is a credential gate, not an
 *      account system.
 */

/**
 * Per-process lockout, with the same honest caveats as the demo-owner
 * route: it resets on restart and does not survive a scale-out. Unlike
 * that route, this one CAN run in production, so the caveats are real
 * rather than theoretical — scrypt at N=32768 costing ~100ms a guess is
 * doing most of the work here.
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
  if (!salesLoginConfigured()) {
    return fail("NOT_FOUND", "No such endpoint.", 404);
  }

  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  if (locked(ip)) {
    return fail("RATE_LIMITED", "Too many attempts. Try again in a few minutes.", 429);
  }

  const body = await readJsonObject(req);
  const username = typeof body.username === "string" ? body.username : "";
  const password = typeof body.password === "string" ? body.password : "";

  const operator = await authenticateSalesOperator(username, password);
  if (!operator) {
    recordFailure(ip);
    // One message for both fields: saying which half was wrong turns
    // this into a username oracle.
    return fail("UNAUTHENTICATED", "That username and password do not match.", 401);
  }

  attempts.delete(ip);

  // The operator name goes back to the console so the header can say who
  // is signed in. It is not authority — the cookie is — but a shared
  // screen that does not name its user is how the wrong person acts.
  const res = NextResponse.json({ ok: true, data: { signedIn: true, operator } });
  res.cookies.set({
    name: SALES_COOKIE,
    // `purpose: "sales"` plus the verified operator. A demo-owner cookie
    // cannot be replayed here and this one cannot be replayed at the
    // persona picker.
    value: mintSalesToken(operator),
    httpOnly: true,
    sameSite: "lax",
    secure: new URL(req.url).protocol === "https:",
    path: "/",
    maxAge: SALES_TTL_SECONDS,
  });
  res.headers.set("X-Robots-Tag", "noindex, nofollow");
  return res;
}

/** Sign out of /sales. Touches no other cookie. */
export async function DELETE(req: Request) {
  if (!salesLoginConfigured()) {
    return fail("NOT_FOUND", "No such endpoint.", 404);
  }
  const res = NextResponse.json({ ok: true, data: { signedOut: true } });
  res.cookies.set({ name: SALES_COOKIE, value: "", path: "/", maxAge: 0 });
  return res;
}
