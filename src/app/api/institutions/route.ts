import { ok, fail, failFromError, failValidation,failDisabled } from "@/lib/api/response";
import { createInstitutionSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/** Institutions the caller administers. */
export async function GET() {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  if (!(await isEnabled("enableCohorts"))) {
    return ok({ enabled: false, institutions: [] });
  }

  try {
    return ok({ enabled: true, institutions: await store().cohorts.myInstitutions() });
  } catch (e) {
    return failFromError(e);
  }
}

/**
 * Register an institution. The creator becomes its owner.
 *
 * ⚠️  IT ARRIVES UNVERIFIED, and that is the whole reason self-registration
 *     is safe. Verification is a claim about a real organisation, so it is a
 *     staff decision; until then the institution works fully for its own
 *     members and appears in no public listing. Exactly the shape an
 *     unverified mentor has: usable, but vouched for by nobody.
 *
 *     Registering one grants NO platform role — an institution admin is a
 *     membership scoped to a row, not a fourth role. `admin` means internal
 *     staff and a college registrar must never be able to become one.
 */
export async function POST(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  if (!(await isEnabled("enableCohorts"))) {
    return failDisabled();
  }

  const parsed = createInstitutionSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const result = await store().cohorts.createInstitution({
      name: parsed.data.name,
      kind: parsed.data.kind,
      city: parsed.data.city ?? null,
      state: parsed.data.state ?? null,
      contactEmail: parsed.data.contactEmail ?? null,
    });
    return ok(result, 201);
  } catch (e) {
    return failFromError(e);
  }
}
