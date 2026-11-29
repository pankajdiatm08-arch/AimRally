/**
 * GET/PUT /api/calls/preference — a partner's "allow in-app calls from
 * learners in my classes" switch (migration 229). Default OFF.
 *
 * Turning it ON needs the feature on. Turning it OFF never does: switching
 * yourself off is always the safe direction, and a partner must be able to
 * do it even on the day calls are being withdrawn.
 */
import { fail, failDisabled, failValidation, ok } from "@/lib/api/response";
import { readJsonObject } from "@/lib/api/body";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { callFailure } from "@/lib/calls/http";
import { myCallPreference, setCallPreference } from "@/lib/calls/service";
import { preferenceSchema } from "@/lib/calls/validation";

export const dynamic = "force-dynamic";

export async function GET() {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  try {
    return ok(await myCallPreference());
  } catch (e) {
    return callFailure(e, "partner");
  }
}

export async function PUT(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const parsed = preferenceSchema.safeParse(await readJsonObject(req));
  if (!parsed.success) return failValidation(parsed.error);
  if (parsed.data.allowLearnerCalls && !(await isEnabled("enableInAppCalls"))) return failDisabled();

  try {
    return ok(await setCallPreference(parsed.data.allowLearnerCalls));
  } catch (e) {
    return callFailure(e, "partner");
  }
}
