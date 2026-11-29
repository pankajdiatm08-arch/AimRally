/**
 * ═══════════════════════════════════════════════════════════════════════
 *  ACCOUNT RECOVERY  (Sprint 6 B4)
 * ═══════════════════════════════════════════════════════════════════════
 *  Sign-in is a magic link to email. There was no path at all for someone
 *  who loses access to that email, and no tooling for support to help
 *  them. For a platform holding a learner's payment history and a
 *  mentor's earnings, "I cannot get into my account" needs an answer that
 *  is not "make a new one" — a second account is a second profile, and the
 *  invoices, the verified title and the payout account all stay with the
 *  one they can no longer reach.
 *
 *  ⚠️  THE PHONE ROUTE MUST NOT LEAK WHO HAS AN ACCOUNT.
 *
 *      `beginRecovery` returns the same thing for a number we know and a
 *      number we do not. No "account not found", no "rate limited" — both
 *      would turn this into a phone-number-to-identity oracle, which is
 *      worth more to an attacker than the recovery itself.
 *
 *  ⚠️  RECOVERY RESTORES ACCESS. IT GRANTS NOTHING.
 *
 *      No role, no scope, no payout account, no email change beyond the
 *      one an admin explicitly approved. A recovery flow that can also
 *      escalate is an escalation path wearing a helpful face.
 */
import { randomInt } from "crypto";
import { hashOtpCode } from "@/lib/otp/hash";
import { DataError, serviceStore, store } from "@/lib/db";
import { brand } from "@/config/brand";
import { isEnabled } from "@/lib/config/flags";
import { generateOtp, normalisePhone, OTP_DRY_RUN, smsProvider } from "@/lib/otp/provider";
import { withOriginBoundCode } from "@/lib/otp/code";

const CODE_TTL_MINUTES = 30;

/**
 * Same hashing discipline as phone verification: the code never reaches
 * the database, only an HMAC of it keyed to the number. A leaked row
 * hands over nothing usable.
 *
 * Salted with the phone so the same six digits on two numbers do not
 * produce the same hash.
 */

async function assertOn(): Promise<void> {
  if (!(await isEnabled("enableAccountRecovery"))) {
    throw new DataError(
      "FEATURE_DISABLED",
      "Account recovery is not switched on. Contact support."
    );
  }
}

/**
 * Step one of the phone route: open a request and send a code.
 *
 * Always resolves the same way. The caller cannot distinguish a real
 * account from an invented number — the OTP simply never arrives.
 */
export async function beginRecovery(rawPhone: string): Promise<{ started: true }> {
  await assertOn();

  const phone = normalisePhone(rawPhone);
  // Even a malformed number gets the same answer. Validating loudly here
  // would still be a signal, just a quieter one.
  if (!phone) return { started: true };

  const code = generateOtp((max) => randomInt(max));

  const data = serviceStore();
  await data.learners.beginPhoneRecovery(phone, hashOtpCode(phone, code));

  const message =
    `${code} is your ${brand.name} account recovery code. ` +
    `It expires in ${CODE_TTL_MINUTES} minutes. ` +
    `If you did not ask to recover your account, ignore this message.`;

  // A send failure must not change the answer either — the caller still
  // cannot tell a real number from an invented one.
  // Origin-bound line for one-tap fill on Android — see `lib/otp/code.ts`.
  await smsProvider().send(phone, withOriginBoundCode(message, code)).catch(() => undefined);

  if (OTP_DRY_RUN) {
    console.info(`[recovery:dry-run] code for ${phone} is ${code}`);
  }

  return { started: true };
}

/**
 * Step two: the code checks out, so the request is complete and the auth
 * layer may issue a session.
 *
 * Returns the user id. Turning that into an actual signed-in session is
 * the caller's job and differs by driver — see the route.
 */
export async function completeRecovery(input: {
  phone: string;
  code: string;
}): Promise<{ userId: string; requestId: string }> {
  await assertOn();

  const phone = normalisePhone(input.phone);
  if (!phone) throw new DataError("OTP_NOT_FOUND", "Start a recovery first.");

  // The database raises the specific code — OTP_INCORRECT, OTP_EXPIRED,
  // OTP_TOO_MANY_ATTEMPTS — and counts the attempt. Letting each through
  // unchanged matters: "wrong code" and "expired code" need different
  // actions from the person reading them.
  return serviceStore().learners.completePhoneRecovery(
    phone, hashOtpCode(phone, input.code.trim())
  );
}

/**
 * The admin route, for somebody who has lost the email AND the phone.
 *
 * There is no automated proof left, so the proof is a human who looked at
 * something and wrote down what they saw. The RPC requires the `platform`
 * scope, refuses a self-target, refuses an admin target, and will not run
 * without at least 20 characters of evidence.
 */
export async function adminRecover(input: {
  userId: string;
  newEmail: string;
  evidence: string;
}) {
  await assertOn();
  return store().learners.adminRecover(input.userId, input.newEmail, input.evidence);
}

/** The admin queue. Carries a destination email and identity evidence. */
export async function recoveryQueue() {
  return store().learners.recoveryRequests();
}
