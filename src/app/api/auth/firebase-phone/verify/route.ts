import { z } from "zod";
import { ok, fail, failFromError } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { normalisePhone } from "@/lib/otp/provider";
import { firebaseAdminAuth } from "@/lib/otp/firebase";

const bodySchema = z.object({ idToken: z.string().min(20), phone: z.string().min(6) });

/** Verify Firebase's proof, then update the existing Supabase profile only. */
export async function POST(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return fail("VALIDATION_FAILED", "A valid verification response is required.", 400);

  const expected = normalisePhone(parsed.data.phone);
  const auth = firebaseAdminAuth();
  if (!expected || !auth) return fail("PROVIDER_UNAVAILABLE", "Phone verification is temporarily unavailable.", 503);

  try {
    const decoded = await auth.verifyIdToken(parsed.data.idToken);
    const verified = normalisePhone(decoded.phone_number ?? "");
    if (!verified || verified !== expected) return fail("PHONE_MISMATCH", "The verified number does not match.", 400);
    await store().identity.setVerifiedPhone(identity.userId, verified, null);
    return ok({ phoneVerified: true, phone: verified });
  } catch (error) {
    return failFromError(error);
  }
}

