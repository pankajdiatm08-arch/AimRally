import { NextResponse } from "next/server";
import { MOCK_DB } from "@/lib/db";
import { MOCK_UID_COOKIE } from "@/lib/db/mock/client";
import { ACTIVE_ROLE_COOKIE } from "@/lib/auth/guards";
import { endSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

/**
 * Sign out. Works in BOTH modes, which is the point.
 *
 * There was no sign-out at all: the mock panel had a DELETE on the dev
 * route that nothing called, and the real path had nothing whatsoever. On
 * a shared machine that means the previous person stays signed in, and on
 * a real deployment it means a user cannot end their own session.
 *
 * The `active_role` cookie is cleared too. It is only ever a hint and every
 * guard re-validates it, so leaving it behind is not a privilege risk — but
 * leaving one user's role hint for the next one is still wrong.
 *
 * POST, not GET: a GET sign-out can be triggered by any image tag on any
 * page on the internet.
 */
export async function POST() {
  if (!MOCK_DB) {
    await endSession();
  }

  const res = NextResponse.json({ ok: true, data: { signedOut: true } });

  // Clear both regardless of mode. Cheap, and it means switching DB_DRIVER
  // on a machine that has the other mode's cookie does not leave a ghost.
  //
  // ⚠️  BOTH `maxAge: 0` AND `expires` ARE SET. Modern browsers honour
  //     Max-Age, but not every HTTP client does — some look only at
  //     Expires and keep a cookie the server plainly asked them to drop.
  //     A sign-out that half-works on some clients is the worst version of
  //     this feature, since the user is told they have signed out.
  const clear = { value: "", path: "/", maxAge: 0, expires: new Date(0) };

  res.cookies.set({ name: MOCK_UID_COOKIE, ...clear });
  res.cookies.set({ name: ACTIVE_ROLE_COOKIE, ...clear });

  return res;
}
