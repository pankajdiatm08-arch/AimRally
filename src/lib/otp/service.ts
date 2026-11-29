/**
 * Phone verification (S2.3).
 *
 * The one thing in the system that can set `profiles.phone_verified`, which
 * mentor registration has always required and nothing has ever provided.
 *
 * The code is hashed before it leaves this file. The plaintext exists only
 * long enough to be handed to the SMS provider (or, in dry run, the console)
 * — it is never stored, never returned to the client, and never logged in
 * production.
 */
import { createHash, randomInt } from "crypto";
import { brand } from "@/config/brand";
import { store, DataError } from "@/lib/db";
import { generateOtp, normalisePhone, smsProvider, OTP_DRY_RUN } from "./provider";
import { withOriginBoundCode } from "./code";

/** Long enough to read an SMS and type it; short enough to be worth little if seen. */
export const OTP_TTL_SECONDS = 600;
/** Rate limit, enforced in the database too. */
export const MAX_SENDS_PER_HOUR = 3;
/** 10^6 codes is small; a cap is what makes it a secret rather than a formality. */
export const MAX_ATTEMPTS = 5;

function hash(phone: string, code: string): string {
  // Salted with the phone number so an identical code for two numbers does
  // not produce an identical hash.
  return createHash("sha256").update(`${phone}:${code}`).digest("hex");
}

export type SendResult = {
  phone: string;
  sendsRemaining: number;
  expiresInSeconds: number;
  dryRun: boolean;
};

export async function sendOtp(rawPhone: string): Promise<SendResult> {
  const phone = normalisePhone(rawPhone);
  if (!phone) {
    throw new DataError(
      "VALIDATION_FAILED",
      "Enter a valid mobile number, for example 9876543210."
    );
  }

  const code = generateOtp((max) => randomInt(max));

  // The database enforces the rate limit and the already-used check, so a
  // second server instance cannot widen either.
  const issued = await store().otp.request(phone, hash(phone, code), OTP_TTL_SECONDS);

  const message =
    `${code} is your ${brand.name} verification code. ` +
    `It expires in ${Math.round(OTP_TTL_SECONDS / 60)} minutes. Do not share it with anyone.`;

  // Origin-bound line for one-tap fill on Android — see `./code.ts`.
  const sent = await smsProvider().send(phone, withOriginBoundCode(message, code));
  if (!sent.ok && !OTP_DRY_RUN) {
    throw new DataError("SMS_SEND_FAILED", "Could not send the code. Try again shortly.");
  }

  return {
    phone,
    sendsRemaining: issued.sendsRemaining,
    expiresInSeconds: issued.expiresInSeconds,
    dryRun: OTP_DRY_RUN,
  };
}

export async function verifyOtp(rawPhone: string, code: string): Promise<{ phoneVerified: true }> {
  const phone = normalisePhone(rawPhone);
  if (!phone) throw new DataError("VALIDATION_FAILED", "Enter a valid mobile number.");
  if (!/^\d{6}$/.test((code ?? "").trim())) {
    throw new DataError("OTP_INCORRECT", "Enter the 6-digit code from the SMS.");
  }

  await store().otp.verify(phone, hash(phone, code.trim()));
  return { phoneVerified: true };
}
