import { NextRequest, NextResponse } from "next/server";
import {
  IDLE_DEFAULTS, IDLE_REASON, ACTIVITY_COOKIE, INSTALLED_COOKIE, clearSessionCookies,
  deadlineFrom, hasAnySession, idleEnforceable, idleExempt, idleVerdict, isInstalledSession,
  readActivityToken, setActivityCookie,
} from "@/lib/auth/idle";
import { refreshSessionCookies } from "@/lib/auth/refresh";
import { DEMO_ACCESS_COOKIE, verifyDemoAccessToken } from "@/lib/demo/access";

const PRIVATE_PREFIXES = [
  "/admin", "/api", "/assessments", "/credentials", "/login", "/orders", "/passport",
  "/progress", "/recover", "/referrals", "/settings", "/offline", "/demo",
];

function shouldNoIndex(pathname: string): boolean {
  return PRIVATE_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

export async function middleware(req: NextRequest) {
  const path = req.nextUrl.pathname;
  const isDemo = process.env.STAKEHOLDER_DEMO_MODE === "true";

  if (isDemo) {
    const openPath = path === "/demo-access" || path === "/robots.txt" || path === "/manifest.webmanifest" || path.startsWith("/_next/");
    if (!openPath) {
      const token = req.cookies.get(DEMO_ACCESS_COOKIE)?.value;
      const valid = await verifyDemoAccessToken(token, process.env.STAKEHOLDER_DEMO_SIGNING_SECRET ?? "");
      if (!valid) {
        const target = req.nextUrl.clone();
        target.pathname = "/demo-access";
        target.search = "";
        const response = NextResponse.redirect(target, 307);
        response.headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
        return response;
      }
    }
  }

  /**
   * ⚠️  `x-pathname` IS FORWARDED SO A SERVER COMPONENT CAN KNOW WHERE IT IS.
   *
   *     `headers()` in an App Router page exposes the REQUEST headers, and
   *     Next provides no supported way to read the current pathname from a
   *     server component. `src/lib/nav/backTarget.ts` needs it for one
   *     reason: to refuse to offer a back link to the page you are already
   *     on, which happens whenever two pages of the same kind link to each
   *     other.
   *
   *     Set on the REQUEST (via `next({ request })`), not the response — a
   *     response header is for the browser and would never reach the render.
   *     It is derived from `req.nextUrl`, so unlike `Referer` it is ours and
   *     cannot be forged by the caller.
   */
  const forwardedHeaders = new Headers(req.headers);
  forwardedHeaders.set("x-pathname", path);

  const response = NextResponse.next({ request: { headers: forwardedHeaders } });

  /**
   * Keep the signed-in session alive.
   *
   * A Server Component cannot write a cookie, so it cannot persist a rotated
   * refresh token — `db()` catches and discards that write, on the stated
   * assumption that "middleware refreshes instead". Until now nothing did.
   * See src/lib/auth/refresh.ts for what that cost.
   *
   * Before the header work, and on the SAME response object, or the rotated
   * cookies go nowhere. No-ops for anonymous visitors and for the offline
   * mock driver, neither of which carries an `sb-` cookie.
   */
  await refreshSessionCookies(req, response);

  /**
   * Idle timeout.
   *
   * ⚠️  NOT GATED BY THE FEATURE FLAG HERE, AND THAT IS NOT AN OVERSIGHT.
   *
   *     Middleware runs on the edge runtime with no database, so it cannot
   *     read a flag. What it can do is refuse a cookie that has already
   *     expired — and that cookie only ever exists because the keep-alive
   *     route minted it, and the keep-alive route DOES check the flag.
   *
   *     So the flag still controls the feature: switch it off and no fresh
   *     deadline is issued, sessions stop being timed out, and the stale
   *     cookie is cleared on its way past. Switch it on and the watcher
   *     starts minting deadlines again. The gate lives where the database
   *     is, and the enforcement lives where the cookies are.
   */
  const idleTimeout = await enforceIdle(req, response, path);
  if (idleTimeout) return idleTimeout;

  if (isDemo || shouldNoIndex(path)) response.headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
  return response;
}

/**
 * Returns a response of its own when the session has to end, otherwise null
 * and the request carries on.
 *
 * A page gets a redirect to /login with a reason, so the person is told why
 * they are suddenly signed out. An API gets 401 JSON in the same envelope
 * every other refusal uses, because a redirect to an HTML login page is not
 * something a fetch() can do anything sensible with.
 */
async function enforceIdle(
  req: NextRequest,
  response: NextResponse,
  path: string,
): Promise<NextResponse | null> {
  if (!idleEnforceable()) return null;
  if (idleExempt(path) || !hasAnySession(req)) return null;

  // The installed app is exempt: a 20-minute logout on somebody's own phone
  // is hostile, and the case this feature exists for is a shared or lost
  // machine. Checked before the deadline so no cookie is minted either —
  // otherwise the first request would arm a timeout the watcher then has to
  // race to disarm.
  if (await isInstalledSession(req.cookies.get(INSTALLED_COOKIE)?.value)) return null;

  const expiresAt = await readActivityToken(req.cookies.get(ACTIVITY_COOKIE)?.value);

  /**
   * ⚠️  THE MIDDLEWARE MUST NOT MINT A DEADLINE. IT USED TO, AND THAT MADE
   *     THE FEATURE FLAG DECORATIVE.
   *
   *     The reasoning above — "the flag still controls the feature, because
   *     the cookie only ever exists because the keep-alive route minted it,
   *     and that route checks the flag" — was contradicted by the code
   *     immediately below it. On first sight of any session this minted its
   *     own deadline from `IDLE_DEFAULTS`, with no idea whether the feature
   *     was switched on. So with `enableIdleSessionTimeout` OFF, every
   *     signed-in person was still armed with a 25-minute timeout and still
   *     signed out by it. Measured: flag `false`, one GET of `/discover`,
   *     `mp_activity` set on the response.
   *
   *     Reported as "after giving the OTP it goes back to login" — sign in,
   *     idle past the window, get bounced to `/login?reason=idle`, with no
   *     switch that turns it off because the switch was never being read.
   *
   *     Absence now means exactly what it says: nothing has armed a
   *     deadline for this session, so there is nothing to enforce. The
   *     watcher's keep-alive arms it within seconds when the flag is on —
   *     that call is the ONLY place a deadline is created, which is what the
   *     note above always claimed.
   */
  if (expiresAt === null) return null;

  if (idleVerdict({ expiresAt, now: Date.now() }) === "active") return null;

  if (path.startsWith("/api/")) {
    const refused = NextResponse.json(
      { ok: false, error: { code: "SESSION_IDLE", message: "You were signed out after a period of inactivity. Sign in to continue." } },
      { status: 401 },
    );
    clearSessionCookies(req, refused);
    refused.headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
    return refused;
  }

  const target = req.nextUrl.clone();
  target.pathname = "/login";
  // Where they were, so signing back in returns them to it. `safeNext` in
  // session.ts validates this on the way out again — a path from our own
  // URL is not automatically trustworthy by the time it comes back.
  target.search = `?reason=${IDLE_REASON}&next=${encodeURIComponent(path)}`;
  const redirect = NextResponse.redirect(target, 307);
  clearSessionCookies(req, redirect);
  redirect.headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
  return redirect;
}

export const config = {
  /**
   * ⚠️  STATIC METADATA ROUTES DO NOT NEED THE MIDDLEWARE, AND PAYING FOR IT
   *     ON EVERY ONE OF THEM IS VISIBLE IN THE LOG.
   *
   *     `/manifest.webmanifest` appeared on every single navigation, each
   *     time going through session refresh and the idle check before
   *     returning a document with no user data in it whatsoever — it is a
   *     pure function of `brand`. The same is true of robots, the sitemap
   *     and the icons.
   *
   *     Excluding them costs nothing: none of them can carry a session, so
   *     there is no session to refresh and nothing to time out. The demo
   *     gate already treated the manifest as an open path for exactly this
   *     reason.
   */
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|icon.svg|apple-icon.png|manifest.webmanifest|robots.txt|sitemap.xml).*)",
  ],
};
