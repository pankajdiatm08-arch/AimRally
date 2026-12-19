import { z } from "zod";
import { fail, failDisabled, failFromError, failValidation, ok } from "@/lib/api/response";
import { isEnabled } from "@/lib/config/flags";
import { completePhoneSignupAndRespond } from "@/lib/auth/phoneSignUp";
import { safeNext } from "@/lib/auth/session";
import { firebaseAdminAuth } from "@/lib/otp/firebase";
import { normalisePhone } from "@/lib/otp/provider";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  idToken: z.string().min(20),
  phone: z.string().min(6),
  fullName: z.string().trim().min(2).max(120),
  username: z.string().trim().regex(
    /^[A-Za-z0-9][A-Za-z0-9._-]{2,39}$/,
    "3 to 40 characters: letters, numbers, dot, dash or underscore, starting with a letter or number."
  ),
  next: z.string().optional(),
});

/** Verify Firebase's proof, then create the normal Supabase-backed account. */
export async function POST(req: Request) {
  if (!(await isEnabled("enablePhoneOtpLogin")) || !(await isEnabled("enableFirebasePhoneVerification"))) {
    return failDisabled();
  }
  const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  const expected = normalisePhone(parsed.data.phone);
  const auth = firebaseAdminAuth();
  if (!expected || !auth) return fail("PROVIDER_UNAVAILABLE", "Phone verification is temporarily unavailable.", 503);

  try {
    const decoded = await auth.verifyIdToken(parsed.data.idToken);
    const verified = normalisePhone(decoded.phone_number ?? "");
    if (!verified || verified !== expected) return fail("PHONE_MISMATCH", "The verified number does not match.", 400);
    return await completePhoneSignupAndRespond(
      verified,
      "",
      parsed.data.fullName,
      parsed.data.username,
      safeNext(parsed.data.next ?? null),
      { firebaseVerified: true }
    );
  } catch (error) {
    return failFromError(error);
  }
}
