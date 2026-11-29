import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { verifyOtpSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { verifyOtp } from "@/lib/otp/service";

/**
 * Redeem a code. This is the only path in the entire system that can set
 * `profiles.phone_verified`, and therefore the only thing that makes mentor
 * registration possible on a real database.
 */
export async function POST(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const parsed = verifyOtpSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    await verifyOtp(parsed.data.phone, parsed.data.code);
    return ok({ phoneVerified: true });
  } catch (e) {
    return failFromError(e);
  }
}
