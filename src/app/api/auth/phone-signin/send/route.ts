import { callerKey, consume } from "@/lib/api/rateLimit";
import { ok, fail, failFromError, failValidation,failDisabled } from "@/lib/api/response";
import { consumeBoth } from "@/lib/api/sharedRateLimit";
import { sendPhoneSigninSchema } from "@/lib/api/validation";
import { sendPhoneSignin } from "@/lib/auth/phoneSignIn";
import { isEnabled } from "@/lib/config/flags";

export const dynamic = "force-dynamic";

/**
 * Start a phone sign-in. No session — this is how somebody gets one.
 *
 * ⚠️  VALIDATE FIRST, THEN CONSUME THE LIMIT. A malformed number must not
 *     cost a try — this codebase already shipped that exact bug once on
 *     the support-centre endpoint (five typos locked someone out for an
 *     hour) and the fix there was the same reordering applied here.
 *
 * Unlike account recovery, this does NOT need to hide whether the number
 * already has an account — "you already have an account, sign in instead"
 * is an ordinary, expected message on a sign-up form, not the oracle
 * recovery has to guard against.
 */
export async function POST(req: Request) {
  if (!(await isEnabled("enablePhoneOtpLogin"))) {
    return failDisabled();
  }
  const parsed = sendPhoneSigninSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  // Shared (J1), not in-process — three Render instances must not add up
  // to three times the sends against one handset.
  const gate = await consumeBoth("phoneSignin", callerKey(req), consume);
  if (!gate.allowed) {
    return fail(
      "RATE_LIMITED",
      `Too many attempts. Try again in ${Math.ceil(gate.retryAfter / 60)} minutes.`,
      429
    );
  }

  try {
    const result = await sendPhoneSignin(parsed.data.phone);
    return ok({
      phone: result.phone,
      sendsRemaining: result.sendsRemaining,
      expiresInSeconds: result.expiresInSeconds,
      // Told to the client so the UI can say where to look for the code —
      // the same reasoning `POST /api/auth/otp/send` already uses.
      dryRun: result.dryRun,
      devCode: result.devCode,
    });
  } catch (e) {
    return failFromError(e);
  }
}
