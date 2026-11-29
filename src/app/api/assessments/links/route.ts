import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { createAssessmentLinkSchema, toggleAssessmentLinkSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { store } from "@/lib/db";

/**
 * A creator's share links for one run (121) — the mock-test case: hand out a
 * link instead of naming every candidate.
 *
 * Ownership is enforced inside the RPCs (they check
 * `is_assessment_creator`), so these handlers stay thin.
 */
export async function GET(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const runId = new URL(req.url).searchParams.get("runId");
  if (!runId) return fail("VALIDATION_FAILED", "runId is required.", 422, "runId");

  try {
    return ok({ links: await store().assessmentLinks.forRun(runId) });
  } catch (e) {
    return failFromError(e);
  }
}

export async function POST(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const parsed = createAssessmentLinkSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const link = await store().assessmentLinks.create({
      runId: parsed.data.runId,
      label: parsed.data.label ?? null,
      expiresAt: parsed.data.expiresAt ?? null,
      maxUses: parsed.data.maxUses ?? null,
    });
    return ok({ link }, 201);
  } catch (e) {
    return failFromError(e);
  }
}

/** Revoke or re-enable. A flag, never a delete — a shut link stays auditable. */
export async function PATCH(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const parsed = toggleAssessmentLinkSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    await store().assessmentLinks.setEnabled(parsed.data.id, parsed.data.enabled);
    return ok({ enabled: parsed.data.enabled });
  } catch (e) {
    return failFromError(e);
  }
}
