import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { adminSetContactSettingsSchema } from "@/lib/api/validation";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * 284. The published contact details — support email, phone and postal
 * address on /contact. All three in one PATCH; a blank clears that line.
 *
 * Platform scope on both verbs, checked here AND in the function
 * (`admin_set_contact_settings` raises FORBIDDEN / SCOPE_REQUIRED itself), so
 * a caller who reaches the RPC directly is refused the same way. Reading is
 * public at the table level — /contact reads it signed out — but THIS route
 * is the console's, so it is scoped too.
 */
export async function GET() {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  try {
    return ok(await store().config.contactSettings());
  } catch (error) { return failFromError(error); }
}

export async function PATCH(request: Request) {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const parsed = adminSetContactSettingsSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const settings = await store().config.setContactSettings(parsed.data);
    // /contact is server-rendered and uncached: the next load reads it.
    return ok({ ...settings, appliesFrom: "the next load of the contact page" });
  } catch (error) { return failFromError(error); }
}
