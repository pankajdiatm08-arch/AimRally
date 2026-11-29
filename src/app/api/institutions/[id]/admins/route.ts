import { ok, fail, failFromError, failValidation,failDisabled } from "@/lib/api/response";
import { addInstitutionAdminSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * Add an administrator. Owners only — `staff` can run cohorts but cannot
 * recruit more staff, or the two roles are the same thing.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  if (!(await isEnabled("enableCohorts"))) {
    return failDisabled();
  }

  const parsed = addInstitutionAdminSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const data = store();

    // A username resolves to an id and a display name and nothing else —
    // never an email or a phone number. Usernames exist (034) so that
    // adding a person does not mean pasting a UUID.
    let userId = parsed.data.userId ?? null;
    if (!userId && parsed.data.username) {
      const found = await data.cohorts.findByUsername(parsed.data.username);
      if (!found) return fail("NOT_FOUND", "No account with that username.", 404, "username");
      userId = found.userId;
    }
    if (!userId) return fail("VALIDATION_FAILED", "Who?", 422, "username");

    await data.cohorts.addInstitutionAdmin(id, userId, parsed.data.adminRole);
    return ok({ added: true }, 201);
  } catch (e) {
    return failFromError(e);
  }
}
