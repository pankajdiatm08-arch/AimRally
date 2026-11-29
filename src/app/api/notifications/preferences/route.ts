import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { notificationPreferencesSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { LOCKED_CATEGORIES, OPTIONAL_CATEGORIES } from "@/lib/notifications/types";

export async function GET() {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const preferences = await store().notifications.preferences(identity.userId);

  return ok({
    ...preferences,
    // Transactional notices are described but never toggleable: the UI
    // shows them locked with the reason, rather than pretending they do
    // not exist (Feature 26 scenario 3).
    optional: OPTIONAL_CATEGORIES,
    locked: LOCKED_CATEGORIES,
  });
}

export async function PATCH(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const parsed = notificationPreferencesSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const updated = await store().notifications.savePreferences(identity.userId, parsed.data);
    return ok({ updated });
  } catch (e) {
    return failFromError(e);
  }
}
