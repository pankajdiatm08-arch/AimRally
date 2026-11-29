import { ok, fail, failFromError, failValidation,failDisabled } from "@/lib/api/response";
import { createCohortSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/** Cohorts the caller is on, or administers. Unanswered invitations first. */
export async function GET() {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  if (!(await isEnabled("enableCohorts"))) {
    return ok({ enabled: false, cohorts: [] });
  }

  try {
    const cohorts = await store().cohorts.myCohorts();
    return ok({
      enabled: true,
      cohorts,
      pending: cohorts.filter((c) => c.memberStatus === "invited").length,
    });
  } catch (e) {
    return failFromError(e);
  }
}

/**
 * Create a cohort inside an institution the caller administers.
 *
 * Refuses `VERTICAL_DORMANT` for a track the platform does not operate —
 * the same guarantee campaigns have, so a cohort cannot become the way into
 * a dormant vertical.
 */
export async function POST(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  if (!(await isEnabled("enableCohorts"))) {
    return failDisabled();
  }

  const parsed = createCohortSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const result = await store().cohorts.createCohort({
      institutionId: parsed.data.institutionId,
      name: parsed.data.name,
      verticalKey: parsed.data.verticalKey,
      description: parsed.data.description ?? null,
      startsOn: parsed.data.startsOn ?? null,
      endsOn: parsed.data.endsOn ?? null,
    });
    return ok(result, 201);
  } catch (e) {
    return failFromError(e);
  }
}
