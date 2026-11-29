/**
 * ═══════════════════════════════════════════════════════════════════════
 *  SIGN IN (AND SIGN UP) BY PHONE
 * ═══════════════════════════════════════════════════════════════════════
 *  Every existing phone mechanism needed a session first. `request_phone_otp`
 *  /`verify_phone_otp` (013) verify a number FOR an already signed-in
 *  person. Account recovery (025) restores access to an account that
 *  already exists. Nothing let somebody with no account and no email sign
 *  up with just a phone number — the ordinary path for a large share of
 *  the market this product is built for (CLAUDE.md: India-first).
 *
 *  ⚠️  MINTING THE SESSION REUSES THE MAGIC-LINK MACHINERY, NOT A NEW ONE.
 *
 *      Supabase's Admin API can `generateLink` a session for an EMAIL
 *      identity; there is no equivalent for a phone-only one. Rather than
 *      inventing a second, unverified session-issuance mechanism, a
 *      phone-only signup gets a SYNTHETIC internal email
 *      (`<phone-digits>@phone.<host>`) purely as an anchor for
 *      `generateLink` — it is never shown to the person and nothing sends
 *      to it. This app already treats WhatsApp/SMS as the PRIMARY channel
 *      and email as best-effort fallback (see the notification service), so
 *      an unreachable synthetic address costs nothing real.
 *
 *      The generated link's `hashed_token` is fed straight into
 *      `completeSignIn` — the SAME function `/auth/callback` already calls
 *      for a magic link — so there is exactly one place a session cookie
 *      ever gets set, not two.
 *
 *  ⚠️  THIS CANNOT BE PROVEN OFFLINE. `auth.admin.createUser` and
 *      `auth.admin.generateLink` are real Supabase Admin API calls, correct
 *      per Supabase's documented shape, and have never executed against a
 *      live project — the same caveat J4 already carries for every trigger
 *      and policy in this codebase. `DB_DRIVER=mock` exercises the whole
 *      flow for real by setting the mock session cookie directly, which is
 *      what makes it testable today; the Supabase branch needs a live
 *      project to confirm.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { createClient } from "@supabase/supabase-js";
import { randomInt } from "crypto";
import { IS_PRODUCTION } from "@/lib/config/env";
import { hashOtpCode } from "@/lib/otp/hash";
import { NextResponse } from "next/server";
import { brand } from "@/config/brand";
import { DataError, MOCK_DB, PGLITE_DB, serviceStore } from "@/lib/db";
import { BOOT_COOKIE, BOOT_ID } from "@/lib/db/bootId";
import { MOCK_UID_COOKIE } from "@/lib/db/mock/client";
import { generateOtp, normalisePhone, OTP_DRY_RUN, smsProvider } from "@/lib/otp/provider";
import { withOriginBoundCode } from "@/lib/otp/code";
import { issueSessionForUserId } from "./session";
import { campaignRequestAuthDestinationForUser } from "./campaignRequestReturn";

const CODE_TTL_SECONDS = 600;


/**
 * ⚠️  `syntheticEmail` AND `adminClient` WERE DELETED WITH THE SIGNUP PATH.
 *
 *     They existed only to mint a `@…phone-signin.invalid` address for
 *     `admin.auth.admin.createUser`. Phone OTP no longer creates accounts, so
 *     nothing here needs the service-role key or the Supabase admin API —
 *     this file now only issues a session for a user that already exists.
 */

/**
 * âš ï¸  `devCode` IS PRESENT ONLY WHEN NOTHING WAS ACTUALLY SENT.
 *
 *     In a lower environment `OTP_DRY_RUN` is on and no SMS leaves the
 *     process, so the only copy of the code was a line in the server log.
 *     That is unusable for anyone testing through a browser, and the screen
 *     said so in as many words — an apology where the code should have been.
 *
 *     So the dry-run provider hands the code back and the form shows it.
 *     Guarded on `!IS_PRODUCTION` as WELL as the dry-run flag, because
 *     `OTP_DRY_RUN=true` can be set explicitly in production for a staged
 *     rollout, and that must never put a live code on the page.
 */
export type SendResult = {
  phone: string; sendsRemaining: number; expiresInSeconds: number;
  dryRun: boolean; devCode?: string;
};

export async function sendPhoneSignin(rawPhone: string): Promise<SendResult> {
  const phone = normalisePhone(rawPhone);
  if (!phone) {
    throw new DataError("VALIDATION_FAILED", "Enter a valid mobile number, for example 9876543210.");
  }

  /**
   * ⚠️  PHONE OTP SIGNS YOU IN. IT DOES NOT CREATE AN ACCOUNT.
   *
   *     This used to send a code to ANY number and then create an account
   *     when the code checked out. That is where `username: null` accounts
   *     came from — a signup path that collected nothing but a phone number,
   *     producing a person who was signed in and findable by nobody, since
   *     every person-picker in the product resolves by username.
   *
   *     Checked BEFORE the code is generated, so an unknown number costs no
   *     SMS and no row. The alternative — refusing after the code is checked
   *     — would reveal account existence only to someone holding the SIM,
   *     which is the stronger privacy position, but it pays for an SMS on
   *     every wrong number and every enumeration attempt.
   *
   *     ⚠️  THE TRADE-OFF THIS ACCEPTS: refusing here tells an unauthenticated
   *         caller whether a given number has an account. `consumeBoth`
   *         rate-limits the route per caller, which bounds how fast a list
   *         can be walked but does not make it impossible. This is a
   *         deliberate product decision, not an oversight — a person who
   *         mistypes their number is told so immediately instead of waiting
   *         for a code that will never work.
   */
  if (!(await serviceStore().identity.phoneHasAccount(phone))) {
    throw new DataError(
      "ACCOUNT_NOT_FOUND",
      "That number does not have an account yet. Sign up first, then you can sign in with a code."
    );
  }

  const code = generateOtp((max) => randomInt(max));
  const issued = await serviceStore().identity.requestPhoneSignin(
    phone, hashOtpCode(phone, code), CODE_TTL_SECONDS
  );

  const message =
    `${code} is your ${brand.name} sign-in code. ` +
    `It expires in ${Math.round(CODE_TTL_SECONDS / 60)} minutes. Do not share it with anyone.`;

  // The trailing `@host #code` line is what lets Android Chrome fill the
  // code in one tap — see `lib/otp/code.ts`, including the DLT caveat.
  const sent = await smsProvider().send(phone, withOriginBoundCode(message, code));
  if (!sent.ok && !OTP_DRY_RUN) {
    throw new DataError("SMS_SEND_FAILED", "Could not send the code. Try again shortly.");
  }

  return { phone, ...issued, dryRun: OTP_DRY_RUN, ...(OTP_DRY_RUN && !IS_PRODUCTION ? { devCode: code } : {}) };
}

/**
 * Verify the code and hand back a ready-to-send response with the session
 * cookie attached — mock or real, in one place, so no route re-implements any
 * part of this.
 *
 * The `fullName` parameter is gone. It was only ever read when this function
 * created an account, and it no longer does.
 */
export async function completePhoneSigninAndRespond(
  rawPhone: string, code: string, redirectTo: string
): Promise<NextResponse> {
  const phone = normalisePhone(rawPhone);
  if (!phone) throw new DataError("VALIDATION_FAILED", "Enter a valid mobile number.");

  const verdict = await serviceStore().identity.completePhoneSignin(
    phone, hashOtpCode(phone, (code ?? "").trim())
  );

  /**
   * ⚠️  NO ACCOUNT IS CREATED HERE. THIS IS SIGN-IN ONLY.
   *
   *     Both drivers used to create a brand-new user when the number was
   *     unrecognised, which made phone OTP a silent signup path that
   *     collected nothing but a number — the source of `username: null`
   *     accounts.
   *
   *     `sendPhoneSignin` already refuses an unknown number before a code is
   *     ever issued, so reaching this branch means the account disappeared
   *     between the two calls, or somebody posted straight to the completion
   *     route. Both are correctly refused rather than quietly repaired.
   */
  if (!verdict.existingUserId) {
    throw new DataError(
      "ACCOUNT_NOT_FOUND",
      "That number does not have an account yet. Sign up first, then you can sign in with a code."
    );
  }

  const destination = await campaignRequestAuthDestinationForUser(
    redirectTo,
    verdict.existingUserId,
  );

  /**
   * ── Local drivers: a real, fully testable sign-in, no Supabase involved ──
   *
   * ⚠️  `MOCK_DB || PGLITE_DB`, NOT `MOCK_DB`. THERE ARE THREE DRIVERS.
   *
   *     This gated on `MOCK_DB` alone, so on `pglite` it fell through to
   *     `issueSessionForUserId` — which needs GoTrue, which does not exist
   *     locally. **Phone sign-in could not work on the one driver where the
   *     database is real**, and no test noticed, because every test signs in
   *     through `/api/dev/mock-signin` instead.
   *
   *     That route's own header already records this exact trap: "Gating on
   *     `MOCK_DB` alone made every persona unreachable on the one driver
   *     where the database is real." The same mistake, in a second file.
   *
   * ⚠️  TWO COOKIES. Both local identity readers require `mock_uid` AND
   *     `mock_boot` and reject a pair whose boot id is not this process —
   *     that is what stops a cookie outliving the in-memory database it
   *     points into. Setting only the first produces a signed-in response
   *     that answers 401 on the very next request.
   */
  if (MOCK_DB || PGLITE_DB) {
    const userId = verdict.existingUserId;
    const res = NextResponse.json({
      ok: true,
      data: { userId, signedIn: true, redirectTo: destination, isNewAccount: false },
    });
    const common = { httpOnly: true, sameSite: "lax" as const, path: "/", maxAge: 60 * 60 * 24 * 30 };
    res.cookies.set({ name: MOCK_UID_COOKIE, value: userId, ...common });
    res.cookies.set({ name: BOOT_COOKIE, value: BOOT_ID, ...common });
    return res;
  }

  /**
   * ⚠️  SHARED WITH ACCOUNT RECOVERY. Both need exactly the same thing — a
   *     session for an EXISTING user id, with identity already proven some
   *     other way — so both call the same helper rather than each carrying
   *     its own generateLink/completeSignIn dance.
   *
   *     There is no longer an `else`. The branch that called
   *     `admin.auth.admin.createUser` lived here and made this route a
   *     signup; it is gone, and the refusal above replaced it.
   */
  const finalUserId = verdict.existingUserId;
  const outcome = await issueSessionForUserId(finalUserId);
  if (!outcome.ok) throw new DataError("INTERNAL_ERROR", outcome.reason);

  return NextResponse.json({
    ok: true,
    data: { userId: finalUserId, signedIn: true, redirectTo: destination, isNewAccount: false },
  });
}
