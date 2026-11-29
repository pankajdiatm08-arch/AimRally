import { callerKey, consume } from "@/lib/api/rateLimit";
import { ok, fail, failFromError, failValidation, failDisabled } from "@/lib/api/response";
import { consumeBoth } from "@/lib/api/sharedRateLimit";
import { sendPhoneSignupSchema } from "@/lib/api/validation";
import { sendPhoneSignup } from "@/lib/auth/phoneSignUp";
import { isEnabled } from "@/lib/config/flags";

export const dynamic = "force-dynamic";

/**
 * Start a phone sign-UP. No session — this is how an account begins to exist.
 *
 * ⚠️  VALIDATE FIRST, THEN CONSUME THE LIMIT. A malformed number must not
 *     cost a try — this codebase already shipped that exact bug once on the
 *     support-centre endpoint (five typos locked someone out for an hour).
 *
 * ⚠️  SHARES THE `phoneSignin` RATE-LIMIT BUCKET DELIBERATELY.
 *
 *     Two buckets would mean twice the SMS against one handset for anyone who
 *     alternates between the two routes, which is exactly what someone
 *     probing would do. The limit exists to protect the handset and the SMS
 *     budget, and neither cares which door the message came from.
 *
 * ⚠️  GATED BY `enablePhoneOtpLogin`, THE SAME FLAG AS SIGN-IN.
 *
 *     Fail closed, and fail together: a sign-up that works while sign-in is
 *     switched off would create accounts nobody could then get back into.
 */
export async function POST(req: Request) {
  if (!(await isEnabled("enablePhoneOtpLogin"))) {
    return failDisabled();
  }
  const parsed = sendPhoneSignupSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  const gate = await consumeBoth("phoneSignin", callerKey(req), consume);
  if (!gate.allowed) {
    return fail(
      "RATE_LIMITED",
      `Too many attempts. Try again in ${Math.ceil(gate.retryAfter / 60)} minutes.`,
      429
    );
  }

  try {
    const result = await sendPhoneSignup(parsed.data.phone);
    return ok({
      phone: result.phone,
      sendsRemaining: result.sendsRemaining,
      expiresInSeconds: result.expiresInSeconds,
      // So the UI can say where to look for the code when no SMS provider is
      // wired — the same reasoning `POST /api/auth/otp/send` uses.
      dryRun: result.dryRun,
      devCode: result.devCode,
    });
  } catch (e) {
    return failFromError(e);
  }
}
