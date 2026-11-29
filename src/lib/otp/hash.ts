/**
 * ═══════════════════════════════════════════════════════════════════════
 *  ONE PLACE THAT TURNS AN OTP INTO THE HASH THE DATABASE STORES
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  THIS EXISTED THREE TIMES, EACH WITH THE SAME HARDCODED FALLBACK:
 *
 *        process.env.OTP_HASH_SECRET ?? "mentorpool-dev-otp-secret"
 *
 *      in `auth/phoneSignIn.ts`, `auth/phoneSignUp.ts` and `auth/recovery.ts`
 *      — byte-identical bodies, so nothing warned that the secret guarding
 *      sign-in, sign-up and account recovery was a string checked into the
 *      repository.
 *
 *  ⚠️  WHY THE FALLBACK IS THE WHOLE PROBLEM. The database does not hash
 *      anything: `request_phone_signin` and `begin_phone_recovery` store the
 *      hash their CALLER hands them (see migration 206). The only thing
 *      stopping a stranger from planting a challenge whose code they already
 *      know is that they cannot compute this HMAC. With a published default,
 *      in an environment where the variable was never set, they can — and
 *      account recovery is a code away from someone else's account.
 *
 *      So: a default is fine for local work, and must be fatal in production.
 *      `IS_PRODUCTION` is the same resolver every other seam gates on, which
 *      is why this refuses at the point of use rather than trusting a deploy
 *      checklist.
 *
 *  ⚠️  THE HASH SHAPE IS UNCHANGED — `hmac-sha256(secret, "<phone>:<code>")`,
 *      hex. It is deliberately identical to the three copies it replaces:
 *      challenges issued before this change must still verify after it, and
 *      the phone is inside the message so a code captured for one number is
 *      worthless against another.
 */
import { createHmac } from "crypto";
import { IS_PRODUCTION } from "@/lib/config/env";

/** Only for local work. Fatal in production — see the header. */
const DEV_FALLBACK = "mentorpool-dev-otp-secret";

function secret(): string {
  const configured = process.env.OTP_HASH_SECRET?.trim();
  if (configured) return configured;

  if (IS_PRODUCTION) {
    throw new Error(
      "Refusing to hash an OTP: OTP_HASH_SECRET is not set. " +
      "The development fallback is published in the repository, and the " +
      "database stores whatever hash it is handed — so an unset secret lets " +
      "anyone compute a valid code for any number."
    );
  }
  return DEV_FALLBACK;
}

/**
 * The hash stored in `phone_signin_challenges.code_hash` and
 * `account_recovery_requests.code_hash`, and the one compared against on
 * completion. Both sides must call this, never their own copy.
 */
export function hashOtpCode(phone: string, code: string): string {
  return createHmac("sha256", secret()).update(`${phone}:${code}`).digest("hex");
}
