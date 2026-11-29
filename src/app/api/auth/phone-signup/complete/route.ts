import { failFromError, failValidation, failDisabled } from "@/lib/api/response";
import { completePhoneSignupSchema } from "@/lib/api/validation";
import { completePhoneSignupAndRespond } from "@/lib/auth/phoneSignUp";
import { safeNext } from "@/lib/auth/session";
import { isEnabled } from "@/lib/config/flags";

export const dynamic = "force-dynamic";

/**
 * Finish a phone sign-UP: check the code, then create the account.
 *
 * The database raises the specific OTP failure — OTP_INCORRECT, OTP_EXPIRED,
 * OTP_TOO_MANY_ATTEMPTS, OTP_NOT_FOUND — and counts the attempt, the same as
 * every other OTP check in this codebase.
 *
 * ⚠️  THE USERNAME IS REQUIRED BY THE SCHEMA, NOT BY THIS ROUTE.
 *
 *     `completePhoneSignupSchema` makes `username` and `fullName`
 *     non-optional, so a request missing either is refused at the boundary
 *     with a field-level message before any service runs (rule 8). That is
 *     what stops this route quietly recreating the null-username accounts
 *     that phone sign-in used to produce.
 *
 * On success this sets a real session cookie directly on the response — see
 * `completePhoneSignupAndRespond` for why that lives in the auth seam.
 */
export async function POST(req: Request) {
  if (!(await isEnabled("enablePhoneOtpLogin"))) {
    return failDisabled();
  }
  const parsed = completePhoneSignupSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    /**
     * The same open-redirect guard a magic link's `?next=` gets. `next` here
     * arrives from client-side JS, so it is exactly as untrusted as a URL
     * parameter — and this response carries a brand-new session, which is the
     * most valuable moment to redirect somebody somewhere they did not mean
     * to go.
     */
    const redirectTo = safeNext(parsed.data.next ?? null);
    return await completePhoneSignupAndRespond(
      parsed.data.phone,
      parsed.data.code,
      parsed.data.fullName,
      parsed.data.username,
      redirectTo
    );
  } catch (e) {
    return failFromError(e);
  }
}
