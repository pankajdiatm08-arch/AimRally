/**
 * ═══════════════════════════════════════════════════════════════════════
 *  SESSION REFRESH — PORTABILITY SEAM #2, FOURTH PART
 * ═══════════════════════════════════════════════════════════════════════
 *  `browser.ts` starts a sign-in. `session.ts` turns the link into cookies.
 *  `guards.ts` reads the identity. This is the part that keeps that identity
 *  alive from one request to the next.
 *
 *  ⚠️  WHY THIS EXISTS: THE CODE ALREADY ASSUMED IT DID.
 *
 *      `db()` in src/lib/db/client.ts swallows the cookie write that a token
 *      refresh needs, with this comment:
 *
 *          catch { /* called from a Server Component — middleware
 *                     refreshes instead *\/ }
 *
 *      Middleware did no such thing. `src/middleware.ts` handled the
 *      stakeholder-demo gate and an X-Robots-Tag header and never touched
 *      auth, so the fallback the comment relied on was not there.
 *
 *      What that means on a real Supabase project: an access token expires
 *      (one hour by default). The next request server-renders a page,
 *      `getUser()` transparently refreshes, and `@supabase/ssr` tries to
 *      persist the rotated pair — but a Server Component cannot set a
 *      cookie in Next 15, so the write throws and is discarded. The browser
 *      keeps sending the OLD refresh token.
 *
 *      Supabase rotates refresh tokens and only tolerates reuse inside a
 *      short grace window. Past it, reuse detection can revoke the whole
 *      token family: the learner is signed out mid-session with no
 *      explanation, and the fix from their side is to log in again. In the
 *      benign case it is still a token round-trip added to every page load.
 *
 *      Route handlers CAN write cookies, so a refresh that happened to fire
 *      inside one did persist. That is the worst shape for a bug like this
 *      — it works or not depending on which surface touched auth first.
 *
 *      Latent, not observed: nothing here has ever run against a live
 *      Supabase project. `session.ts` carries the same caveat, and its own
 *      header records that real sign-in had never worked either.
 *
 *  Middleware is the one place in a Next app that can both read the request
 *  cookies and write cookies onto the response for every route, which is
 *  why the refresh belongs here rather than in a layout.
 */
import { createServerClient, type CookieOptions } from "@supabase/ssr";
import type { NextRequest, NextResponse } from "next/server";

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

/** Same placeholder test the data seam uses, so both agree what "configured" means. */
const SUPABASE_CONFIGURED = Boolean(URL && ANON && !URL.includes("YOUR"));

/**
 * Does this request carry a Supabase auth cookie at all?
 *
 * Anonymous visitors must not pay for a token round-trip on every page, and
 * the offline mock driver has no `sb-` cookies, so this check is also what
 * keeps `DB_DRIVER=mock` completely untouched by any of this.
 *
 * The name is `sb-<project-ref>-auth-token`, and large sessions are split
 * across `.0`, `.1` … chunks — hence a prefix/substring test rather than an
 * exact name we would have to keep in step with the project ref.
 */
export function hasSupabaseAuthCookie(req: NextRequest): boolean {
  return req.cookies
    .getAll()
    .some((c) => c.name.startsWith("sb-") && c.name.includes("-auth-token"));
}

/**
 * Refresh the session if it needs it, writing any rotated tokens onto the
 * response that is about to be sent.
 *
 * `getUser()` rather than `getSession()`: getSession trusts whatever is in
 * the cookie, while getUser validates it with the auth server and is what
 * triggers the refresh. On a security boundary the validated one is the only
 * defensible choice.
 *
 * Never throws. A refresh that fails must not turn somebody's page into a
 * 500 — they are still holding whatever cookie they had, and the guards will
 * decide what that is worth. Failing the request instead would take the
 * whole site down on an auth-server blip.
 */
export async function refreshSessionCookies(
  req: NextRequest,
  res: NextResponse,
): Promise<void> {
  if (!SUPABASE_CONFIGURED) return;
  if (!hasSupabaseAuthCookie(req)) return;

  const sb = createServerClient(URL!, ANON!, {
    cookies: {
      get: (name: string) => req.cookies.get(name)?.value,
      set: (name: string, value: string, options: CookieOptions) => {
        res.cookies.set({ name, value, ...options });
      },
      remove: (name: string, options: CookieOptions) => {
        res.cookies.set({ name, value: "", ...options });
      },
    },
  });

  try {
    await sb.auth.getUser();
  } catch {
    /* See above: a blip must not become a 500. */
  }
}
