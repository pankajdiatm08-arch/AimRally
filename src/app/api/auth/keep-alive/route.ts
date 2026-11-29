import { NextResponse } from "next/server";
import { ok, fail, failFromError } from "@/lib/api/response";
import { requireAuth } from "@/lib/auth/guards";
import {
  ACTIVITY_COOKIE, IDLE_DEFAULTS, INSTALLED_COOKIE, deadlineFrom, idleEnforceable,
  mintActivityToken, mintInstalledToken,
} from "@/lib/auth/idle";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";
import { readJsonObject } from "@/lib/api/body";

export const dynamic = "force-dynamic";

/**
 * "I am still here." The one place a fresh idle deadline is issued.
 *
 * ⚠️  THE FLAG IS CHECKED HERE, NOT IN THE MIDDLEWARE.
 *
 *     Middleware runs on the edge runtime and cannot read a flag from
 *     Postgres. It can only compare a signed deadline against the clock. So
 *     the gate lives at the one point that mints deadlines: with the flag
 *     off, nothing new is issued, and any surviving cookie is cleared here
 *     so a session that was mid-countdown when an operator switched the
 *     feature off is not left to expire anyway.
 *
 * ⚠️  ONLY AN EXPLICIT CALL RENEWS. Ordinary traffic does not, or the live
 *     room's 3-second poll would hold an unattended laptop signed in
 *     forever — the exact case this feature exists for. The browser decides
 *     what human activity means (a key, a click, a touch) and calls this;
 *     the server decides how long that buys.
 *
 * POST, not GET: it mutates a cookie, and a GET that changes state gets
 * prefetched by a browser sooner or later.
 */
export async function POST(request: Request) {
  const guard = await requireAuth();
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  try {
    /**
     * The installed app is exempt — a 20-minute logout on somebody's own
     * phone is hostile, and this feature exists for shared and lost devices.
     *
     * Only the browser can know it is running standalone, so it tells us and
     * we sign the claim. See INSTALLED_COOKIE in idle.ts for why a
     * client-asserted exemption is the right trade here and what it does and
     * does not buy.
     */
    // `readJsonObject`, not `.json().catch(() => ({}))`: a body of the four
    // characters `null` PARSES successfully, so the catch never fires, and
    // `body.installed` on null threw a TypeError that escaped as a 500.
    const body = await readJsonObject(request);
    if ((body as { installed?: unknown }).installed === true) {
      const res = NextResponse.json({ ok: true, data: { active: false, reason: "installed" } });
      res.cookies.set({
        name: INSTALLED_COOKIE,
        value: await mintInstalledToken(),
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: "/",
      });
      // Drop any deadline a browser request already armed, or the app would
      // be signed out once before the exemption took hold.
      res.cookies.set({ name: ACTIVITY_COOKIE, value: "", path: "/", maxAge: 0 });
      return res;
    }

    if (!(await isEnabled("enableIdleSessionTimeout")) || !idleEnforceable()) {
      const res = NextResponse.json({ ok: true, data: { active: false, expiresAt: null } });
      res.cookies.set({ name: ACTIVITY_COOKIE, value: "", path: "/", maxAge: 0 });
      return res;
    }

    /**
     * Fail closed (rule 7). If the settings row cannot be read we still
     * issue a deadline, at the documented default — an unreadable config
     * must not silently switch a security control off. `sessionTimeout()`
     * already substitutes the column defaults rather than zeroes, so a
     * missing row cannot become "expires immediately" either.
     */
    let settings = IDLE_DEFAULTS;
    try {
      settings = await store().config.sessionTimeout();
    } catch {
      /* defaults, deliberately */
    }

    const expiresAt = deadlineFrom(settings);
    const res = NextResponse.json({
      ok: true,
      data: {
        active: true,
        expiresAt: new Date(expiresAt).toISOString(),
        idleMinutes: settings.idleMinutes,
        graceMinutes: settings.graceMinutes,
      },
    });
    res.cookies.set({
      name: ACTIVITY_COOKIE,
      value: await mintActivityToken(expiresAt),
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
    });
    return res;
  } catch (error) {
    return failFromError(error);
  }
}

/** What the client needs to run its own countdown, without renewing anything. */
export async function GET() {
  const guard = await requireAuth();
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  try {
    const enabled = (await isEnabled("enableIdleSessionTimeout")) && idleEnforceable();
    const settings = enabled ? await store().config.sessionTimeout() : IDLE_DEFAULTS;
    return ok({ enabled, ...settings });
  } catch (error) { return failFromError(error); }
}
