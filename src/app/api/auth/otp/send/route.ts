import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { sendOtpSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { sendOtp } from "@/lib/otp/service";

/**
 * Issue a verification code.
 *
 * Never returns the code, even in dry run — the server console gets it
 * instead. Returning it would turn any XSS into an account takeover, and a
 * dev convenience that ships is a production hole.
 */
export async function POST(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const parsed = sendOtpSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const result = await sendOtp(parsed.data.phone);
    return ok({
      phone: result.phone,
      sendsRemaining: result.sendsRemaining,
      expiresInSeconds: result.expiresInSeconds,
      // Told to the client so the UI can say where to look for the code,
      // which is the difference between a usable dev build and a mystery.
      dryRun: result.dryRun,
    });
  } catch (e) {
    return failFromError(e);
  }
}
