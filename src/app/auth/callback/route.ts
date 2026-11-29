import { NextResponse } from "next/server";
import { completeSignIn, endSession, safeNext } from "@/lib/auth/session";
import { needsProfileSetup, PROFILE_SETUP_PATH } from "@/lib/auth/profileSetup";
import { campaignRequestAuthDestinationForUser } from "@/lib/auth/campaignRequestReturn";
import { serviceStore } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * Where an emailed sign-in link lands.
 *
 * This is the step that was missing: `sendMagicLink` pointed
 * `emailRedirectTo` straight at /discover, which is an ordinary page and
 * exchanges nothing — so clicking the link left you signed out with a
 * `?code=` in the address bar and no error. Real sign-in had never worked;
 * only the mock panel had.
 *
 * On success it redirects to `?next=`, which `safeNext` validates as a
 * RELATIVE path. Taking it unvalidated would make this an open redirect: a
 * `?next=https://evil.example` in a phishing email would bounce a freshly
 * authenticated user straight off the platform.
 */

export async function GET(req: Request) {
  const url = new URL(req.url);
  const q = url.searchParams;

  const outcome = await completeSignIn({
    code: q.get("code"),
    tokenHash: q.get("token_hash"),
    type: q.get("type"),
    error: q.get("error") ?? q.get("error_code"),
    errorDescription: q.get("error_description"),
  });

  if (outcome.ok) {
    const flagByProvider: Record<string, string> = {
      email: "enableAnyEmailLogin",
      google: "enableGoogleLogin",
      azure: "enableMicrosoftLogin",
      microsoft: "enableMicrosoftLogin",
    };

    /**
     * ⚠️  A PASSWORD RESET IS NOT A MAGIC LINK, THOUGH IT LOOKS LIKE ONE.
     *
     *     A recovery link arrives with provider `email`, so it was gated on
     *     `enableAnyEmailLogin`. Turn passwords ON and magic links OFF — a
     *     perfectly ordinary "passwords only" configuration — and every
     *     reset link would be refused AND the session destroyed on line
     *     below, locking out precisely the people who need it most, with an
     *     error telling them to "try another option" that does not exist.
     *
     *     A reset belongs to the password feature, so it reads the password
     *     flag.
     */
    const flag = q.get("type") === "recovery"
      ? "enableEmailPasswordLogin"
      : flagByProvider[outcome.provider];

    const permitted = flag
      ? (await serviceStore().config.flagForUser(flag, outcome.userId, null)).enabled
      : false;
    if (permitted) {
      const destination = await campaignRequestAuthDestinationForUser(
        safeNext(q.get("next")),
        outcome.userId,
      );

      /**
       * ⚠️  A MAGIC LINK OR OAUTH SIGN-IN CREATES A PROFILE WITH NO USERNAME.
       *
       *     `handle_new_user()` (005) does not set one, and nothing after
       *     this point ever required it — so an account could reach the
       *     product fully signed in and be impossible for anybody to invite,
       *     find or link to. This callback is the ONE place every magic-link
       *     and OAuth session begins, which makes it the cheapest complete
       *     gate: one read, once per sign-in, rather than a check on every
       *     request.
       *
       *     `next` is preserved, so the interruption costs the person nothing
       *     — they set a username and carry on to where they were going.
       *
       *     RECOVERY IS EXEMPT. A reset link has to reach the set-a-password
       *     screen; diverting it to profile setup would interrupt the one
       *     flow whose users are already locked out, to collect a field that
       *     can be collected a minute later. The layout banner catches them.
       */
      if (q.get("type") !== "recovery") {
        const profile = await serviceStore().identity.getProfile(outcome.userId);
        if (needsProfileSetup(profile)) {
          const setup = new URL(PROFILE_SETUP_PATH, url.origin);
          setup.searchParams.set("setup", "username");
          if (destination !== "/") setup.searchParams.set("next", destination);
          return NextResponse.redirect(setup);
        }
      }

      return NextResponse.redirect(new URL(destination, url.origin));
    }
    await endSession();
    const back = new URL("/login", url.origin);
    // They must be told — they clicked a real link and it did not work. But
    // "switched off for this account" reads as a punishment and is our
    // vocabulary. State the outcome and the way forward.
    back.searchParams.set("error", "That way of signing in is not available for this account. Try another option below.");
    return NextResponse.redirect(back);
  }

  // Back to /login with the reason, so the user sees why rather than an
  // unexplained bounce. The reason is our own wording, never the vendor's.
  const back = new URL("/login", url.origin);
  back.searchParams.set("error", outcome.reason);
  return NextResponse.redirect(back);
}
