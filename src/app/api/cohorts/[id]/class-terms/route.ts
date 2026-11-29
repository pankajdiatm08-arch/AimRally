import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { classTermsSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * Agreeing the refund terms on one class inside one cohort (158).
 *
 * ⚠️  THE TABLE HAD NO WRITER UNTIL 165. `cohort_class_terms` existed with a
 *     five-state machine and nothing that could put a row in it, so every
 *     class in the product reported `not_proposed` permanently and the
 *     external-partner case — a college and an independent teacher who must
 *     agree — was undeliverable.
 *
 * ⚠️  ONE ENDPOINT, THREE TRANSITIONS. They are three moves of ONE state
 *     machine; split across routes, two of them can disagree about what the
 *     current state is. The response always carries the new state so the
 *     caller never has to guess.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const sessionId = new URL(req.url).searchParams.get("sessionId");
  if (!sessionId) return fail("VALIDATION_FAILED", "Which class?", 422, "sessionId");

  try {
    const data = store();
    const [state, owner] = await Promise.all([
      data.cohorts.classTermsState(id, sessionId),
      data.cohorts.refundTermsOwner(sessionId, id),
    ]);
    return ok({ state, owner });
  } catch (e) {
    return failFromError(e);
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  if (!(await isEnabled("enableCohorts"))) {
    return fail("FEATURE_DISABLED", "Cohorts are not available right now.", 403);
  }

  const parsed = classTermsSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const data = store();
    const body = parsed.data;
    const state =
      body.action === "propose" ? await data.cohorts.proposeClassTerms(id, body.sessionId, body.tier)
      : body.action === "agree" ? await data.cohorts.agreeClassTerms(id, body.sessionId)
      : await data.cohorts.escalateClassTerms(id, body.sessionId, body.reason);

    return ok({ state });
  } catch (e) {
    return failFromError(e);
  }
}
