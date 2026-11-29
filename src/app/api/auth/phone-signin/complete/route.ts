import { fail, failFromError, failValidation,failDisabled } from "@/lib/api/response";
import { completePhoneSigninSchema } from "@/lib/api/validation";
import { completePhoneSigninAndRespond } from "@/lib/auth/phoneSignIn";
import { safeNext } from "@/lib/auth/session";
import { isEnabled } from "@/lib/config/flags";

export const dynamic = "force-dynamic";

/**
 * Finish a phone sign-in. The database raises the specific failure —
 * OTP_INCORRECT, OTP_EXPIRED, OTP_TOO_MANY_ATTEMPTS, OTP_NOT_FOUND — and
 * counts the attempt, same as every other OTP check in this codebase.
 *
 * On success this sets a real session cookie directly on the response — see
 * `completePhoneSigninAndRespond` for why that lives in the auth seam
 * rather than here.
 */
export async function POST(req: Request) {
  if (!(await isEnabled("enablePhoneOtpLogin"))) {
    return failDisabled();
  }
  const parsed = completePhoneSigninSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    // Same open-redirect guard a magic link's `?next=` gets — `next` here
    // arrives from client-side JS, not a trusted server redirect, so it is
    // exactly as untrusted as a URL parameter would be.
    const redirectTo = safeNext(parsed.data.next ?? null);
    return await completePhoneSigninAndRespond(
      parsed.data.phone, parsed.data.code, redirectTo
    );
  } catch (e) {
    return failFromError(e);
  }
}
