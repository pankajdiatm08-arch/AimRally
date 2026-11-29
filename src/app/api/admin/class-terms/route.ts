import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { arbitrateClassTermsSchema } from "@/lib/api/validation";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * Staff settle a terms disagreement — ONLY one that was escalated to them.
 *
 * ⚠️  158's own words: arbitration is "never volunteered". The queue below
 *     shows escalated-and-unsettled rows and nothing else, and
 *     `arbitrate_cohort_class_terms` refuses anything that was not escalated.
 *     A platform that decides a commercial disagreement nobody brought it has
 *     made itself a party to that disagreement.
 */
export async function GET() {
  const guard = await requireScope("finance");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  try {
    return ok({ escalated: await store().cohorts.escalatedClassTerms() });
  } catch (e) {
    return failFromError(e);
  }
}

export async function POST(req: Request) {
  const guard = await requireScope("finance");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const parsed = arbitrateClassTermsSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const data = store();
    const state = await data.cohorts.arbitrateClassTerms(parsed.data);
    return ok({ state, escalated: await data.cohorts.escalatedClassTerms() });
  } catch (e) {
    return failFromError(e);
  }
}
